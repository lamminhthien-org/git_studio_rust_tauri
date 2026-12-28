use crate::git::{self, BranchesResult, DeleteBranchResult, WorktreeInfo};
use std::path::Path;

#[tauri::command]
pub async fn git_branches(repo_path: String) -> Result<BranchesResult, String> {
    tokio::task::spawn_blocking(move || git::get_branches(Path::new(&repo_path)))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_create_branch(
    repo_path: String,
    name: String,
    start_point: String,
    checkout: bool,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::create_branch(Path::new(&repo_path), &name, &start_point, checkout)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_switch_branch(repo_path: String, name: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || git::switch_branch(Path::new(&repo_path), &name))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_delete_branch(
    repo_path: String,
    name: String,
    force: bool,
) -> Result<DeleteBranchResult, String> {
    tokio::task::spawn_blocking(move || git::delete_branch(Path::new(&repo_path), &name, force))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_rename_branch(
    repo_path: String,
    old_name: String,
    new_name: String,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::rename_branch(Path::new(&repo_path), &old_name, &new_name)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_rebase(
    repo_path: String,
    target_branch: String,
    action: String,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::rebase_branch(Path::new(&repo_path), &target_branch, &action)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_merge(
    repo_path: String,
    source_branch: String,
    action: String,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::merge_branch(Path::new(&repo_path), &source_branch, &action)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_worktrees(repo_path: String) -> Result<Vec<WorktreeInfo>, String> {
    tokio::task::spawn_blocking(move || git::list_worktrees(Path::new(&repo_path)))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_worktree_add(
    repo_path: String,
    path: String,
    branch: String,
    create_branch: bool,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        git::add_worktree(Path::new(&repo_path), &path, &branch, create_branch)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_worktree_rename_branch(
    repo_path: String,
    old_branch: String,
    new_branch: String,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        git::rename_worktree_branch(Path::new(&repo_path), &old_branch, &new_branch)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_worktree_move(
    repo_path: String,
    path: String,
    new_path: String,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        git::move_worktree(Path::new(&repo_path), &path, &new_path)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_worktree_lock(
    repo_path: String,
    path: String,
    lock: bool,
    reason: String,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        git::lock_worktree(Path::new(&repo_path), &path, lock, &reason)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_worktree_remove(
    repo_path: String,
    path: String,
    force: bool,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        git::remove_worktree(Path::new(&repo_path), &path, force)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}
