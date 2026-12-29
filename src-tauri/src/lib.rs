//! Git Studio Tauri v2 backend library.
//!
//! Exposes all `#[tauri::command]` IPC endpoints consumed by the Vanilla ES Module
//! frontend (`frontend/js/`), manages native macOS windows, menus, filesystem
//! watchers, GitHub REST APIs, and local state persistence.
//!
//! # IPC Contract
//! Every command returns `Result<T, String>` where `T: serde::Serialize`.
//! Git conflict errors are JSON-serialized `git::GitErrorPayload` strings so the
//! frontend can parse them via `parseRustError()` and open the conflict resolver.

mod external;
mod git;
mod github;
mod menu;
mod pulls;
mod store;
mod updater;
mod watcher;
#[cfg(test)]
mod perf_tests;

use git::{
    BlameLine, BranchInfo, BranchesResult, CherryPickResult, CommitInfo, CommitMessageInfo,
    ConflictFileContent, ConflictsResult, DeleteBranchResult, FileHistoryEntry,
    GitCredentialsStatus, GitStatus, GlobalGitConfig, PushResult, ReflogEntry, StashInfo, TagInfo,
    WorktreeInfo,
};
use github::RemoteRepo;
use serde::Serialize;
use std::path::Path;
use store::{load_state, now_iso, save_state, save_state_async, AppStateData, GitHubAccount, SavedRepo};
use tauri::{Emitter, Manager};

fn resolve_window_theme(theme: &str) -> Option<tauri::Theme> {
    match theme {
        "light"
        | "light-high-contrast"
        | "light-colorblind"
        | "catppuccin-latte"
        | "ember"
        | "ayu-light"
        | "gruvbox-light"
        | "night-owl-light"
        | "rose-pine-dawn"
        | "solarized-light"
        | "tokyo-night-light" => Some(tauri::Theme::Light),
        "dark"
        | "dark-dimmed"
        | "dark-high-contrast"
        | "dark-colorblind"
        | "dracula"
        | "tokyo-night"
        | "catppuccin-mocha"
        | "nord"
        | "one-dark-pro"
        | "gruvbox-dark"
        | "solarized-dark"
        | "rose-pine"
        | "monokai-pro"
        | "ayu-dark"
        | "kanagawa"
        | "midnight"
        | "oled"
        | "dusk"
        | "night-owl"
        | "ayu-mirage" => Some(tauri::Theme::Dark),
        _ => None, // "system" -> follow macOS appearance
    }
}

fn normalize_theme(theme: &str) -> String {
    let valid = matches!(
        theme,
        "system"
            | "dark"
            | "light"
            | "dark-dimmed"
            | "dark-high-contrast"
            | "light-high-contrast"
            | "dark-colorblind"
            | "light-colorblind"
            | "dracula"
            | "tokyo-night"
            | "catppuccin-mocha"
            | "nord"
            | "one-dark-pro"
            | "gruvbox-dark"
            | "solarized-dark"
            | "rose-pine"
            | "monokai-pro"
            | "ayu-dark"
            | "kanagawa"
            | "midnight"
            | "oled"
            | "dusk"
            | "night-owl"
            | "ayu-mirage"
            | "catppuccin-latte"
            | "ember"
            | "ayu-light"
            | "gruvbox-light"
            | "night-owl-light"
            | "rose-pine-dawn"
            | "solarized-light"
            | "tokyo-night-light"
    );
    if valid {
        theme.to_string()
    } else {
        "dark".to_string()
    }
}

#[tauri::command]
fn set_theme(window: tauri::Window, theme: String) -> Result<AppStateData, String> {
    let normalized = normalize_theme(&theme);

    let _ = window.set_theme(resolve_window_theme(&normalized));

    let mut state = load_state()?;
    state.theme = Some(normalized);
    save_state_async(state.clone());
    Ok(state)
}

fn normalize_zoom(zoom: f64) -> f64 {
    if !zoom.is_finite() {
        1.0
    } else {
        (zoom.clamp(0.5, 2.5) * 100.0).round() / 100.0
    }
}

