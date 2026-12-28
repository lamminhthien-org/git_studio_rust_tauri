use crate::git::{self, BlameLine, CommitInfo, FileHistoryEntry, ReflogEntry, StashInfo, TagInfo};
use std::path::Path;

#[tauri::command]
pub async fn git_stashes(repo_path: String) -> Result<Vec<StashInfo>, String> {
    tokio::task::spawn_blocking(move || git::list_stashes(Path::new(&repo_path)))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_stash_diff(repo_path: String, stash_ref: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || git::get_stash_diff(Path::new(&repo_path), &stash_ref))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_stash_action(
    repo_path: String,
    action: String,
    stash_ref: String,
    message: String,
    include_untracked: bool,
    include_all: Option<bool>,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::stash_action(
            Path::new(&repo_path),
            &action,
            &stash_ref,
            &message,
            include_untracked,
            include_all.unwrap_or(false),
        )
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_create_tag(
    repo_path: String,
    sha: String,
    name: String,
    message: String,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::create_tag(Path::new(&repo_path), &sha, &name, &message)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_list_tags(repo_path: String) -> Result<Vec<TagInfo>, String> {
    tokio::task::spawn_blocking(move || git::list_tags(&repo_path))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_delete_tag(
    repo_path: String,
    name: String,
    delete_remote: Option<bool>,
    account_id: Option<String>,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        git::delete_tag(
            &repo_path,
            &name,
            delete_remote.unwrap_or(false),
            account_id.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_push_tag(
    repo_path: String,
    name: Option<String>,
    account_id: Option<String>,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::push_tag(&repo_path, name.as_deref(), account_id.as_deref())
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_checkout_tag(repo_path: String, name: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || git::checkout_tag(&repo_path, &name))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_search_commits(
    repo_path: String,
    branch: Option<String>,
    query: Option<String>,
    author: Option<String>,
    path_filter: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<CommitInfo>, String> {
    tokio::task::spawn_blocking(move || {
        git::search_commits(
            &repo_path,
            branch.as_deref(),
            query.as_deref(),
            author.as_deref(),
            path_filter.as_deref(),
            limit,
        )
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_blame_file(
    repo_path: String,
    file_path: String,
    rev: Option<String>,
) -> Result<Vec<BlameLine>, String> {
    tokio::task::spawn_blocking(move || {
        git::git_blame_file(&repo_path, &file_path, rev.as_deref())
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_file_history(
    repo_path: String,
    file_path: String,
    limit: Option<usize>,
) -> Result<Vec<FileHistoryEntry>, String> {
    tokio::task::spawn_blocking(move || git::git_file_history(&repo_path, &file_path, limit))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_list_reflog(
    repo_path: String,
    limit: Option<usize>,
) -> Result<Vec<ReflogEntry>, String> {
    tokio::task::spawn_blocking(move || git::list_reflog(&repo_path, limit))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_recover_reflog_branch(
    repo_path: String,
    branch_name: String,
    target_sha: String,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::recover_reflog_branch(&repo_path, &branch_name, &target_sha)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}
