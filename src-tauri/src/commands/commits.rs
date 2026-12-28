use crate::git::{self, CherryPickResult, CommitInfo, CommitMessageInfo};
use std::path::Path;

#[tauri::command]
pub async fn git_commits(
    repo_path: String,
    branch: String,
    limit: u32,
) -> Result<Vec<CommitInfo>, String> {
    tokio::task::spawn_blocking(move || git::get_commits(Path::new(&repo_path), &branch, limit))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_commit_diff(repo_path: String, sha: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || git::get_commit_diff(Path::new(&repo_path), &sha))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_branch_diff(
    repo_path: String,
    base: String,
    head: String,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || git::get_branch_diff(Path::new(&repo_path), &base, &head))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_multi_commit_diff(
    repo_path: String,
    shas: Vec<String>,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || git::get_multi_commit_diff(Path::new(&repo_path), &shas))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn git_commit(
    repo_path: String,
    message: String,
    description: String,
    skip_husky: bool,
    stage_all: bool,
    no_verify: Option<bool>,
    signoff: Option<bool>,
    allow_empty: Option<bool>,
    co_authors: Option<Vec<String>>,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::commit_changes(
            Path::new(&repo_path),
            &message,
            &description,
            skip_husky,
            stage_all,
            no_verify.unwrap_or(false),
            signoff.unwrap_or(false),
            allow_empty.unwrap_or(false),
            &co_authors.unwrap_or_default(),
        )
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_cherry_pick(
    repo_path: String,
    shas: Vec<String>,
    target_branch: String,
    action: String,
) -> Result<CherryPickResult, String> {
    tokio::task::spawn_blocking(move || {
        git::cherry_pick(Path::new(&repo_path), &shas, &target_branch, &action)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_squash(
    repo_path: String,
    count: u32,
    message: String,
    skip_husky: bool,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::squash_commits(Path::new(&repo_path), count, &message, skip_husky)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_revert(
    repo_path: String,
    shas: Vec<String>,
    action: String,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::revert_commits(Path::new(&repo_path), &shas, &action)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_commit_message(
    repo_path: String,
    sha: String,
) -> Result<CommitMessageInfo, String> {
    tokio::task::spawn_blocking(move || git::get_commit_message(Path::new(&repo_path), &sha))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_amend_commit(
    repo_path: String,
    message: String,
    description: String,
    skip_husky: bool,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::amend_commit(Path::new(&repo_path), &message, &description, skip_husky)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_undo_commit(repo_path: String) -> Result<CommitMessageInfo, String> {
    tokio::task::spawn_blocking(move || git::undo_commit(Path::new(&repo_path)))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_reset_to_commit(
    repo_path: String,
    sha: String,
    mode: String,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::reset_to_commit(Path::new(&repo_path), &sha, &mode)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_checkout_commit(repo_path: String, sha: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || git::checkout_commit(Path::new(&repo_path), &sha))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_squash_selected(
    repo_path: String,
    shas: Vec<String>,
    message: String,
    description: String,
    skip_husky: bool,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::squash_selected_commits(
            Path::new(&repo_path),
            &shas,
            &message,
            &description,
            skip_husky,
        )
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}
