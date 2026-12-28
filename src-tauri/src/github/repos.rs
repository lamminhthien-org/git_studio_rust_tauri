#[cfg(not(test))]
use crate::store::{get_token, load_state};
#[cfg(test)]
use super::tests_support::mock_store::{get_token, load_state};

use super::client::{api_base_url, github_api_request};
use super::types::{GhRepoEntry, RemoteRepo};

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
