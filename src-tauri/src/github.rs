#[cfg(not(test))]
use crate::store::{delete_token, get_token, load_state, save_state, store_token};
use crate::store::{now_iso, AppStateData, GitHubAccount};
#[cfg(test)]
use tests::mock_store::{delete_token, get_token, load_state, save_state, store_token};
use reqwest::header::ACCEPT;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::process::Command;
use std::sync::OnceLock;
use std::time::Duration;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteRepo {
    pub id: u64,
    pub full_name: String,
    pub name: String,
    pub owner: String,
    pub private: bool,
    pub description: String,
    pub clone_url: String,
    pub ssh_url: String,
    pub default_branch: String,
    pub updated_at: String,
    pub language: String,
}

#[derive(Debug, Deserialize)]
struct GhUserResponse {
    login: String,
    name: Option<String>,
    email: Option<String>,
    avatar_url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GhEmailEntry {
    email: String,
    primary: bool,
    verified: bool,
}

#[derive(Debug, Deserialize)]
struct GhRepoOwner {
    login: String,
}

#[derive(Debug, Deserialize)]
struct GhRepoEntry {
    id: u64,
    full_name: String,
    name: String,
    owner: GhRepoOwner,
    private: bool,
    description: Option<String>,
    clone_url: String,
    ssh_url: String,
    default_branch: Option<String>,
    updated_at: Option<String>,
    language: Option<String>,
}

pub fn normalize_host(host: &str) -> String {
    let trimmed = host.trim().trim_end_matches('/');
    let stripped = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("http://"))
        .unwrap_or(trimmed);
    if stripped.is_empty() {
        "github.com".to_string()
    } else {
        stripped.to_lowercase()
    }
}

pub(crate) fn api_base_url(host: &str) -> String {
    let h = normalize_host(host);
    #[cfg(test)]
    if let Some(port) = h.strip_prefix("mock.").and_then(|s| s.strip_suffix(".local")) {
        return format!("http://127.0.0.1:{port}");
    }
    if h == "github.com" {
        "https://api.github.com".to_string()
    } else {
        format!("https://{h}/api/v3")
    }
}

static SHARED_HTTP_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();

pub fn shared_http_client() -> &'static reqwest::Client {
    SHARED_HTTP_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .user_agent(concat!("Git-Studio-Mac/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(30))
            .pool_idle_timeout(Duration::from_secs(60))
            .build()
            .expect("Failed to initialize shared HTTP client")
    })
}

pub(crate) fn github_request(
    method: reqwest::Method,
    url: &str,
    token: Option<&str>,
) -> reqwest::RequestBuilder {
    let mut req = shared_http_client()
        .request(method, url)
        .header(ACCEPT, "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28");
    if let Some(t) = token.map(str::trim).filter(|t| !t.is_empty()) {
        req = req.bearer_auth(t);
    }
    req
}

fn github_api_request(
    method: reqwest::Method,
    url: String,
    token: &str,
) -> reqwest::RequestBuilder {
    github_request(method, &url, Some(token))
}

async fn fetch_user_profile(
    host: &str,
    token: &str,
) -> Result<(String, String, String, String), String> {
    let base = api_base_url(host);

    let resp = github_api_request(reqwest::Method::GET, format!("{base}/user"), token)
        .send()
        .await
        .map_err(|e| format!("GitHub API request failed: {e}"))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("GitHub authentication failed ({status}): {body}"));
    }

    let user: GhUserResponse = resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse GitHub user profile: {e}"))?;

    let mut email = user.email.unwrap_or_default();
    if email.is_empty() {
        if let Ok(email_resp) =
            github_api_request(reqwest::Method::GET, format!("{base}/user/emails"), token)
                .send()
                .await
        {
            if email_resp.status().is_success() {
                if let Ok(entries) = email_resp.json::<Vec<GhEmailEntry>>().await {
                    if let Some(primary) = entries.iter().find(|e| e.primary && e.verified) {
                        email = primary.email.clone();
                    } else if let Some(first) = entries.first() {
                        email = first.email.clone();
                    }
                }
            }
        }
    }

    if email.is_empty() {
        email = format!("{}@users.noreply.{}", user.login, normalize_host(host));
    }

    let display_name = user
        .name
        .filter(|n| !n.trim().is_empty())
        .unwrap_or_else(|| user.login.clone());
    let avatar_url = user.avatar_url.unwrap_or_default();

    Ok((user.login, display_name, email, avatar_url))
}

fn upsert_account_in_store(
    host: String,
    login: String,
    name: String,
    email: String,
    avatar_url: String,
    auth_method: String,
    token: Option<&str>,
    ssh_key_path: Option<String>,
) -> Result<GitHubAccount, String> {
    let mut state = load_state()?;

    let existing_idx = state
        .accounts
        .iter()
        .position(|a| a.host.eq_ignore_ascii_case(&host) && a.login.eq_ignore_ascii_case(&login));

    let account = if let Some(idx) = existing_idx {
        let id = state.accounts[idx].id.clone();
        if let Some(tok) = token {
            store_token(&id, tok)?;
        }
        state.accounts[idx].name = name;
        state.accounts[idx].email = email;
        state.accounts[idx].avatar_url = avatar_url;
        state.accounts[idx].auth_method = auth_method;
        state.accounts[idx].ssh_key_path = ssh_key_path;
        state.accounts[idx].clone()
    } else {
        let id = Uuid::new_v4().to_string();
        if let Some(tok) = token {
            store_token(&id, tok)?;
        }
        let acct = GitHubAccount {
            id: id.clone(),
            login,
            name,
            email,
            avatar_url,
            host,
            auth_method,
            ssh_key_path,
            created_at: now_iso(),
        };
        state.accounts.push(acct.clone());
        if state.default_account_id.is_none() {
            state.default_account_id = Some(id);
        }
        acct
    };

    save_state(&state)?;
    Ok(account)
}

