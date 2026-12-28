use crate::github::{self, RemoteRepo};
use crate::store::{AppStateData, GitHubAccount};

#[tauri::command]
pub async fn github_login_pat(host: String, token: String) -> Result<GitHubAccount, String> {
    github::login_with_pat(host, token).await
}

#[tauri::command]
pub async fn github_login_ssh(host: String, key_path: String) -> Result<GitHubAccount, String> {
    github::login_with_ssh_key(host, key_path).await
}

#[tauri::command]
pub async fn github_list_ssh_keys() -> Vec<String> {
    tokio::task::spawn_blocking(github::list_ssh_keys)
        .await
        .unwrap_or_default()
}

#[tauri::command]
pub async fn github_generate_ssh_key(
    name: String,
    comment: Option<String>,
) -> Result<github::GeneratedSshKey, String> {
    github::generate_ssh_key(name, comment).await
}

#[tauri::command]
pub async fn github_import_gh_cli() -> Result<Vec<GitHubAccount>, String> {
    github::import_gh_cli_accounts().await
}

#[tauri::command]
pub async fn github_remove_account(account_id: String) -> Result<AppStateData, String> {
    tokio::task::spawn_blocking(move || github::remove_account(&account_id))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn github_set_default_account(account_id: String) -> Result<AppStateData, String> {
    tokio::task::spawn_blocking(move || github::set_default_account(&account_id))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn github_list_repos(account_id: String) -> Result<Vec<RemoteRepo>, String> {
    github::list_account_repos(&account_id).await
}

#[tauri::command]
pub async fn github_search_repositories(
    params: github::GitHubSearchParams,
) -> Result<github::GitHubSearchResult, String> {
    github::search_github_repositories(params).await
}

#[tauri::command]
pub async fn github_get_repo_releases(
    owner: String,
    repo: String,
    account_id: Option<String>,
) -> Result<Vec<github::GitHubReleaseInfo>, String> {
    github::get_repo_releases(owner, repo, account_id).await
}
