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

mod commands;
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

pub(crate) use commands::windows::percent_encode_component;

use commands::settings::{normalize_zoom, resolve_window_theme};
use commands::*;
use git::BranchInfo;
use store::load_state;
use tauri::Manager;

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
