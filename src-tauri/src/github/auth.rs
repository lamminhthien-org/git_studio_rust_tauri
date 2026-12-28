#[cfg(not(test))]
use crate::store::{delete_token, load_state, save_state, store_token};
use crate::store::{now_iso, AppStateData, GitHubAccount};
#[cfg(test)]
use super::tests_support::mock_store::{delete_token, load_state, save_state, store_token};
use std::collections::HashSet;
use std::process::Command;
use uuid::Uuid;

use super::client::{api_base_url, github_api_request, normalize_host};
use super::types::{GhEmailEntry, GhUserResponse};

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

#[allow(clippy::too_many_arguments)]
pub(super) fn upsert_account_in_store(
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

/// Detect and import all accounts logged into GitHub CLI (`gh`).
pub async fn import_gh_cli_accounts() -> Result<Vec<GitHubAccount>, String> {
    #[cfg(not(test))]
    let gh_exe = "gh".to_string();
    #[cfg(test)]
    let gh_exe = super::tests_support::gh_bin();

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
                _ => match Command::new(&gh_exe)
                    .env("PATH", crate::git::enhanced_path())
                    .args(["auth", "token", "--hostname", &host])
                    .output()
                {
                    Ok(out) if out.status.success() => {
                        String::from_utf8_lossy(&out.stdout).trim().to_string()
                    }
                    _ => continue,
                },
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
        return Err(
            "Found gh accounts, but could not retrieve valid tokens from gh CLI.".to_string(),
        );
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
