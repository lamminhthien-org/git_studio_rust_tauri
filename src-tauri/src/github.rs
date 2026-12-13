use crate::store::{
    delete_token, get_token, load_state, now_iso, save_state, store_token, AppStateData,
    GitHubAccount,
};
use reqwest::header::ACCEPT;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::process::Command;
use std::sync::OnceLock;
use std::time::Duration;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceFlowStart {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
    pub interval: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceFlowPollResult {
    pub status: String, // "pending" | "slow_down" | "expired" | "denied" | "authorized"
    pub message: Option<String>,
    pub account: Option<GitHubAccount>,
}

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

#[derive(Debug, Deserialize)]
struct DeviceCodeResponse {
    device_code: Option<String>,
    user_code: Option<String>,
    verification_uri: Option<String>,
    expires_in: Option<u64>,
    interval: Option<u64>,
    error: Option<String>,
    error_description: Option<String>,
}

#[derive(Debug, Deserialize)]
struct DeviceTokenResponse {
    access_token: Option<String>,
    error: Option<String>,
    error_description: Option<String>,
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

fn github_api_request(
    method: reqwest::Method,
    url: String,
    token: &str,
) -> reqwest::RequestBuilder {
    shared_http_client()
        .request(method, url)
        .header(ACCEPT, "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .bearer_auth(token.trim())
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
    token: &str,
) -> Result<GitHubAccount, String> {
    let mut state = load_state()?;

    let existing_idx = state
        .accounts
        .iter()
        .position(|a| a.host.eq_ignore_ascii_case(&host) && a.login.eq_ignore_ascii_case(&login));

    let account = if let Some(idx) = existing_idx {
        let id = state.accounts[idx].id.clone();
        store_token(&id, token)?;
        state.accounts[idx].name = name;
        state.accounts[idx].email = email;
        state.accounts[idx].avatar_url = avatar_url;
        state.accounts[idx].auth_method = auth_method;
        state.accounts[idx].clone()
    } else {
        let id = Uuid::new_v4().to_string();
        store_token(&id, token)?;
        let acct = GitHubAccount {
            id: id.clone(),
            login,
            name,
            email,
            avatar_url,
            host,
            auth_method,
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
            &clean_token,
        )
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

pub async fn start_device_flow(
    host: String,
    client_id: String,
) -> Result<DeviceFlowStart, String> {
    let clean_client = client_id.trim().to_string();
    if clean_client.is_empty() {
        return Err("GitHub OAuth App Client ID is required for browser device login.".to_string());
    }
    let clean_host = normalize_host(&host);
    let resp = shared_http_client()
        .post(format!("https://{clean_host}/login/device/code"))
        .header(ACCEPT, "application/json")
        .form(&[
            ("client_id", clean_client.as_str()),
            ("scope", "repo read:user user:email"),
        ])
        .send()
        .await
        .map_err(|e| format!("Failed to start GitHub device flow: {e}"))?;

    let payload: DeviceCodeResponse = resp
        .json()
        .await
        .map_err(|e| format!("Invalid response from GitHub device flow: {e}"))?;

    if let Some(err) = payload.error {
        return Err(payload.error_description.unwrap_or(err));
    }

    // Save the client_id for convenience without blocking Tokio workers.
    let _ = tokio::task::spawn_blocking(move || {
        if let Ok(mut state) = load_state() {
            state.oauth_client_id = Some(clean_client);
            let _ = save_state(&state);
        }
    })
    .await;

    Ok(DeviceFlowStart {
        device_code: payload.device_code.unwrap_or_default(),
        user_code: payload.user_code.unwrap_or_default(),
        verification_uri: payload
            .verification_uri
            .unwrap_or_else(|| format!("https://{clean_host}/login/device")),
        expires_in: payload.expires_in.unwrap_or(900),
        interval: payload.interval.unwrap_or(5),
    })
}

pub async fn poll_device_flow(
    host: String,
    client_id: String,
    device_code: String,
) -> Result<DeviceFlowPollResult, String> {
    let clean_host = normalize_host(&host);
    let resp = shared_http_client()
        .post(format!("https://{clean_host}/login/oauth/access_token"))
        .header(ACCEPT, "application/json")
        .form(&[
            ("client_id", client_id.trim()),
            ("device_code", device_code.trim()),
            ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
        ])
        .send()
        .await
        .map_err(|e| format!("Failed to poll GitHub device flow: {e}"))?;

    let payload: DeviceTokenResponse = resp
        .json()
        .await
        .map_err(|e| format!("Invalid token response from GitHub: {e}"))?;

    if let Some(token) = payload.access_token {
        let (login, name, email, avatar_url) = fetch_user_profile(&clean_host, &token).await?;
        let account = tokio::task::spawn_blocking(move || {
            upsert_account_in_store(
                clean_host,
                login,
                name,
                email,
                avatar_url,
                "oauth".to_string(),
                &token,
            )
        })
        .await
        .map_err(|e| format!("Task error: {e}"))??;
        return Ok(DeviceFlowPollResult {
            status: "authorized".to_string(),
            message: Some(format!("Signed in as @{}", account.login)),
            account: Some(account),
        });
    }

    match payload.error.as_deref() {
        Some("authorization_pending") => Ok(DeviceFlowPollResult {
            status: "pending".to_string(),
            message: Some("Waiting for browser authorization...".to_string()),
            account: None,
        }),
        Some("slow_down") => Ok(DeviceFlowPollResult {
            status: "slow_down".to_string(),
            message: Some("Slowing down polling interval...".to_string()),
            account: None,
        }),
        Some("expired_token") => Ok(DeviceFlowPollResult {
            status: "expired".to_string(),
            message: Some("Device code expired. Please try again.".to_string()),
            account: None,
        }),
        Some("access_denied") => Ok(DeviceFlowPollResult {
            status: "denied".to_string(),
            message: Some("Authorization was denied in browser.".to_string()),
            account: None,
        }),
        other => Err(payload
            .error_description
            .or_else(|| other.map(|s| s.to_string()))
            .unwrap_or_else(|| "Unknown OAuth polling error".to_string())),
    }
}

/// Detect and import all accounts logged into GitHub CLI (`gh`).
pub async fn import_gh_cli_accounts() -> Result<Vec<GitHubAccount>, String> {
    let discovered_tokens: Vec<(String, String)> = tokio::task::spawn_blocking(|| {
        let output = Command::new("gh")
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
            let token_out = Command::new("gh")
                .args(["auth", "token", "--hostname", &host, "--user", &login])
                .output()
                .or_else(|_| {
                    Command::new("gh")
                        .args(["auth", "token", "--hostname", &host])
                        .output()
                });

            let token = match token_out {
                Ok(out) if out.status.success() => {
                    String::from_utf8_lossy(&out.stdout).trim().to_string()
                }
                _ => {
                    // Fallback without --user
                    match Command::new("gh")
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
                    &token,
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
    let client = reqwest::Client::new();
    let mut req = client
        .get(url)
        .header(reqwest::header::USER_AGENT, "git-studio-mac")
        .header(reqwest::header::ACCEPT, "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28");
    if let Some(t) = token.filter(|t| !t.trim().is_empty()) {
        req = req.bearer_auth(t);
    }
    req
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
}