#[tauri::command]
fn set_zoom(webview: tauri::Webview, zoom: f64) -> Result<AppStateData, String> {
    let normalized = normalize_zoom(zoom);
    webview
        .set_zoom(normalized)
        .map_err(|e| format!("Failed to set zoom: {e}"))?;

    let mut state = load_state()?;
    state.zoom = Some(normalized);
    save_state_async(state.clone());
    Ok(state)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct StatusAndCreds {
    repo_root: String,
    status: GitStatus,
    credentials: GitCredentialsStatus,
}

#[tauri::command]
async fn get_app_state() -> Result<AppStateData, String> {
    tokio::task::spawn_blocking(load_state)
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn add_local_repository(path: String, account_id: Option<String>) -> Result<SavedRepo, String> {
    tokio::task::spawn_blocking(move || git::add_or_update_saved_repo(&path, account_id))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

fn remove_repository_from_state(state: &mut AppStateData, repo_id: &str) {
    state.repositories.retain(|r| r.id != repo_id);
    if state.active_repo_id.as_deref() == Some(repo_id) {
        state.active_repo_id = state.repositories.first().map(|r| r.id.clone());
    }
}

#[tauri::command]
async fn remove_repository(repo_id: String) -> Result<AppStateData, String> {
    tokio::task::spawn_blocking(move || {
        let mut state = load_state()?;
        remove_repository_from_state(&mut state, &repo_id);
        save_state(&state)?;
        Ok(state)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

fn set_active_repository_in_state(
    state: &mut AppStateData,
    repo_id: &str,
) -> Result<(), String> {
    if let Some(repo) = state.repositories.iter_mut().find(|r| r.id == repo_id) {
        repo.last_opened_at = now_iso();
        state.active_repo_id = Some(repo_id.to_string());
        Ok(())
    } else {
        Err("Repository not found.".to_string())
    }
}

#[tauri::command]
async fn set_active_repository(repo_id: String) -> Result<AppStateData, String> {
    tokio::task::spawn_blocking(move || {
        let mut state = load_state()?;
        set_active_repository_in_state(&mut state, &repo_id)?;
        save_state(&state)?;
        Ok(state)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

fn bind_repo_account_in_state(
    state: &mut AppStateData,
    repo_id: &str,
    account_id: Option<String>,
    apply_identity: bool,
) -> Result<Option<(String, String, String)>, String> {
    let repo_path = {
        let repo = state
            .repositories
            .iter_mut()
            .find(|r| r.id == repo_id)
            .ok_or_else(|| "Repository not found.".to_string())?;
        repo.account_id = account_id.clone();
        repo.path.clone()
    };

    if apply_identity {
        if let Some(ref aid) = account_id {
            if let Some(acct) = state.accounts.iter().find(|a| &a.id == aid) {
                return Ok(Some((repo_path, acct.name.clone(), acct.email.clone())));
            }
        }
    }

    Ok(None)
}

#[tauri::command]
async fn bind_repo_account(
    repo_id: String,
    account_id: Option<String>,
    apply_identity: bool,
) -> Result<AppStateData, String> {
    tokio::task::spawn_blocking(move || {
        let mut state = load_state()?;
        if let Some((repo_path, name, email)) =
            bind_repo_account_in_state(&mut state, &repo_id, account_id, apply_identity)?
        {
            git::set_repo_identity(Path::new(&repo_path), &name, &email)?;
        }

        save_state(&state)?;
        Ok(state)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn clone_repository(
    app: tauri::AppHandle,
    url: String,
    parent_dir: String,
    folder_name: String,
    account_id: Option<String>,
    configure_identity: bool,
) -> Result<SavedRepo, String> {
    let saved = tokio::task::spawn_blocking(move || {
        git::clone_repository(&url, &parent_dir, &folder_name, account_id, configure_identity)
    })
    .await
    .map_err(|e| format!("Clone task failed: {e}"))??;
    let _ = app.emit("repositories-changed", &saved);
    Ok(saved)
}

// ---- GitHub Multi-Account Commands ----

#[tauri::command]
async fn create_repository(
    parent_dir: String,
    name: String,
    account_id: String,
) -> Result<SavedRepo, String> {
    tokio::task::spawn_blocking(move || {
        git::create_local_repository(&parent_dir, &name, &account_id)
    })
    .await
    .map_err(|e| format!("Create task failed: {e}"))?
}

fn validate_publish_status(status: &GitStatus) -> Result<bool, String> {
    if status.branch.is_empty() || status.branch == "(detached)" {
        return Err("Switch to a branch before publishing.".to_string());
    }
    Ok(status.oid == "(initial)")
}

#[tauri::command]
async fn publish_repository(
    repo_path: String,
    account_id: String,
    name: String,
    description: String,
    private: bool,
) -> Result<String, String> {
    let (root, is_initial) = tokio::task::spawn_blocking(move || -> Result<(String, bool), String> {
        let root = git::resolve_repo_root(&repo_path)?;
        git::ensure_no_origin(Path::new(&root))?;
        let status = git::get_status(Path::new(&root))?;
        let is_initial = validate_publish_status(&status)?;
        Ok((root, is_initial))
    })
    .await
    .map_err(|e| format!("Publish task failed: {e}"))??;

    let url = github::create_repository(&account_id, name.trim(), &description, private).await?;
    tokio::task::spawn_blocking(move || {
        let path = Path::new(&root);
        git::run_git(&["remote", "add", "origin", &url], path, &git::GitRunOptions::default())
            .map_err(|e| format!("GitHub repository created at {url}, but adding origin failed: {e}"))?;
        git::add_or_update_saved_repo(&root, Some(account_id.clone()))
            .map_err(|e| format!("Origin added at {url}, but saving the account failed: {e}"))?;
        if is_initial {
            return Ok("Repository published. Commit your changes, then Push to upload them.".to_string());
        }
        git::push_or_publish(path, true, false, false, Some(account_id))
            .map_err(|e| format!("GitHub repository created and origin added at {url}, but push failed. Use Push to retry: {e}"))?;
        Ok("Repository published to GitHub.".to_string())
    })
    .await
    .map_err(|e| format!("Publish task failed: {e}"))?
}

#[tauri::command]
async fn github_login_pat(host: String, token: String) -> Result<GitHubAccount, String> {
    github::login_with_pat(host, token).await
}

#[tauri::command]
async fn github_login_ssh(host: String, key_path: String) -> Result<GitHubAccount, String> {
    github::login_with_ssh_key(host, key_path).await
}

#[tauri::command]
async fn github_list_ssh_keys() -> Vec<String> {
    tokio::task::spawn_blocking(github::list_ssh_keys)
        .await
        .unwrap_or_default()
}

#[tauri::command]
async fn github_generate_ssh_key(
    name: String,
    comment: Option<String>,
) -> Result<github::GeneratedSshKey, String> {
    github::generate_ssh_key(name, comment).await
}

#[tauri::command]
async fn github_import_gh_cli() -> Result<Vec<GitHubAccount>, String> {
    github::import_gh_cli_accounts().await
}

#[tauri::command]
async fn github_remove_account(account_id: String) -> Result<AppStateData, String> {
    tokio::task::spawn_blocking(move || github::remove_account(&account_id))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn github_set_default_account(account_id: String) -> Result<AppStateData, String> {
    tokio::task::spawn_blocking(move || github::set_default_account(&account_id))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn github_list_repos(account_id: String) -> Result<Vec<RemoteRepo>, String> {
    github::list_account_repos(&account_id).await
}

#[tauri::command]
async fn github_search_repositories(
    params: github::GitHubSearchParams,
) -> Result<github::GitHubSearchResult, String> {
    github::search_github_repositories(params).await
}

#[tauri::command]
async fn github_get_repo_releases(
    owner: String,
    repo: String,
    account_id: Option<String>,
) -> Result<Vec<github::GitHubReleaseInfo>, String> {
    github::get_repo_releases(owner, repo, account_id).await
}

// ---- Pull Requests ----

#[tauri::command]
async fn pr_list(repo_path: String, account_id: Option<String>, state: String) -> Result<serde_json::Value, String> {
    pulls::list(repo_path, account_id, state).await
}

#[tauri::command]
async fn pr_detail(repo_path: String, account_id: Option<String>, number: u64) -> Result<serde_json::Value, String> {
    pulls::detail(repo_path, account_id, number).await
}

#[tauri::command]
async fn pr_comments(repo_path: String, account_id: Option<String>, number: u64) -> Result<serde_json::Value, String> {
    pulls::comments(repo_path, account_id, number).await
}

#[tauri::command]
async fn pr_checks(repo_path: String, account_id: Option<String>, sha: String) -> Result<serde_json::Value, String> {
    pulls::checks(repo_path, account_id, sha).await
}

#[tauri::command]
async fn pr_rerun_checks(repo_path: String, account_id: Option<String>, sha: String) -> Result<u32, String> {
    pulls::rerun_checks(repo_path, account_id, sha).await
}

#[tauri::command]
async fn pr_branch_status(repo_path: String, account_id: Option<String>, branch: String) -> Result<serde_json::Value, String> {
    pulls::branch_status(repo_path, account_id, branch).await
}

fn build_notification_script(title: &str, body: &str) -> String {
    let esc = |s: &str| s.replace('\\', "\\\\").replace('"', "\\\"");
    format!(
        "display notification \"{}\" with title \"{}\" sound name \"Glass\"",
        esc(body),
        esc(title)
    )
}

/// Native macOS notification (no extra plugin required).
#[tauri::command]
fn notify_user(title: String, body: String) -> Result<(), String> {
    let script = build_notification_script(&title, &body);
    let mut cmd = std::process::Command::new("osascript");
    cmd.args(["-e", &script]);
    external::spawn_and_reap(cmd).map_err(|e| format!("Failed to send notification: {e}"))
}

#[tauri::command]
async fn pr_merge(
    repo_path: String,
    account_id: Option<String>,
    number: u64,
    method: String,
    title: Option<String>,
    message: Option<String>,
    sha: Option<String>,
) -> Result<serde_json::Value, String> {
    pulls::merge(repo_path, account_id, number, method, title, message, sha).await
}

#[tauri::command]
async fn pr_set_state(repo_path: String, account_id: Option<String>, number: u64, state: String) -> Result<(), String> {
    pulls::set_state(repo_path, account_id, number, state).await
}

#[tauri::command]
async fn pr_add_comment(repo_path: String, account_id: Option<String>, number: u64, body: String) -> Result<(), String> {
    pulls::add_comment(repo_path, account_id, number, body).await
}

#[tauri::command]
async fn pr_files(repo_path: String, account_id: Option<String>, number: u64) -> Result<serde_json::Value, String> {
    pulls::files(repo_path, account_id, number).await
}

#[tauri::command]
async fn pr_file_lines(
    repo_path: String,
    account_id: Option<String>,
    file_path: String,
    ref_sha: String,
    start_line: usize,
    end_line: usize,
) -> Result<serde_json::Value, String> {
    pulls::file_lines(repo_path, account_id, file_path, ref_sha, start_line, end_line).await
}

#[tauri::command]
async fn pr_submit_review(
    repo_path: String,
    account_id: Option<String>,
    number: u64,
    event: String,
    body: Option<String>,
) -> Result<serde_json::Value, String> {
    pulls::submit_review(repo_path, account_id, number, event, body).await
}

#[tauri::command]
async fn pr_create(
    repo_path: String,
    account_id: Option<String>,
    title: String,
    body: Option<String>,
    head: String,
    base: String,
    draft: bool,
) -> Result<serde_json::Value, String> {
    pulls::create(repo_path, account_id, title, body, head, base, draft).await
}

// ---- Git Studio Operations ----

#[tauri::command]
async fn git_status_and_creds(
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
async fn git_diff(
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
async fn git_search_files(
    repo_path: String,
    query: String,
    max_results: Option<usize>,
) -> Result<git::FileSearchResponse, String> {
    tokio::task::spawn_blocking(move || git::search_repo_files(&repo_path, &query, max_results))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
async fn git_search_code(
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
async fn git_read_media_preview(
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
async fn git_read_file_lines(
    repo_path: String,
    file_path: String,
    rev: Option<String>,
    start_line: usize,
    end_line: usize,
) -> Result<git::FileLinesResponse, String> {
    tokio::task::spawn_blocking(move || {
        git::read_file_lines(Path::new(&repo_path), &file_path, rev.as_deref(), start_line, end_line)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_stage(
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
async fn git_discard(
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
async fn git_branches(repo_path: String) -> Result<BranchesResult, String> {
    tokio::task::spawn_blocking(move || git::get_branches(Path::new(&repo_path)))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_create_branch(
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
async fn git_switch_branch(repo_path: String, name: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || git::switch_branch(Path::new(&repo_path), &name))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_delete_branch(
    repo_path: String,
    name: String,
    force: bool,
) -> Result<DeleteBranchResult, String> {
    tokio::task::spawn_blocking(move || git::delete_branch(Path::new(&repo_path), &name, force))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_rename_branch(
    repo_path: String,
    old_name: String,
    new_name: String,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || git::rename_branch(Path::new(&repo_path), &old_name, &new_name))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_commits(
    repo_path: String,
    branch: String,
    limit: u32,
) -> Result<Vec<CommitInfo>, String> {
    tokio::task::spawn_blocking(move || git::get_commits(Path::new(&repo_path), &branch, limit))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_commit_diff(repo_path: String, sha: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || git::get_commit_diff(Path::new(&repo_path), &sha))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_branch_diff(repo_path: String, base: String, head: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || git::get_branch_diff(Path::new(&repo_path), &base, &head))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_multi_commit_diff(repo_path: String, shas: Vec<String>) -> Result<String, String> {
    tokio::task::spawn_blocking(move || git::get_multi_commit_diff(Path::new(&repo_path), &shas))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_commit(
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
async fn get_global_git_config() -> Result<GlobalGitConfig, String> {
    tokio::task::spawn_blocking(git::get_global_git_config)
        .await
        .map_err(|e| format!("Task error: {e}"))
}

#[tauri::command]
async fn set_global_git_config(
    user_name: String,
    user_email: String,
    init_default_branch: String,
) -> Result<GlobalGitConfig, String> {
    tokio::task::spawn_blocking(move || {
        git::set_global_git_config(&user_name, &user_email, &init_default_branch)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
fn reveal_in_finder(path: String) -> Result<(), String> {
    external::reveal_in_finder(&path)
}

#[tauri::command]
fn open_with_default_program(path: String) -> Result<(), String> {
    external::open_with_default_program(&path)
}

#[tauri::command]
fn open_in_gitk(repo_path: String, file_path: Option<String>) -> Result<(), String> {
    external::open_in_gitk(&repo_path, file_path.as_deref())
}

#[tauri::command]
fn open_in_external_editor(
    path: String,
    editor_path: Option<String>,
    args: Option<String>,
) -> Result<(), String> {
    external::open_in_external_editor(&path, editor_path.as_deref(), args.as_deref())
}

#[tauri::command]
fn show_logs_in_finder(app_handle: tauri::AppHandle) -> Result<(), String> {
    external::show_logs_in_finder(&app_handle)
}

#[tauri::command]
async fn git_push(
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
async fn git_fetch_or_pull(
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
async fn git_stashes(repo_path: String) -> Result<Vec<StashInfo>, String> {
    tokio::task::spawn_blocking(move || git::list_stashes(Path::new(&repo_path)))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_worktrees(repo_path: String) -> Result<Vec<WorktreeInfo>, String> {
    tokio::task::spawn_blocking(move || git::list_worktrees(Path::new(&repo_path)))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_worktree_add(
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
async fn git_worktree_rename_branch(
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
async fn git_worktree_move(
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
async fn git_worktree_lock(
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
async fn git_worktree_remove(repo_path: String, path: String, force: bool) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        git::remove_worktree(Path::new(&repo_path), &path, force)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_stash_diff(repo_path: String, stash_ref: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || git::get_stash_diff(Path::new(&repo_path), &stash_ref))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_stash_action(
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
async fn git_cherry_pick(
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
async fn git_conflicts(repo_path: String) -> Result<ConflictsResult, String> {
    tokio::task::spawn_blocking(move || git::get_conflict_files(Path::new(&repo_path)))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_conflict_file(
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
async fn git_conflict_resolve(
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

#[tauri::command]
async fn git_squash(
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
async fn git_rebase(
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
async fn git_merge(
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
async fn git_create_tag(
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
async fn git_revert(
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
async fn git_commit_message(
    repo_path: String,
    sha: String,
) -> Result<CommitMessageInfo, String> {
    tokio::task::spawn_blocking(move || git::get_commit_message(Path::new(&repo_path), &sha))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_amend_commit(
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
async fn git_undo_commit(repo_path: String) -> Result<CommitMessageInfo, String> {
    tokio::task::spawn_blocking(move || git::undo_commit(Path::new(&repo_path)))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_reset_to_commit(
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
async fn git_checkout_commit(repo_path: String, sha: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || git::checkout_commit(Path::new(&repo_path), &sha))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_squash_selected(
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

// ---- External macOS Integrations ----

#[tauri::command]
async fn open_external(app: String, repo_path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || match app.as_str() {
        "vscode" => external::open_in_vscode(&repo_path),
        "vsrustium" => external::open_in_vsrustium(&repo_path),
        "rscode" => external::open_in_editor(&repo_path, Some("rscode"), "RSCode"),
        "cursor" => external::open_in_editor(&repo_path, Some("cursor"), "Cursor"),
        "antigravity" => external::open_in_editor(&repo_path, Some("antigravity"), "Antigravity"),
        "zed" => external::open_in_editor(&repo_path, Some("zed"), "Zed"),
        "windsurf" => external::open_in_editor(&repo_path, Some("windsurf"), "Windsurf"),
        "sublime" => external::open_in_editor(&repo_path, Some("subl"), "Sublime Text"),
        "xcode" => external::open_in_editor(&repo_path, Some("xed"), "Xcode"),
        "orca" => external::open_in_editor(&repo_path, Some("orca"), "Orca"),
        "ghostty" => external::open_in_ghostty(&repo_path),
        "terminal" => external::open_in_terminal(&repo_path),
        "iterm2" => external::open_in_editor(&repo_path, None, "iTerm"),
        "warp" => external::open_in_editor(&repo_path, None, "Warp"),
        "alacritty" => external::open_in_editor(&repo_path, None, "Alacritty"),
        "kitty" => external::open_in_editor(&repo_path, None, "kitty"),
        "herdr" => external::open_in_herdr(&repo_path),
        "finder" => external::open_in_finder(&repo_path),
        "github" => external::open_in_github(&repo_path),
        "github-actions" => external::open_in_github_path(&repo_path, "actions"),
        "github-deployments" => external::open_in_github_path(&repo_path, "deployments"),
        "github-issues" => external::open_in_github_path(&repo_path, "issues"),
        "github-pulls" => external::open_in_github_path(&repo_path, "pulls"),
        "github-releases" => external::open_in_github_path(&repo_path, "releases"),
        "github-packages" => external::open_in_github_path(&repo_path, "packages"),
        _ => Err(format!("Unsupported external app: {app}")),
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_list_tags(repo_path: String) -> Result<Vec<TagInfo>, String> {
    tokio::task::spawn_blocking(move || git::list_tags(&repo_path))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_delete_tag(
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
async fn git_push_tag(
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
async fn git_checkout_tag(repo_path: String, name: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || git::checkout_tag(&repo_path, &name))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_search_commits(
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
async fn git_blame_file(
    repo_path: String,
    file_path: String,
    rev: Option<String>,
) -> Result<Vec<BlameLine>, String> {
    tokio::task::spawn_blocking(move || git::git_blame_file(&repo_path, &file_path, rev.as_deref()))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_file_history(
    repo_path: String,
    file_path: String,
    limit: Option<usize>,
) -> Result<Vec<FileHistoryEntry>, String> {
    tokio::task::spawn_blocking(move || git::git_file_history(&repo_path, &file_path, limit))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_list_reflog(
    repo_path: String,
    limit: Option<usize>,
) -> Result<Vec<ReflogEntry>, String> {
    tokio::task::spawn_blocking(move || git::list_reflog(&repo_path, limit))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_recover_reflog_branch(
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

#[tauri::command]
async fn git_get_repo_settings(repo_path: String) -> Result<git::RepoSettings, String> {
    tokio::task::spawn_blocking(move || git::get_repo_settings(&repo_path))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_save_repo_settings(
    repo_path: String,
    remote_url: String,
    gitignore: String,
    git_user_name: String,
    git_user_email: String,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        git::save_repo_settings(
            &repo_path,
            &remote_url,
            &gitignore,
            &git_user_name,
            &git_user_email,
        )
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

fn resolve_default_clone_dir(home: Option<std::path::PathBuf>) -> String {
    home.map(|h| {
        let code_dir = h.join("Code");
        if code_dir.exists() {
            code_dir
        } else {
            h
        }
    })
    .unwrap_or_else(|| std::path::PathBuf::from("/"))
    .to_string_lossy()
    .to_string()
}

#[tauri::command]
fn get_default_clone_dir() -> String {
    resolve_default_clone_dir(dirs::home_dir())
}

fn percent_encode_component(input: &str) -> String {
    url::form_urlencoded::byte_serialize(input.as_bytes())
        .map(|chunk| match chunk {
            "+" => "%20",
            "%7E" => "~",
            other => other,
        })
        .collect()
}

fn build_pr_window_spec(
    repo_path: &str,
    repo_name: Option<String>,
    pr_number: Option<u64>,
) -> (String, String) {
    let encoded_repo = percent_encode_component(repo_path);
    let mut query = format!("index.html?window=pr&repoPath={}", encoded_repo);
    let subject = match pr_number {
        Some(num) => {
            query.push_str(&format!("&prNumber={}", num));
            format!("Pull Request #{}", num)
        }
        None => "Pull Requests".to_string(),
    };
    let title = repo_name
        .filter(|s| !s.trim().is_empty())
        .map(|s| format!("{} — {}", s, subject))
        .unwrap_or(subject);
    (query, title)
}

fn open_webview_window(
    app: &tauri::AppHandle,
    label_prefix: &str,
    query: String,
    title: String,
    inner_size: (f64, f64),
    min_inner_size: (f64, f64),
) -> Result<(), String> {
    let ts = chrono::Utc::now().timestamp_millis();
    let label = format!("{label_prefix}-{ts}");

    tauri::WebviewWindowBuilder::new(app, label, tauri::WebviewUrl::App(query.into()))
        .title(title)
        .inner_size(inner_size.0, inner_size.1)
        .min_inner_size(min_inner_size.0, min_inner_size.1)
        .resizable(true)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
async fn open_pr_window(
    app: tauri::AppHandle,
    repo_path: String,
    repo_name: Option<String>,
    pr_number: Option<u64>,
) -> Result<(), String> {
    let (query, title) = build_pr_window_spec(&repo_path, repo_name, pr_number);
    open_webview_window(&app, "pr", query, title, (980.0, 760.0), (640.0, 480.0))
}

fn build_repo_window_spec(repo_id: &str, repo_name: Option<String>) -> (String, String) {
    let encoded_repo_id = percent_encode_component(repo_id);
    let query = format!("index.html?window=repo&repoId={}", encoded_repo_id);
    let title = repo_name
        .filter(|s| !s.trim().is_empty())
        .map(|s| format!("{} — Git Studio", s))
        .unwrap_or_else(|| "Git Studio".to_string());
    (query, title)
}

#[tauri::command]
async fn open_repo_window(
    app: tauri::AppHandle,
    repo_id: String,
    repo_name: Option<String>,
) -> Result<(), String> {
    let (query, title) = build_repo_window_spec(&repo_id, repo_name);
    open_webview_window(&app, "repo", query, title, (1200.0, 800.0), (800.0, 560.0))
}

#[tauri::command]
async fn open_explore_window(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("explore") {
        let _ = win.set_focus();
        return Ok(());
    }
    tauri::WebviewWindowBuilder::new(
        &app,
        "explore",
        tauri::WebviewUrl::App("index.html?window=explore".into()),
    )
    .title("Explore GitHub Repositories")
    .inner_size(1100.0, 760.0)
    .min_inner_size(720.0, 520.0)
    .resizable(true)
    .build()
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = std::marker::PhantomData::<BranchInfo>;
    tauri::Builder::default()
        .manage(watcher::RepoWatcherState::default())
        .setup(|app| {
            if let Ok(state) = load_state() {
                if let Some(win) = app.get_webview_window("main") {
                    if let Some(theme) = state.theme.as_deref() {
                        let _ = win.set_theme(resolve_window_theme(theme));
                    }
                    if let Some(zoom) = state.zoom {
                        let _ = win.set_zoom(normalize_zoom(zoom));
                    }
                }
            }
            Ok(())
        })
        .menu(menu::build_menu)
        .on_menu_event(|app, event| {
            menu::handle_menu_event(app, event.id().as_ref());
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![
            git_read_media_preview,
            git_read_file_lines,
            git_search_files,
            git_search_code,
            get_app_state,
            set_theme,
            set_zoom,
            add_local_repository,
            remove_repository,
            set_active_repository,
            bind_repo_account,
            clone_repository,
            create_repository,
            publish_repository,
            github_login_pat,
            github_login_ssh,
            github_list_ssh_keys,
            github_generate_ssh_key,
            github_import_gh_cli,
            github_remove_account,
            github_set_default_account,
            github_list_repos,
            github_search_repositories,
            github_get_repo_releases,
            pr_list,
            pr_detail,
            pr_comments,
            pr_checks,
            pr_merge,
            pr_rerun_checks,
            pr_branch_status,
            notify_user,
            pr_set_state,
            pr_add_comment,
            pr_files,
            pr_file_lines,
            pr_submit_review,
            pr_create,
            open_pr_window,
            open_repo_window,
            open_explore_window,
            git_status_and_creds,
            git_diff,
            git_stage,
            git_discard,
            git_branches,
            git_create_branch,
            git_switch_branch,
            git_delete_branch,
            git_rename_branch,
            git_commits,
            git_commit_diff,
            git_branch_diff,
            git_multi_commit_diff,
            git_commit,
            git_push,
            git_fetch_or_pull,
            git_stashes,
            git_worktrees,
            git_worktree_add,
            git_worktree_move,
            git_worktree_rename_branch,
            git_worktree_lock,
            git_worktree_remove,
            git_stash_diff,
            git_stash_action,
            git_cherry_pick,
            git_conflicts,
            git_conflict_file,
            git_conflict_resolve,
            git_squash,
            git_rebase,
            git_merge,
            git_create_tag,
            git_list_tags,
            git_delete_tag,
            git_push_tag,
            git_checkout_tag,
            git_search_commits,
            git_blame_file,
            git_file_history,
            git_list_reflog,
            git_recover_reflog_branch,
            git_revert,
            git_commit_message,
            git_amend_commit,
            git_undo_commit,
            git_reset_to_commit,
            git_checkout_commit,
            git_squash_selected,
            git_get_repo_settings,
            git_save_repo_settings,
            open_external,
            get_default_clone_dir,
            get_global_git_config,
            set_global_git_config,
            reveal_in_finder,
            open_with_default_program,
            open_in_external_editor,
            open_in_gitk,
            show_logs_in_finder,
            watcher::watch_repo,
            watcher::unwatch_repo,
            updater::get_app_version,
            updater::check_for_update,
            updater::download_and_install_update,
            updater::relaunch_app,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Git Studio");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_repo(id: &str, path: &str) -> SavedRepo {
        SavedRepo {
            id: id.to_string(),
            name: format!("repo-{id}"),
            path: path.to_string(),
            account_id: None,
            last_opened_at: "2025-01-01T00:00:00Z".to_string(),
        }
    }

    fn sample_account(id: &str, name: &str, email: &str) -> GitHubAccount {
        GitHubAccount {
            id: id.to_string(),
            login: id.to_string(),
            name: name.to_string(),
            email: email.to_string(),
            avatar_url: String::new(),
            host: "github.com".to_string(),
            auth_method: "pat".to_string(),
            ssh_key_path: None,
            created_at: "2025-01-01T00:00:00Z".to_string(),
        }
    }

    fn sample_status(branch: &str, oid: &str) -> GitStatus {
        GitStatus {
            repo_root: "/tmp/repo".to_string(),
            oid: oid.to_string(),
            branch: branch.to_string(),
            upstream: String::new(),
            ahead: 0,
            behind: 0,
            staged: vec![],
            unstaged: vec![],
            conflicts: vec![],
            in_progress: git::InProgressOps {
                merge: false,
                rebase: false,
                cherry_pick: false,
                revert: false,
            },
        }
    }

    #[test]
    fn resolve_window_theme_maps_light_dark_and_system() {
        for light in [
            "light",
            "light-high-contrast",
            "light-colorblind",
            "catppuccin-latte",
            "ember",
            "ayu-light",
            "gruvbox-light",
            "night-owl-light",
            "rose-pine-dawn",
            "solarized-light",
            "tokyo-night-light",
        ] {
            assert_eq!(resolve_window_theme(light), Some(tauri::Theme::Light));
        }
        for dark in [
            "dark",
            "dark-dimmed",
            "dark-high-contrast",
            "dark-colorblind",
            "dracula",
            "tokyo-night",
            "catppuccin-mocha",
            "nord",
            "one-dark-pro",
            "gruvbox-dark",
            "solarized-dark",
            "rose-pine",
            "monokai-pro",
            "ayu-dark",
            "kanagawa",
            "midnight",
            "oled",
            "dusk",
            "night-owl",
            "ayu-mirage",
        ] {
            assert_eq!(resolve_window_theme(dark), Some(tauri::Theme::Dark));
        }
        assert_eq!(resolve_window_theme("system"), None);
        assert_eq!(resolve_window_theme("unknown"), None);
        assert_eq!(resolve_window_theme(""), None);
    }

    #[test]
    fn normalize_theme_accepts_known_and_defaults_unknown_to_dark() {
        let valid = [
            "system",
            "dark",
            "light",
            "dark-dimmed",
            "dark-high-contrast",
            "light-high-contrast",
            "dark-colorblind",
            "light-colorblind",
            "dracula",
            "tokyo-night",
            "catppuccin-mocha",
            "nord",
            "one-dark-pro",
            "gruvbox-dark",
            "solarized-dark",
            "rose-pine",
            "monokai-pro",
            "ayu-dark",
            "kanagawa",
            "midnight",
            "oled",
            "dusk",
            "night-owl",
            "ayu-mirage",
            "catppuccin-latte",
            "ember",
            "ayu-light",
            "gruvbox-light",
            "night-owl-light",
            "rose-pine-dawn",
            "solarized-light",
            "tokyo-night-light",
        ];
        for theme in valid {
            assert_eq!(normalize_theme(theme), theme);
        }
        assert_eq!(normalize_theme("solarized"), "dark");
        assert_eq!(normalize_theme(""), "dark");
    }

    #[test]
    fn normalize_zoom_clamps_rounds_and_handles_non_finite() {
        assert_eq!(normalize_zoom(f64::NAN), 1.0);
        assert_eq!(normalize_zoom(f64::INFINITY), 1.0);
        assert_eq!(normalize_zoom(f64::NEG_INFINITY), 1.0);
        assert_eq!(normalize_zoom(0.1), 0.5);
        assert_eq!(normalize_zoom(0.5), 0.5);
        assert_eq!(normalize_zoom(3.5), 2.5);
        assert_eq!(normalize_zoom(2.5), 2.5);
        assert_eq!(normalize_zoom(1.0), 1.0);
        assert_eq!(normalize_zoom(1.234), 1.23);
        assert_eq!(normalize_zoom(1.236), 1.24);
    }

    #[test]
    fn remove_repository_from_state_updates_active_repo() {
        let mut state = AppStateData {
            repositories: vec![sample_repo("r1", "/tmp/r1"), sample_repo("r2", "/tmp/r2")],
            active_repo_id: Some("r1".to_string()),
            ..Default::default()
        };

        // Removing non-existent repo leaves state untouched
        remove_repository_from_state(&mut state, "missing");
        assert_eq!(state.repositories.len(), 2);
        assert_eq!(state.active_repo_id.as_deref(), Some("r1"));

        // Removing active repo falls back to first remaining
        remove_repository_from_state(&mut state, "r1");
        assert_eq!(state.repositories.len(), 1);
        assert_eq!(state.active_repo_id.as_deref(), Some("r2"));

        // Removing last active repo clears active_repo_id
        remove_repository_from_state(&mut state, "r2");
        assert!(state.repositories.is_empty());
        assert_eq!(state.active_repo_id, None);
    }

    #[test]
    fn remove_repository_from_state_preserves_other_active_repo() {
        let mut state = AppStateData {
            repositories: vec![sample_repo("r1", "/tmp/r1"), sample_repo("r2", "/tmp/r2")],
            active_repo_id: Some("r1".to_string()),
            ..Default::default()
        };

        remove_repository_from_state(&mut state, "r2");
        assert_eq!(state.repositories.len(), 1);
        assert_eq!(state.active_repo_id.as_deref(), Some("r1"));
    }

    #[test]
    fn set_active_repository_in_state_updates_or_errors() {
        let mut state = AppStateData {
            repositories: vec![sample_repo("r1", "/tmp/r1")],
            ..Default::default()
        };

        let err = set_active_repository_in_state(&mut state, "missing").unwrap_err();
        assert_eq!(err, "Repository not found.");
        assert_eq!(state.active_repo_id, None);

        set_active_repository_in_state(&mut state, "r1").unwrap();
        assert_eq!(state.active_repo_id.as_deref(), Some("r1"));
        assert_ne!(state.repositories[0].last_opened_at, "2025-01-01T00:00:00Z");
    }

    #[test]
    fn bind_repo_account_in_state_covers_all_branches() {
        let mut state = AppStateData {
            repositories: vec![sample_repo("r1", "/tmp/r1")],
            accounts: vec![sample_account("a1", "Alice", "alice@example.com")],
            ..Default::default()
        };

        // Missing repo
        let err = bind_repo_account_in_state(&mut state, "missing", Some("a1".into()), true)
            .unwrap_err();
        assert_eq!(err, "Repository not found.");

        // apply_identity = false
        let identity =
            bind_repo_account_in_state(&mut state, "r1", Some("a1".into()), false).unwrap();
        assert_eq!(identity, None);
        assert_eq!(state.repositories[0].account_id.as_deref(), Some("a1"));

        // apply_identity = true, account_id = None
        let identity = bind_repo_account_in_state(&mut state, "r1", None, true).unwrap();
        assert_eq!(identity, None);
        assert_eq!(state.repositories[0].account_id, None);

        // apply_identity = true, unknown account
        let identity =
            bind_repo_account_in_state(&mut state, "r1", Some("unknown".into()), true).unwrap();
        assert_eq!(identity, None);
        assert_eq!(state.repositories[0].account_id.as_deref(), Some("unknown"));

        // apply_identity = true, known account
        let identity =
            bind_repo_account_in_state(&mut state, "r1", Some("a1".into()), true).unwrap();
        assert_eq!(
            identity,
            Some((
                "/tmp/r1".to_string(),
                "Alice".to_string(),
                "alice@example.com".to_string()
            ))
        );
        assert_eq!(state.repositories[0].account_id.as_deref(), Some("a1"));
    }

    #[test]
    fn validate_publish_status_checks_branch_and_initial_oid() {
        let err = validate_publish_status(&sample_status("", "abc123")).unwrap_err();
        assert_eq!(err, "Switch to a branch before publishing.");

        let err = validate_publish_status(&sample_status("(detached)", "abc123")).unwrap_err();
        assert_eq!(err, "Switch to a branch before publishing.");

        assert!(validate_publish_status(&sample_status("main", "(initial)")).unwrap());
        assert!(!validate_publish_status(&sample_status("main", "abc123")).unwrap());
    }

    #[test]
    fn build_notification_script_escapes_quotes_and_backslashes() {
        let plain = build_notification_script("Git Studio", "Push succeeded");
        assert_eq!(
            plain,
            "display notification \"Push succeeded\" with title \"Git Studio\" sound name \"Glass\""
        );

        let escaped = build_notification_script("He said \"hi\"", "path\\to\\\"file\"");
        assert_eq!(
            escaped,
            "display notification \"path\\\\to\\\\\\\"file\\\"\" with title \"He said \\\"hi\\\"\" sound name \"Glass\""
        );
    }

    #[test]
    fn resolve_default_clone_dir_prefers_code_subdir_and_falls_back() {
        assert_eq!(resolve_default_clone_dir(None), "/");

        let tmp_dir = std::env::temp_dir().join(format!(
            "git-studio-lib-test-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&tmp_dir).unwrap();
        assert_eq!(
            resolve_default_clone_dir(Some(tmp_dir.clone())),
            tmp_dir.to_string_lossy()
        );

        let code_dir = tmp_dir.join("Code");
        std::fs::create_dir(&code_dir).unwrap();
        assert_eq!(
            resolve_default_clone_dir(Some(tmp_dir.clone())),
            code_dir.to_string_lossy()
        );
        let _ = std::fs::remove_dir_all(&tmp_dir);

        assert!(!get_default_clone_dir().is_empty());
    }

    #[test]
    fn percent_encode_component_encodes_reserved_and_utf8_bytes() {
        assert_eq!(percent_encode_component(""), "");
        assert_eq!(percent_encode_component("AZaz09-_.~"), "AZaz09-_.~");
        assert_eq!(
            percent_encode_component("/Users/a b/c?d=1&e=100%"),
            "%2FUsers%2Fa%20b%2Fc%3Fd%3D1%26e%3D100%25"
        );
        assert_eq!(percent_encode_component("é"), "%C3%A9");
    }

    #[test]
    fn build_pr_window_spec_formats_query_and_title() {
        let (query, title) =
            build_pr_window_spec("/tmp/my repo", Some("my-repo".into()), Some(42));
        assert_eq!(
            query,
            "index.html?window=pr&repoPath=%2Ftmp%2Fmy%20repo&prNumber=42"
        );
        assert_eq!(title, "my-repo — Pull Request #42");

        let (query, title) = build_pr_window_spec("/tmp/repo", Some("   ".into()), None);
        assert_eq!(query, "index.html?window=pr&repoPath=%2Ftmp%2Frepo");
        assert_eq!(title, "Pull Requests");

        let (query, title) = build_pr_window_spec("/tmp/repo", None, Some(7));
        assert_eq!(
            query,
            "index.html?window=pr&repoPath=%2Ftmp%2Frepo&prNumber=7"
        );
        assert_eq!(title, "Pull Request #7");

        let (query, title) = build_pr_window_spec("/tmp/repo", Some("app".into()), None);
        assert_eq!(query, "index.html?window=pr&repoPath=%2Ftmp%2Frepo");
        assert_eq!(title, "app — Pull Requests");
    }

    #[test]
    fn build_repo_window_spec_formats_query_and_title() {
        let (query, title) = build_repo_window_spec("repo/1", Some("My App".into()));
        assert_eq!(query, "index.html?window=repo&repoId=repo%2F1");
        assert_eq!(title, "My App — Git Studio");

        let (query, title) = build_repo_window_spec("repo-2", Some("   ".into()));
        assert_eq!(query, "index.html?window=repo&repoId=repo-2");
        assert_eq!(title, "Git Studio");

        let (query, title) = build_repo_window_spec("repo-3", None);
        assert_eq!(query, "index.html?window=repo&repoId=repo-3");
        assert_eq!(title, "Git Studio");
    }

    #[test]
    fn status_and_creds_serializes_with_camel_case() {
        let payload = StatusAndCreds {
            repo_root: "/tmp/repo".to_string(),
            status: sample_status("main", "abc123"),
            credentials: GitCredentialsStatus {
                user_name: "Alice".to_string(),
                user_email: "alice@example.com".to_string(),
                credential_helper: String::new(),
                remotes: vec![],
                bound_account: None,
            },
        };
        let value = serde_json::to_value(&payload).unwrap();
        assert_eq!(value["repoRoot"], "/tmp/repo");
        assert_eq!(value["status"]["branch"], "main");
        assert_eq!(value["credentials"]["userName"], "Alice");
    }
}