pub async fn login_with_pat(host: String, token: String) -> Result<GitHubAccount, String> {
    let clean_token = token.trim().to_string();
    if clean_token.is_empty() {
        return Err("Personal Access Token is required.".to_string());
    }
    let clean_host = normalize_host(&host);
    let (login, name, email, avatar_url) = fetch_user_profile(&clean_host, &clean_token).await?;
    tokio::task::spawn_blocking(move || {
        upsert_account_in_store(
            clean_host,
            login,
            name,
            email,
            avatar_url,
            "pat".to_string(),
            Some(&clean_token),
            None,
        )
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

fn expand_tilde(path: &str) -> std::path::PathBuf {
    let trimmed = path.trim();
    if let Some(rest) = trimmed.strip_prefix("~/") {
        if let Some(home) = dirs::home_dir() {
            return home.join(rest);
        }
    } else if trimmed == "~" {
        if let Some(home) = dirs::home_dir() {
            return home;
        }
    }
    std::path::PathBuf::from(trimmed)
}

pub(crate) fn parse_ssh_auth_username(output: &str) -> Option<String> {
    // GitHub responds with:
    // "Hi <username>! You've successfully authenticated, but GitHub does not provide shell access."
    for line in output.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("Hi ") {
            if let Some(excl) = rest.find('!') {
                let candidate = rest[..excl].trim();
                let after = &rest[excl + 1..];
                if !candidate.is_empty()
                    && !candidate.contains(char::is_whitespace)
                    && after.to_lowercase().contains("successfully authenticated")
                {
                    return Some(candidate.to_string());
                }
            }
        }
    }
    None
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratedSshKey {
    pub private_key_path: String,
    pub public_key_path: String,
    pub public_key: String,
}

pub(crate) fn validate_ssh_key_name(name: &str) -> Result<String, String> {
    let clean = name.trim();
    if clean.is_empty() {
        return Err("SSH key name is required.".to_string());
    }
    if clean == "." || clean == ".." || clean.starts_with('.') {
        return Err("SSH key name cannot start with '.'.".to_string());
    }
    if !clean
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.')
    {
        return Err(
            "SSH key name can only contain letters, numbers, '-', '_', and '.'.".to_string(),
        );
    }
    Ok(clean.to_string())
}

pub(crate) async fn generate_ssh_key_in_dir(
    ssh_dir: std::path::PathBuf,
    name: String,
    comment: Option<String>,
) -> Result<GeneratedSshKey, String> {
    let clean_name = validate_ssh_key_name(&name)?;
    let key_comment = comment
        .map(|c| c.trim().to_string())
        .filter(|c| !c.is_empty())
        .unwrap_or_else(|| clean_name.clone());

    tokio::task::spawn_blocking(move || {
        if !ssh_dir.exists() {
            std::fs::create_dir_all(&ssh_dir)
                .map_err(|e| format!("Failed to create {}: {e}", ssh_dir.display()))?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(&ssh_dir, std::fs::Permissions::from_mode(0o700));
            }
        }

        let private_path = ssh_dir.join(&clean_name);
        let public_path = ssh_dir.join(format!("{clean_name}.pub"));
        if private_path.exists() || public_path.exists() {
            return Err(format!(
                "SSH key '{}' already exists at {}. Choose a different name.",
                clean_name,
                private_path.display()
            ));
        }

        let private_str = private_path.to_string_lossy().to_string();
        let output = Command::new("ssh-keygen")
            .env("PATH", crate::git::enhanced_path())
            .args([
                "-t",
                "ed25519",
                "-f",
                &private_str,
                "-N",
                "",
                "-C",
                &key_comment,
            ])
            .output()
            .map_err(|e| format!("Failed to run ssh-keygen: {e}"))?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
            let detail = if !stderr.is_empty() { stderr } else { stdout };
            return Err(if detail.is_empty() {
                "ssh-keygen failed to generate SSH key.".to_string()
            } else {
                format!("ssh-keygen failed: {detail}")
            });
        }

        let public_key = std::fs::read_to_string(&public_path)
            .map_err(|e| format!("Failed to read generated public key: {e}"))?
            .trim()
            .to_string();

        Ok(GeneratedSshKey {
            private_key_path: private_str,
            public_key_path: public_path.to_string_lossy().to_string(),
            public_key,
        })
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

pub async fn generate_ssh_key(
    name: String,
    comment: Option<String>,
) -> Result<GeneratedSshKey, String> {
    let home = dirs::home_dir().ok_or_else(|| "Could not determine home directory.".to_string())?;
    generate_ssh_key_in_dir(home.join(".ssh"), name, comment).await
}

/// Discover private SSH keys in `~/.ssh` (excluding `.pub`, `known_hosts`, `config`, `authorized_keys`).
pub fn list_ssh_keys() -> Vec<String> {
    let Some(home) = dirs::home_dir() else {
        return Vec::new();
    };
    let ssh_dir = home.join(".ssh");
    let Ok(entries) = std::fs::read_dir(&ssh_dir) else {
        return Vec::new();
    };
    let mut keys = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.ends_with(".pub")
            || name.starts_with("known_hosts")
            || name == "config"
            || name == "authorized_keys"
            || name.starts_with('.')
        {
            continue;
        }
        // Quick header check: read only the first 256 bytes to detect private key PEM headers.
        if let Ok(file) = std::fs::File::open(&path) {
            use std::io::Read;
            let mut buf = Vec::with_capacity(256);
            if file.take(256).read_to_end(&mut buf).is_ok()
                && String::from_utf8_lossy(&buf).contains("PRIVATE KEY-----")
            {
                keys.push(path.to_string_lossy().to_string());
            }
        }
    }
    keys.sort();
    keys
}

pub async fn login_with_ssh_key(host: String, key_path: String) -> Result<GitHubAccount, String> {
    let clean_key = key_path.trim().to_string();
    if clean_key.is_empty() {
        return Err("SSH private key path is required.".to_string());
    }
    let resolved_path = expand_tilde(&clean_key);
    if !resolved_path.is_file() {
        return Err(format!(
            "SSH private key not found: {}",
            resolved_path.display()
        ));
    }
    let resolved_str = resolved_path.to_string_lossy().to_string();
    let clean_host = normalize_host(&host);

    let ssh_host = clean_host.clone();
    let ssh_key = resolved_str.clone();
    let login = tokio::task::spawn_blocking(move || {
        let output = Command::new("ssh")
            .env("PATH", crate::git::enhanced_path())
            .args([
                "-i",
                &ssh_key,
                "-o",
                "IdentitiesOnly=yes",
                "-o",
                "BatchMode=yes",
                "-o",
                "StrictHostKeyChecking=accept-new",
                "-T",
                &format!("git@{ssh_host}"),
            ])
            .output()
            .map_err(|e| format!("Failed to run ssh: {e}"))?;

        let combined = format!(
            "{}\n{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );

        parse_ssh_auth_username(&combined).ok_or_else(|| {
            let detail = combined.trim();
            if detail.is_empty() {
                format!("SSH authentication failed for git@{ssh_host}.")
            } else {
                format!("SSH authentication failed: {detail}")
            }
        })
    })
    .await
    .map_err(|e| format!("Task error: {e}"))??;

    // Best-effort public profile fetch (works for public GitHub profiles without a token)
    let mut display_name = login.clone();
    let mut avatar_url = String::new();
    let base = api_base_url(&clean_host);
    if let Ok(resp) = github_request(reqwest::Method::GET, &format!("{base}/users/{login}"), None)
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(user) = resp.json::<GhUserResponse>().await {
                if let Some(n) = user.name.filter(|s| !s.trim().is_empty()) {
                    display_name = n;
                }
                if let Some(a) = user.avatar_url {
                    avatar_url = a;
                }
            }
        }
    }

    let email = format!("{login}@users.noreply.{clean_host}");

    tokio::task::spawn_blocking(move || {
        upsert_account_in_store(
            clean_host,
            login,
            display_name,
            email,
            avatar_url,
            "ssh".to_string(),
            None,
            Some(resolved_str),
        )
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

/// Detect and import all accounts logged into GitHub CLI (`gh`).
pub async fn import_gh_cli_accounts() -> Result<Vec<GitHubAccount>, String> {
    #[cfg(not(test))]
    let gh_exe = "gh".to_string();
    #[cfg(test)]
    let gh_exe = tests::gh_bin();

    let discovered_tokens: Vec<(String, String)> = tokio::task::spawn_blocking(move || {
        let output = Command::new(&gh_exe)
            .env("PATH", crate::git::enhanced_path())
            .args(["auth", "status"])
            .output()
            .map_err(|e| {
                if e.kind() == std::io::ErrorKind::NotFound {
                    "GitHub CLI (gh) is not installed.".to_string()
                } else {
                    format!("Failed to run gh auth status: {e}")
                }
            })?;

        let combined = format!(
            "{}\n{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );

        // Parse lines like: "✓ Logged in to github.com account octocat (keyring)"
        // or "✓ Logged in to github.com as octocat (...)"
        let mut discovered: Vec<(String, String)> = Vec::new();
        let mut seen: HashSet<(String, String)> = HashSet::new();

        for line in combined.lines() {
            let lower = line.to_lowercase();
            if let Some(pos) = lower.find("logged in to ") {
                let rest = &line[pos + "logged in to ".len()..];
                let tokens: Vec<&str> = rest.split_whitespace().collect();
                if tokens.len() >= 3
                    && (tokens[1].eq_ignore_ascii_case("account")
                        || tokens[1].eq_ignore_ascii_case("as"))
                {
                    let host = normalize_host(tokens[0]);
                    let login = tokens[2]
                        .trim_matches(|c: char| c == '(' || c == ')' || c == ',' || c == '.')
                        .to_string();
                    if !login.is_empty() && seen.insert((host.clone(), login.clone())) {
                        discovered.push((host, login));
                    }
                }
            }
        }

        if discovered.is_empty() {
            return Err(
                "No logged-in GitHub CLI accounts found. Run `gh auth login` in terminal or add an account via PAT/Browser."
                    .to_string(),
            );
        }

        let mut tokens = Vec::new();
        for (host, login) in discovered {
            // Try `gh auth token --hostname <host> --user <login>` first (gh >= 2.40 multi-account)
            let token_out = Command::new(&gh_exe)
                .env("PATH", crate::git::enhanced_path())
                .args(["auth", "token", "--hostname", &host, "--user", &login])
                .output()
                .or_else(|_| {
                    Command::new(&gh_exe)
                        .env("PATH", crate::git::enhanced_path())
                        .args(["auth", "token", "--hostname", &host])
                        .output()
                });

            let token = match token_out {
                Ok(out) if out.status.success() => {
                    String::from_utf8_lossy(&out.stdout).trim().to_string()
                }
                _ => {
                    // Fallback without --user
                    match Command::new(&gh_exe)
                        .env("PATH", crate::git::enhanced_path())
                        .args(["auth", "token", "--hostname", &host])
                        .output()
                    {
                        Ok(out) if out.status.success() => {
                            String::from_utf8_lossy(&out.stdout).trim().to_string()
                        }
                        _ => continue,
                    }
                }
            };

            if !token.is_empty() {
                tokens.push((host, token));
            }
        }

        Ok(tokens)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))??;

    let mut imported = Vec::new();
    for (host, token) in discovered_tokens {
        if let Ok((api_login, name, email, avatar_url)) = fetch_user_profile(&host, &token).await {
            let upsert_res = tokio::task::spawn_blocking(move || {
                upsert_account_in_store(
                    host,
                    api_login,
                    name,
                    email,
                    avatar_url,
                    "gh_cli".to_string(),
                    Some(&token),
                    None,
                )
            })
            .await;
            if let Ok(Ok(acct)) = upsert_res {
                imported.push(acct);
            }
        }
    }

    if imported.is_empty() {
        return Err("Found gh accounts, but could not retrieve valid tokens from gh CLI.".to_string());
    }

    Ok(imported)
}

pub fn remove_account(account_id: &str) -> Result<AppStateData, String> {
    let mut state = load_state()?;
    state.accounts.retain(|a| a.id != account_id);
    if state.default_account_id.as_deref() == Some(account_id) {
        state.default_account_id = state.accounts.first().map(|a| a.id.clone());
    }
    for repo in &mut state.repositories {
        if repo.account_id.as_deref() == Some(account_id) {
            repo.account_id = None;
        }
    }
    delete_token(account_id);
    save_state(&state)?;
    Ok(state)
}

pub fn set_default_account(account_id: &str) -> Result<AppStateData, String> {
    let mut state = load_state()?;
    if !state.accounts.iter().any(|a| a.id == account_id) {
        return Err("Account not found.".to_string());
    }
    state.default_account_id = Some(account_id.to_string());
    save_state(&state)?;
    Ok(state)
}

pub fn validate_repository_name(name: &str) -> Result<(), String> {
    if name.is_empty()
        || name.len() > 100
        || matches!(name, "." | "..")
        || !name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
    {
        return Err(
            "Use a repository name of 1-100 letters, numbers, dots, hyphens or underscores."
                .to_string(),
        );
    }
    Ok(())
}

pub async fn create_repository(
    account_id: &str,
    name: &str,
    description: &str,
    private: bool,
) -> Result<String, String> {
    validate_repository_name(name)?;
    let aid = account_id.to_string();
    let (host, token) = tokio::task::spawn_blocking(move || -> Result<(String, String), String> {
        let state = load_state()?;
        let account = state
            .accounts
            .iter()
            .find(|a| a.id == aid)
            .ok_or_else(|| "GitHub account not found.".to_string())?;
        let token = get_token(&aid)?;
        Ok((account.host.clone(), token))
    })
    .await
    .map_err(|e| format!("Task error: {e}"))??;

    let response = github_api_request(
        reqwest::Method::POST,
        format!("{}/user/repos", api_base_url(&host)),
        &token,
    )
    .json(&serde_json::json!({
        "name": name,
        "description": description,
        "private": private,
        "auto_init": false,
    }))
    .send()
    .await
    .map_err(|e| format!("Failed to create GitHub repository: {e}"))?;
    if !response.status().is_success() {
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        return Err(format!(
            "GitHub repository creation failed ({status}): {body}"
        ));
    }
    let repo: GhRepoEntry = response
        .json()
        .await
        .map_err(|e| format!("Failed to read created GitHub repository: {e}"))?;
    Ok(repo.clone_url)
}

pub async fn list_account_repos(account_id: &str) -> Result<Vec<RemoteRepo>, String> {
    let aid = account_id.to_string();
    let (host, token) = tokio::task::spawn_blocking(move || -> Result<(String, String), String> {
        let state = load_state()?;
        let account = state
            .accounts
            .iter()
            .find(|a| a.id == aid)
            .ok_or_else(|| "GitHub account not found.".to_string())?;
        let token = get_token(&account.id)?;
        Ok((account.host.clone(), token))
    })
    .await
    .map_err(|e| format!("Task error: {e}"))??;

    let base = api_base_url(&host);
    let resp = github_api_request(
        reqwest::Method::GET,
        format!(
            "{base}/user/repos?sort=updated&per_page=100&affiliation=owner,collaborator,organization_member"
        ),
        &token,
    )
    .send()
    .await
    .map_err(|e| format!("Failed to fetch GitHub repositories: {e}"))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("GitHub API error ({status}): {body}"));
    }

    let entries: Vec<GhRepoEntry> = resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse GitHub repositories: {e}"))?;

    Ok(entries
        .into_iter()
        .map(|r| RemoteRepo {
            id: r.id,
            full_name: r.full_name,
            name: r.name,
            owner: r.owner.login,
            private: r.private,
            description: r.description.unwrap_or_default(),
            clone_url: r.clone_url,
            ssh_url: r.ssh_url,
            default_branch: r.default_branch.unwrap_or_else(|| "main".to_string()),
            updated_at: r.updated_at.unwrap_or_default(),
            language: r.language.unwrap_or_default(),
        })
        .collect())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitHubReleaseAsset {
    pub name: String,
    pub size: u64,
    pub download_count: u64,
    pub browser_download_url: String,
    pub content_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitHubReleaseInfo {
    pub tag_name: String,
    pub name: String,
    pub html_url: String,
    pub published_at: String,
    pub prerelease: bool,
    pub assets: Vec<GitHubReleaseAsset>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitHubSearchRepo {
    pub id: u64,
    pub full_name: String,
    pub name: String,
    pub owner: String,
    pub owner_avatar_url: String,
    pub description: String,
    pub html_url: String,
    pub clone_url: String,
    pub ssh_url: String,
    pub default_branch: String,
    pub stargazers_count: u64,
    pub forks_count: u64,
    pub open_issues_count: u64,
    pub language: String,
    pub topics: Vec<String>,
    pub updated_at: String,
    pub license_name: String,
    pub latest_release: Option<GitHubReleaseInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitHubSearchResult {
    pub total_count: u64,
    pub incomplete_results: bool,
    pub items: Vec<GitHubSearchRepo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitHubSearchParams {
    pub query: String,
    pub author: Option<String>,
    pub topic: Option<String>,
    pub language: Option<String>,
    pub min_stars: Option<u64>,
    pub filename: Option<String>,
    pub sort: Option<String>,
    pub order: Option<String>,
    pub per_page: Option<u32>,
    pub page: Option<u32>,
    pub has_releases: Option<bool>,
    pub installer_ext: Option<String>,
    pub account_id: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GhSearchOwner {
    login: String,
    avatar_url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GhSearchLicense {
    spdx_id: Option<String>,
    name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GhSearchRepoItem {
    id: u64,
    full_name: String,
    name: String,
    owner: GhSearchOwner,
    description: Option<String>,
    html_url: String,
    clone_url: String,
    ssh_url: String,
    default_branch: Option<String>,
    stargazers_count: u64,
    forks_count: u64,
    open_issues_count: u64,
    language: Option<String>,
    topics: Option<Vec<String>>,
    updated_at: Option<String>,
    license: Option<GhSearchLicense>,
}

#[derive(Debug, Deserialize)]
struct GhSearchReposResponse {
    total_count: u64,
    incomplete_results: bool,
    items: Vec<GhSearchRepoItem>,
}

#[derive(Debug, Deserialize)]
struct GhReleaseAssetRaw {
    name: String,
    size: u64,
    download_count: u64,
    browser_download_url: String,
    content_type: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GhReleaseRaw {
    tag_name: String,
    name: Option<String>,
    html_url: String,
    published_at: Option<String>,
    prerelease: Option<bool>,
    assets: Option<Vec<GhReleaseAssetRaw>>,
}

const INSTALLER_EXTENSIONS: &[&str] = &[
    ".dmg", ".pkg", ".exe", ".msi", ".deb", ".rpm", ".appimage", ".apk", ".aab", ".ipa", ".snap",
    ".flatpak", ".tar.gz", ".tgz", ".zip", ".7z", ".xz",
];

pub fn matches_installer_filter(asset_name: &str, installer_ext: Option<&str>) -> bool {
    let lower = asset_name.to_lowercase();
    match installer_ext.map(str::trim).filter(|s| !s.is_empty()) {
        Some(ext) if ext != "any" => {
            let normalized = if ext.starts_with('.') {
                ext.to_lowercase()
            } else {
                format!(".{}", ext.to_lowercase())
            };
            lower.ends_with(&normalized)
        }
        _ => INSTALLER_EXTENSIONS.iter().any(|ext| lower.ends_with(ext)),
    }
}

pub fn build_github_search_query(params: &GitHubSearchParams) -> String {
    let mut parts: Vec<String> = Vec::new();
    let q = params.query.trim();
    if !q.is_empty() {
        parts.push(q.to_string());
    }
    if let Some(author) = params.author.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        for a in author.split([',', ' ']).map(str::trim).filter(|s| !s.is_empty()) {
            parts.push(format!("user:{a}"));
        }
    }
    if let Some(topic) = params.topic.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        for t in topic.split([',', ' ']).map(str::trim).filter(|s| !s.is_empty()) {
            let clean = t.trim_start_matches('#');
            if !clean.is_empty() {
                parts.push(format!("topic:{clean}"));
            }
        }
    }
    if let Some(lang) = params.language.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        parts.push(format!("language:{lang}"));
    }
    if let Some(min_stars) = params.min_stars {
        if min_stars > 0 {
            parts.push(format!("stars:>={min_stars}"));
        }
    }
    if let Some(filename) = params.filename.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        parts.push(filename.to_string());
    }
    if parts.is_empty() {
        parts.push("stars:>=1000".to_string());
    }
    parts.join(" ")
}

fn github_optional_get(url: &str, token: Option<&str>) -> reqwest::RequestBuilder {
    github_request(reqwest::Method::GET, url, token)
}

async fn resolve_optional_auth(account_id: Option<String>) -> (String, Option<String>) {
    tokio::task::spawn_blocking(move || {
        let Ok(state) = load_state() else {
            return ("https://api.github.com".to_string(), None);
        };
        let account = account_id
            .as_deref()
            .and_then(|id| state.accounts.iter().find(|a| a.id == id))
            .or_else(|| {
                state
                    .default_account_id
                    .as_deref()
                    .and_then(|id| state.accounts.iter().find(|a| a.id == id))
            })
            .or_else(|| state.accounts.first());
        match account {
            Some(acc) => {
                let base = api_base_url(&acc.host);
                let token = get_token(&acc.id).ok();
                (base, token)
            }
            None => ("https://api.github.com".to_string(), None),
        }
    })
    .await
    .unwrap_or_else(|_| ("https://api.github.com".to_string(), None))
}

fn map_release(raw: GhReleaseRaw) -> GitHubReleaseInfo {
    GitHubReleaseInfo {
        tag_name: raw.tag_name.clone(),
        name: raw
            .name
            .filter(|n| !n.trim().is_empty())
            .unwrap_or_else(|| raw.tag_name.clone()),
        html_url: raw.html_url,
        published_at: raw.published_at.unwrap_or_default(),
        prerelease: raw.prerelease.unwrap_or(false),
        assets: raw
            .assets
            .unwrap_or_default()
            .into_iter()
            .map(|a| GitHubReleaseAsset {
                name: a.name,
                size: a.size,
                download_count: a.download_count,
                browser_download_url: a.browser_download_url,
                content_type: a.content_type.unwrap_or_default(),
            })
            .collect(),
    }
}

pub async fn get_repo_releases(
    owner: String,
    repo: String,
    account_id: Option<String>,
) -> Result<Vec<GitHubReleaseInfo>, String> {
    let (base, token) = resolve_optional_auth(account_id).await;
    let url = format!("{base}/repos/{owner}/{repo}/releases?per_page=10");
    let resp = github_optional_get(&url, token.as_deref())
        .send()
        .await
        .map_err(|e| format!("Failed to fetch releases: {e}"))?;
    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("GitHub API error ({status}): {body}"));
    }
    let raw: Vec<GhReleaseRaw> = resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse releases: {e}"))?;
    Ok(raw.into_iter().map(map_release).collect())
}

pub async fn search_github_repositories(
    params: GitHubSearchParams,
) -> Result<GitHubSearchResult, String> {
    let (base, token) = resolve_optional_auth(params.account_id.clone()).await;
    let q = build_github_search_query(&params);
    let sort = params
        .sort
        .as_deref()
        .filter(|s| matches!(*s, "stars" | "forks" | "updated" | "help-wanted-issues"))
        .unwrap_or("stars");
    let order = params
        .order
        .as_deref()
        .filter(|o| matches!(*o, "asc" | "desc"))
        .unwrap_or("desc");
    let per_page = params.per_page.unwrap_or(20).clamp(1, 50);
    let page = params.page.unwrap_or(1).max(1);

    let per_page_str = per_page.to_string();
    let page_str = page.to_string();
    let url = format!("{base}/search/repositories");

    let resp = github_optional_get(&url, token.as_deref())
        .query(&[
            ("q", q.as_str()),
            ("sort", sort),
            ("order", order),
            ("per_page", per_page_str.as_str()),
            ("page", page_str.as_str()),
        ])
        .send()
        .await
        .map_err(|e| format!("GitHub search failed: {e}"))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("GitHub search error ({status}): {body}"));
    }

    let parsed: GhSearchReposResponse = resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse GitHub search results: {e}"))?;

    let require_releases = params.has_releases.unwrap_or(false)
        || params
            .installer_ext
            .as_deref()
            .map(str::trim)
            .is_some_and(|s| !s.is_empty());
    let installer_ext = params.installer_ext.clone();

    let mut items: Vec<GitHubSearchRepo> = parsed
        .items
        .into_iter()
        .map(|r| {
            let license_name = r
                .license
                .and_then(|l| l.spdx_id.or(l.name))
                .filter(|s| s != "NOASSERTION")
                .unwrap_or_default();
            GitHubSearchRepo {
                id: r.id,
                full_name: r.full_name,
                name: r.name,
                owner: r.owner.login,
                owner_avatar_url: r.owner.avatar_url.unwrap_or_default(),
                description: r.description.unwrap_or_default(),
                html_url: r.html_url,
                clone_url: r.clone_url,
                ssh_url: r.ssh_url,
                default_branch: r.default_branch.unwrap_or_else(|| "main".to_string()),
                stargazers_count: r.stargazers_count,
                forks_count: r.forks_count,
                open_issues_count: r.open_issues_count,
                language: r.language.unwrap_or_default(),
                topics: r.topics.unwrap_or_default(),
                updated_at: r.updated_at.unwrap_or_default(),
                license_name,
                latest_release: None,
            }
        })
        .collect();

    if require_releases && !items.is_empty() {
        let sem = std::sync::Arc::new(tokio::sync::Semaphore::new(6));
        let mut join_set = tokio::task::JoinSet::new();
        for (idx, repo) in items.iter().enumerate() {
            let sem = sem.clone();
            let base = base.clone();
            let token = token.clone();
            let owner = repo.owner.clone();
            let name = repo.name.clone();
            join_set.spawn(async move {
                let _permit = sem.acquire_owned().await.ok();
                let url = format!("{base}/repos/{owner}/{name}/releases?per_page=3");
                let resp = github_optional_get(&url, token.as_deref()).send().await.ok()?;
                if !resp.status().is_success() {
                    return Some((idx, None));
                }
                let raw: Vec<GhReleaseRaw> = resp.json().await.ok()?;
                let rel = raw.into_iter().map(map_release).find(|r| !r.assets.is_empty());
                Some((idx, rel))
            });
        }
        while let Some(res) = join_set.join_next().await {
            if let Ok(Some((idx, rel))) = res {
                if let Some(slot) = items.get_mut(idx) {
                    slot.latest_release = rel;
                }
            }
        }
        items.retain(|repo| {
            let Some(rel) = &repo.latest_release else {
                return false;
            };
            rel.assets
                .iter()
                .any(|a| matches_installer_filter(&a.name, installer_ext.as_deref()))
        });
    }

    Ok(GitHubSearchResult {
        total_count: parsed.total_count,
        incomplete_results: parsed.incomplete_results,
        items,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::SavedRepo;
    use serde_json::json;
    use std::os::unix::fs::PermissionsExt;
    use std::sync::{Arc, Mutex, OnceLock};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    pub(super) mod mock_store {
        use crate::store::AppStateData;
        use std::collections::HashMap;
        use std::sync::{Mutex, OnceLock};

        #[derive(Default)]
        pub struct MockStoreState {
            pub state: Option<Result<AppStateData, String>>,
            pub save_err: Option<String>,
            pub store_token_err: Option<String>,
            pub tokens: HashMap<String, Result<String, String>>,
        }

        pub fn store() -> &'static Mutex<MockStoreState> {
            static STORE: OnceLock<Mutex<MockStoreState>> = OnceLock::new();
            STORE.get_or_init(|| Mutex::new(MockStoreState::default()))
        }

        pub fn clear() {
            let mut s = store().lock().unwrap();
            s.state = None;
            s.save_err = None;
            s.store_token_err = None;
            s.tokens.clear();
        }

        pub fn set_state(res: Result<AppStateData, String>) {
            store().lock().unwrap().state = Some(res);
        }

        pub fn set_token(id: &str, res: Result<String, String>) {
            store().lock().unwrap().tokens.insert(id.to_string(), res);
        }

        pub fn load_state() -> Result<AppStateData, String> {
            store()
                .lock()
                .unwrap()
                .state
                .clone()
                .unwrap_or_else(|| Ok(AppStateData::default()))
        }

        pub fn save_state(state: &AppStateData) -> Result<(), String> {
            let mut s = store().lock().unwrap();
            if let Some(err) = &s.save_err {
                return Err(err.clone());
            }
            s.state = Some(Ok(state.clone()));
            Ok(())
        }

        pub fn store_token(account_id: &str, token: &str) -> Result<(), String> {
            let mut s = store().lock().unwrap();
            if let Some(err) = &s.store_token_err {
                return Err(err.clone());
            }
            s.tokens.insert(account_id.to_string(), Ok(token.to_string()));
            Ok(())
        }

        pub fn get_token(account_id: &str) -> Result<String, String> {
            store()
                .lock()
                .unwrap()
                .tokens
                .get(account_id)
                .cloned()
                .unwrap_or_else(|| Err(format!("No token for {account_id}")))
        }

        pub fn delete_token(account_id: &str) {
            store().lock().unwrap().tokens.remove(account_id);
        }
    }

    fn gh_bin_store() -> &'static Mutex<String> {
        static BIN: OnceLock<Mutex<String>> = OnceLock::new();
        BIN.get_or_init(|| Mutex::new("gh".to_string()))
    }

    pub(super) fn gh_bin() -> String {
        gh_bin_store().lock().unwrap().clone()
    }

    fn set_gh_bin(path: &str) {
        *gh_bin_store().lock().unwrap() = path.to_string();
    }

    fn test_guard() -> &'static tokio::sync::Mutex<()> {
        static LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
        LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
    }

    fn make_account(id: &str, host: &str, login: &str) -> GitHubAccount {
        GitHubAccount {
            id: id.to_string(),
            login: login.to_string(),
            name: login.to_string(),
            email: format!("{login}@example.com"),
            avatar_url: String::new(),
            host: host.to_string(),
            auth_method: "pat".to_string(),
            ssh_key_path: None,
            created_at: "2024-01-01T00:00:00Z".to_string(),
        }
    }

    async fn spawn_mock_server<F>(handler: F) -> (u16, tokio::task::JoinHandle<()>)
    where
        F: Fn(String, String) -> (u16, String) + Send + Sync + 'static,
    {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let handler = Arc::new(handler);
        let handle = tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    break;
                };
                let handler = handler.clone();
                tokio::spawn(async move {
                    let mut buf = Vec::new();
                    let mut tmp = [0u8; 4096];
                    loop {
                        let Ok(n) = socket.read(&mut tmp).await else {
                            return;
                        };
                        if n == 0 {
                            return;
                        }
                        buf.extend_from_slice(&tmp[..n]);
                        if buf.windows(4).any(|w| w == b"\r\n\r\n") {
                            break;
                        }
                    }
                    let header_str = String::from_utf8_lossy(&buf).to_string();
                    let req_line = header_str.lines().next().unwrap_or("");
                    let mut parts = req_line.split_whitespace();
                    let method = parts.next().unwrap_or("GET").to_string();
                    let path = parts.next().unwrap_or("/").to_string();
                    let (status, resp_body) = handler(method, path);
                    let resp = format!(
                        "HTTP/1.1 {status} OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        resp_body.len(),
                        resp_body
                    );
                    let _ = socket.write_all(resp.as_bytes()).await;
                    let _ = socket.shutdown().await;
                });
            }
        });
        (port, handle)
    }

    async fn closed_port() -> u16 {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        l.local_addr().unwrap().port()
    }

    #[test]
    fn normalize_and_api_base_and_validation() {
        assert_eq!(normalize_host(""), "github.com");
        assert_eq!(normalize_host("  https://GitHub.com/ "), "github.com");
        assert_eq!(normalize_host("http://ghe.example.com/"), "ghe.example.com");
        assert_eq!(api_base_url("github.com"), "https://api.github.com");
        assert_eq!(api_base_url("ghe.example.com"), "https://ghe.example.com/api/v3");
        assert_eq!(api_base_url("mock.1234.local"), "http://127.0.0.1:1234");

        assert!(validate_repository_name("my-repo_1.0").is_ok());
        assert!(validate_repository_name("").is_err());
        assert!(validate_repository_name(".").is_err());
        assert!(validate_repository_name("..").is_err());
        assert!(validate_repository_name("a/b").is_err());
        assert!(validate_repository_name(&"a".repeat(101)).is_err());
    }

    #[test]
    fn build_search_query_combines_filters() {
        let params = GitHubSearchParams {
            query: "git client".to_string(),
            author: Some("torvalds, octocat".to_string()),
            topic: Some("rust, #tauri".to_string()),
            language: Some("Rust".to_string()),
            min_stars: Some(500),
            filename: Some("Cargo.toml".to_string()),
            sort: None,
            order: None,
            per_page: None,
            page: None,
            has_releases: None,
            installer_ext: None,
            account_id: None,
        };
        let q = build_github_search_query(&params);
        assert_eq!(
            q,
            "git client user:torvalds user:octocat topic:rust topic:tauri language:Rust stars:>=500 Cargo.toml"
        );

        let empty_params = GitHubSearchParams {
            query: "   ".to_string(),
            author: None,
            topic: None,
            language: None,
            min_stars: Some(0),
            filename: None,
            sort: None,
            order: None,
            per_page: None,
            page: None,
            has_releases: None,
            installer_ext: None,
            account_id: None,
        };
        assert_eq!(build_github_search_query(&empty_params), "stars:>=1000");
    }

    #[test]
    fn matches_installer_filter_checks_extensions() {
        assert!(matches_installer_filter("GitStudio_1.0.3_aarch64.dmg", None));
        assert!(matches_installer_filter("app-setup.exe", Some("any")));
        assert!(matches_installer_filter("app-setup.exe", Some(".exe")));
        assert!(matches_installer_filter("app-setup.exe", Some("exe")));
        assert!(!matches_installer_filter("source.txt", None));
        assert!(!matches_installer_filter("app.dmg", Some(".exe")));
    }

    #[tokio::test]
    async fn account_store_operations_and_login_with_pat() {
        let _g = test_guard().lock().await;
        mock_store::clear();

        // Empty token rejected
        assert!(login_with_pat("github.com".into(), "  ".into()).await.is_err());

        // Network error in fetch_user_profile
        let cp = closed_port().await;
        assert!(login_with_pat(format!("mock.{cp}.local"), "tok".into()).await.is_err());

        let mode = Arc::new(Mutex::new("ok_full".to_string()));
        let mode_srv = mode.clone();
        let (port, handle) = spawn_mock_server(move |_m, path| {
            let m = mode_srv.lock().unwrap().clone();
            if path == "/user" {
                return match m.as_str() {
                    "err_401" => (401, "unauthorized".into()),
                    "bad_json" => (200, "not-json".into()),
                    "no_email_primary" | "no_email_first" | "no_email_empty" => (
                        200,
                        json!({"login": "octo", "name": "  ", "email": null, "avatar_url": null}).to_string(),
                    ),
                    _ => (
                        200,
                        json!({"login": "octo", "name": "Octo Cat", "email": "octo@gh.com", "avatar_url": "https://av"}).to_string(),
                    ),
                };
            }
            if path == "/user/emails" {
                return match m.as_str() {
                    "no_email_primary" => (
                        200,
                        json!([
                            {"email": "a@b.com", "primary": false, "verified": true},
                            {"email": "p@b.com", "primary": true, "verified": true}
                        ])
                        .to_string(),
                    ),
                    "no_email_first" => (
                        200,
                        json!([{"email": "first@b.com", "primary": false, "verified": false}]).to_string(),
                    ),
                    _ => (200, "[]".into()),
                };
            }
            (404, "not found".into())
        })
        .await;

        let host = format!("mock.{port}.local");

        // 401 error
        *mode.lock().unwrap() = "err_401".into();
        assert!(login_with_pat(host.clone(), "tok".into()).await.is_err());

        // bad JSON
        *mode.lock().unwrap() = "bad_json".into();
        assert!(login_with_pat(host.clone(), "tok".into()).await.is_err());

        // Success: creates new account + sets default_account_id
        *mode.lock().unwrap() = "ok_full".into();
        let a1 = login_with_pat(host.clone(), "tok1".into()).await.unwrap();
        assert_eq!(a1.login, "octo");
        assert_eq!(a1.email, "octo@gh.com");

        // Primary verified email fallback + updates existing account
        *mode.lock().unwrap() = "no_email_primary".into();
        let a2 = login_with_pat(host.clone(), "tok2".into()).await.unwrap();
        assert_eq!(a2.id, a1.id);
        assert_eq!(a2.email, "p@b.com");
        assert_eq!(a2.name, "octo");

        // First email fallback
        *mode.lock().unwrap() = "no_email_first".into();
        let a3 = login_with_pat(host.clone(), "tok3".into()).await.unwrap();
        assert_eq!(a3.email, "first@b.com");

        // Noreply email fallback
        *mode.lock().unwrap() = "no_email_empty".into();
        let a4 = login_with_pat(host.clone(), "tok4".into()).await.unwrap();
        assert!(a4.email.starts_with("octo@users.noreply."));

        // set_default_account & remove_account
        let mut st = mock_store::load_state().unwrap();
        st.accounts.push(make_account("acc2", &host, "second"));
        st.repositories.push(SavedRepo {
            id: "r1".into(),
            name: "repo".into(),
            path: "/tmp/repo".into(),
            account_id: Some(a1.id.clone()),
            last_opened_at: "2024-01-01".into(),
        });
        mock_store::set_state(Ok(st));

        assert!(set_default_account("missing").is_err());
        let st_def = set_default_account("acc2").unwrap();
        assert_eq!(st_def.default_account_id.as_deref(), Some("acc2"));

        let _ = set_default_account(&a1.id).unwrap();
        let st_after = remove_account(&a1.id).unwrap();
        assert_eq!(st_after.default_account_id.as_deref(), Some("acc2"));
        assert_eq!(st_after.repositories[0].account_id, None);

        handle.abort();
        mock_store::clear();
    }

    #[tokio::test]
    async fn import_gh_cli_accounts_covers_all_paths() {
        let _g = test_guard().lock().await;
        mock_store::clear();

        // 1. NotFound
        set_gh_bin("/nonexistent/gh-binary-for-test");
        assert!(import_gh_cli_accounts().await.unwrap_err().contains("not installed"));

        // 2. PermissionDenied (non-executable file)
        let dir = std::env::temp_dir().join(format!("git_studio_gh_test_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let non_exec = dir.join("gh_noexec");
        std::fs::write(&non_exec, "#!/bin/sh\n").unwrap();
        std::fs::set_permissions(&non_exec, std::fs::Permissions::from_mode(0o644)).unwrap();
        set_gh_bin(non_exec.to_str().unwrap());
        assert!(import_gh_cli_accounts().await.unwrap_err().contains("Failed to run gh auth status"));

        // 3. No accounts found
        let empty_gh = dir.join("gh_empty");
        std::fs::write(&empty_gh, "#!/bin/sh\necho 'not logged in'\n").unwrap();
        std::fs::set_permissions(&empty_gh, std::fs::Permissions::from_mode(0o755)).unwrap();
        set_gh_bin(empty_gh.to_str().unwrap());
        assert!(import_gh_cli_accounts().await.unwrap_err().contains("No logged-in GitHub CLI accounts"));

        // 4. Accounts found, tokens fail / invalid -> Err("Found gh accounts...")
        let (port, handle) = spawn_mock_server(|_m, path| {
            if path == "/user" {
                return (
                    200,
                    json!({"login": "octo", "name": "Octo", "email": "o@e.com", "avatar_url": ""}).to_string(),
                );
            }
            (404, "not found".into())
        })
        .await;
        let host = format!("mock.{port}.local");

        let bad_tok_gh = dir.join("gh_bad_tok");
        let script_bad = format!(
            "#!/bin/sh\nif [ \"$2\" = \"status\" ]; then\n  echo 'Logged in to {host} account octo (keyring)'\n  exit 0\nfi\nexit 1\n"
        );
        std::fs::write(&bad_tok_gh, script_bad).unwrap();
        std::fs::set_permissions(&bad_tok_gh, std::fs::Permissions::from_mode(0o755)).unwrap();
        set_gh_bin(bad_tok_gh.to_str().unwrap());
        assert!(import_gh_cli_accounts().await.unwrap_err().contains("could not retrieve valid tokens"));

        // 5. Success with both --user token and fallback without --user
        let ok_gh = dir.join("gh_ok");
        let script_ok = format!(
            "#!/bin/sh\nif [ \"$2\" = \"status\" ]; then\n  echo 'Logged in to {host} account octo (keyring)'\n  echo 'Logged in to {host} as fallbackuser'\n  exit 0\nfi\nif [ \"$2\" = \"token\" ]; then\n  for arg in \"$@\"; do\n    if [ \"$arg\" = \"fallbackuser\" ]; then exit 1; fi\n  done\n  echo 'gho_valid_token'\n  exit 0\nfi\nexit 1\n"
        );
        std::fs::write(&ok_gh, script_ok).unwrap();
        std::fs::set_permissions(&ok_gh, std::fs::Permissions::from_mode(0o755)).unwrap();
        set_gh_bin(ok_gh.to_str().unwrap());
        let imported = import_gh_cli_accounts().await.unwrap();
        assert_eq!(imported.len(), 2);

        handle.abort();
        let _ = std::fs::remove_dir_all(&dir);
        mock_store::clear();
    }

    #[tokio::test]
    async fn create_repository_and_list_account_repos() {
        let _g = test_guard().lock().await;
        mock_store::clear();

        // Invalid name / account not found
        assert!(create_repository("acc1", "bad/name", "", false).await.is_err());
        assert!(create_repository("missing", "good-repo", "", false).await.is_err());
        assert!(list_account_repos("missing").await.is_err());

        // Network error
        let cp = closed_port().await;
        let mut st = AppStateData::default();
        st.accounts.push(make_account("closed", &format!("mock.{cp}.local"), "u"));
        mock_store::set_state(Ok(st));
        mock_store::set_token("closed", Ok("tok".into()));
        assert!(create_repository("closed", "good-repo", "", false).await.is_err());
        assert!(list_account_repos("closed").await.is_err());

        let mode = Arc::new(Mutex::new("ok".to_string()));
        let mode_srv = mode.clone();
        let (port, handle) = spawn_mock_server(move |method, path| {
            let m = mode_srv.lock().unwrap().clone();
            if m == "err" {
                return (422, "error".into());
            }
            if m == "bad_json" {
                return (200, "not-json".into());
            }
            let entry = json!({
                "id": 1, "full_name": "octo/demo", "name": "demo",
                "owner": {"login": "octo"}, "private": true,
                "description": "desc", "clone_url": "https://gh/octo/demo.git",
                "ssh_url": "git@gh:octo/demo.git", "default_branch": "main",
                "updated_at": "2024-01-01", "language": "Rust"
            });
            if method == "POST" && path == "/user/repos" {
                return (201, entry.to_string());
            }
            if method == "GET" && path.starts_with("/user/repos") {
                return (200, json!([entry]).to_string());
            }
            (404, "not found".into())
        })
        .await;

        let mut st = AppStateData::default();
        st.accounts.push(make_account("acc1", &format!("mock.{port}.local"), "octo"));
        mock_store::set_state(Ok(st));
        mock_store::set_token("acc1", Ok("tok".into()));

        let url = create_repository("acc1", "demo", "desc", true).await.unwrap();
        assert_eq!(url, "https://gh/octo/demo.git");

        let repos = list_account_repos("acc1").await.unwrap();
        assert_eq!(repos.len(), 1);
        assert_eq!(repos[0].full_name, "octo/demo");

        *mode.lock().unwrap() = "err".into();
        assert!(create_repository("acc1", "demo", "desc", true).await.is_err());
        assert!(list_account_repos("acc1").await.is_err());

        *mode.lock().unwrap() = "bad_json".into();
        assert!(create_repository("acc1", "demo", "desc", true).await.is_err());
        assert!(list_account_repos("acc1").await.is_err());

        handle.abort();
        mock_store::clear();
    }

    #[tokio::test]
    async fn releases_and_search_github_repositories() {
        let _g = test_guard().lock().await;
        mock_store::clear();

        // resolve_optional_auth when load_state fails or empty
        mock_store::set_state(Err("err".into()));
        let (b0, t0) = resolve_optional_auth(None).await;
        assert_eq!(b0, "https://api.github.com");
        assert!(t0.is_none());

        mock_store::set_state(Ok(AppStateData::default()));
        let (b1, t1) = resolve_optional_auth(None).await;
        assert_eq!(b1, "https://api.github.com");
        assert!(t1.is_none());

        // Network errors
        let cp = closed_port().await;
        let mut st_closed = AppStateData::default();
        st_closed.accounts.push(make_account("c1", &format!("mock.{cp}.local"), "u"));
        mock_store::set_state(Ok(st_closed));
        assert!(get_repo_releases("o".into(), "r".into(), Some("c1".into())).await.is_err());
        let base_params = GitHubSearchParams {
            query: "rust".into(),
            author: None,
            topic: None,
            language: None,
            min_stars: None,
            filename: None,
            sort: Some("stars".into()),
            order: Some("desc".into()),
            per_page: Some(10),
            page: Some(1),
            has_releases: None,
            installer_ext: None,
            account_id: Some("c1".into()),
        };
        assert!(search_github_repositories(base_params.clone()).await.is_err());

        let mode = Arc::new(Mutex::new("ok".to_string()));
        let mode_srv = mode.clone();
        let (port, handle) = spawn_mock_server(move |_m, path| {
            let m = mode_srv.lock().unwrap().clone();
            if m == "err" {
                return (500, "err".into());
            }
            if m == "bad_json" {
                return (200, "bad".into());
            }
            if path.starts_with("/repos/o/r1/releases") {
                return (
                    200,
                    json!([{
                        "tag_name": "v1.0.0", "name": "", "html_url": "https://rel",
                        "published_at": "2024-01-01", "prerelease": false,
                        "assets": [{
                            "name": "app.dmg", "size": 100, "download_count": 5,
                            "browser_download_url": "https://dl", "content_type": "application/octet-stream"
                        }]
                    }])
                    .to_string(),
                );
            }
            if path.starts_with("/repos/o/r2/releases") {
                return (404, "not found".into());
            }
            if path.starts_with("/search/repositories") {
                return (
                    200,
                    json!({
                        "total_count": 2,
                        "incomplete_results": false,
                        "items": [
                            {
                                "id": 1, "full_name": "o/r1", "name": "r1",
                                "owner": {"login": "o", "avatar_url": "https://av"},
                                "description": "d1", "html_url": "https://h1",
                                "clone_url": "https://c1", "ssh_url": "git@s1",
                                "default_branch": "main", "stargazers_count": 10,
                                "forks_count": 2, "open_issues_count": 1,
                                "language": "Rust", "topics": ["cli"],
                                "updated_at": "2024-01-01",
                                "license": {"spdx_id": "MIT", "name": "MIT License"}
                            },
                            {
                                "id": 2, "full_name": "o/r2", "name": "r2",
                                "owner": {"login": "o"},
                                "html_url": "https://h2", "clone_url": "https://c2", "ssh_url": "git@s2",
                                "stargazers_count": 5, "forks_count": 0, "open_issues_count": 0,
                                "license": {"spdx_id": "NOASSERTION", "name": "Other"}
                            }
                        ]
                    })
                    .to_string(),
                );
            }
            (404, "not found".into())
        })
        .await;

        let mut st = AppStateData::default();
        st.accounts.push(make_account("acc1", &format!("mock.{port}.local"), "o"));
        st.default_account_id = Some("acc1".into());
        mock_store::set_state(Ok(st));
        mock_store::set_token("acc1", Ok("tok".into()));

        // get_repo_releases ok
        let rels = get_repo_releases("o".into(), "r1".into(), None).await.unwrap();
        assert_eq!(rels.len(), 1);
        assert_eq!(rels[0].name, "v1.0.0");

        // search without releases filter
        let mut p = base_params.clone();
        p.account_id = None;
        let res = search_github_repositories(p.clone()).await.unwrap();
        assert_eq!(res.items.len(), 2);
        assert_eq!(res.items[0].license_name, "MIT");
        assert_eq!(res.items[1].license_name, "");

        // search with releases + installer_ext filter (keeps r1, drops r2)
        p.has_releases = Some(true);
        p.installer_ext = Some(".dmg".into());
        let res2 = search_github_repositories(p.clone()).await.unwrap();
        assert_eq!(res2.items.len(), 1);
        assert_eq!(res2.items[0].name, "r1");

        // Error and bad JSON paths
        *mode.lock().unwrap() = "err".into();
        assert!(get_repo_releases("o".into(), "r1".into(), None).await.is_err());
        assert!(search_github_repositories(p.clone()).await.is_err());

        *mode.lock().unwrap() = "bad_json".into();
        assert!(get_repo_releases("o".into(), "r1".into(), None).await.is_err());
        assert!(search_github_repositories(p).await.is_err());

        handle.abort();
        mock_store::clear();
    }

    #[test]
    fn parse_ssh_auth_username_extracts_login() {
        assert_eq!(
            parse_ssh_auth_username(
                "Hi octocat! You've successfully authenticated, but GitHub does not provide shell access.\n"
            ),
            Some("octocat".to_string())
        );
        assert_eq!(
            parse_ssh_auth_username(
                "Warning: Permanently added 'github.com' to the list of known hosts.\nHi jane-doe! You've successfully authenticated, but GitHub does not provide shell access."
            ),
            Some("jane-doe".to_string())
        );
        assert_eq!(
            parse_ssh_auth_username("git@github.com: Permission denied (publickey)."),
            None
        );
    }

    #[tokio::test]
    async fn login_with_ssh_key_validates_inputs() {
        let err = login_with_ssh_key("github.com".into(), "   ".into())
            .await
            .unwrap_err();
        assert!(err.contains("required"));

        let err2 = login_with_ssh_key("github.com".into(), "/nonexistent/ssh/key_file".into())
            .await
            .unwrap_err();
        assert!(err2.contains("not found"));
    }

    #[test]
    fn validate_ssh_key_name_checks_characters() {
        assert_eq!(validate_ssh_key_name(" id_ed25519_work ").unwrap(), "id_ed25519_work");
        assert!(validate_ssh_key_name("   ").is_err());
        assert!(validate_ssh_key_name("../bad").is_err());
        assert!(validate_ssh_key_name(".hidden").is_err());
        assert!(validate_ssh_key_name("bad/name").is_err());
        assert!(validate_ssh_key_name("bad name").is_err());
    }

    #[tokio::test]
    async fn generate_ssh_key_in_dir_creates_keypair_and_prevents_overwrite() {
        let base_dir = std::env::temp_dir().join(format!(
            "git_studio_ssh_test_{}_{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let ssh_dir = base_dir.join(".ssh");
        let generated = generate_ssh_key_in_dir(
            ssh_dir.clone(),
            "test_git_studio_key".into(),
            Some("test@example.com".into()),
        )
        .await
        .unwrap();

        assert!(std::path::Path::new(&generated.private_key_path).is_file());
        assert!(std::path::Path::new(&generated.public_key_path).is_file());
        assert!(generated.public_key.starts_with("ssh-ed25519 "));
        assert!(generated.public_key.contains("test@example.com"));

        // Second generation with same name should fail instead of overwriting
        let dup = generate_ssh_key_in_dir(ssh_dir, "test_git_studio_key".into(), None)
            .await
            .unwrap_err();
        assert!(dup.contains("already exists"));

        let _ = std::fs::remove_dir_all(&base_dir);
    }
}
