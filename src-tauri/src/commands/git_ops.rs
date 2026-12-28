use crate::git::{self, ConflictFileContent, ConflictsResult, PushResult};
use std::path::Path;

use super::repo::StatusAndCreds;

#[tauri::command]
pub async fn git_status_and_creds(
    repo_path: String,
    account_id: Option<String>,
) -> Result<StatusAndCreds, String> {
    tokio::task::spawn_blocking(move || {
        let root = git::resolve_repo_root(&repo_path)?;
        let root_path = Path::new(&root);
        let status = git::get_status(root_path)?;
        let credentials = git::get_credentials_status(root_path, account_id.as_deref())?;
        Ok(StatusAndCreds {
            repo_root: root,
            status,
            credentials,
        })
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_diff(
    repo_path: String,
    file_path: String,
    staged: bool,
    untracked: bool,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::get_diff(Path::new(&repo_path), &file_path, staged, untracked)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_search_files(
    repo_path: String,
    query: String,
    max_results: Option<usize>,
) -> Result<git::FileSearchResponse, String> {
    tokio::task::spawn_blocking(move || git::search_repo_files(&repo_path, &query, max_results))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn git_search_code(
    repo_path: String,
    query: String,
    case_sensitive: Option<bool>,
    use_regex: Option<bool>,
    max_files: Option<usize>,
) -> Result<git::CodeSearchResponse, String> {
    tokio::task::spawn_blocking(move || {
        git::search_repo_code(
            &repo_path,
            &query,
            case_sensitive.unwrap_or(false),
            use_regex.unwrap_or(false),
            max_files,
        )
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn git_read_media_preview(
    repo_path: String,
    file_path: String,
    rev: Option<String>,
) -> Result<git::MediaPreview, String> {
    tokio::task::spawn_blocking(move || {
        git::read_media_preview(Path::new(&repo_path), &file_path, rev.as_deref())
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_read_file_lines(
    repo_path: String,
    file_path: String,
    rev: Option<String>,
    start_line: usize,
    end_line: usize,
) -> Result<git::FileLinesResponse, String> {
    tokio::task::spawn_blocking(move || {
        git::read_file_lines(
            Path::new(&repo_path),
            &file_path,
            rev.as_deref(),
            start_line,
            end_line,
        )
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_stage(
    repo_path: String,
    files: Vec<String>,
    stage: bool,
    all: bool,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        git::stage_files(Path::new(&repo_path), &files, stage, all)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_discard(
    repo_path: String,
    file_path: String,
    untracked: bool,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        git::discard_changes(Path::new(&repo_path), &file_path, untracked)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_push(
    repo_path: String,
    publish: bool,
    skip_husky: bool,
    force_with_lease: bool,
    account_id: Option<String>,
) -> Result<PushResult, String> {
    tokio::task::spawn_blocking(move || {
        git::push_or_publish(
            Path::new(&repo_path),
            publish,
            skip_husky,
            force_with_lease,
            account_id,
        )
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_fetch_or_pull(
    repo_path: String,
    action: String,
    account_id: Option<String>,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::fetch_or_pull(Path::new(&repo_path), &action, account_id)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_conflicts(repo_path: String) -> Result<ConflictsResult, String> {
    tokio::task::spawn_blocking(move || git::get_conflict_files(Path::new(&repo_path)))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_conflict_file(
    repo_path: String,
    file_path: String,
) -> Result<ConflictFileContent, String> {
    tokio::task::spawn_blocking(move || {
        git::get_conflict_file_content(Path::new(&repo_path), &file_path)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_conflict_resolve(
    repo_path: String,
    file_path: String,
    strategy: String,
    content: String,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        git::resolve_conflict_file(Path::new(&repo_path), &file_path, &strategy, &content)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}
