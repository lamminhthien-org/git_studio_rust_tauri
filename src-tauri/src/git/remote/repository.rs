use crate::git::config::set_repo_identity;
use crate::git::{resolve_repo_root, run_git, GitRunOptions};
use crate::store::{load_state, now_iso, save_state, SavedRepo};
use std::fs;
use std::path::{Path, PathBuf};
use uuid::Uuid;

pub(in crate::git) fn initialize_repository(
    parent: &Path,
    name: &str,
    user: &str,
    email: &str,
) -> Result<PathBuf, String> {
    crate::github::validate_repository_name(name)?;
    let target = parent.join(name);
    fs::create_dir(&target).map_err(|e| format!("Cannot create {}: {e}", target.display()))?;
    run_git(&["init", "-b", "main"], &target, &GitRunOptions::default())?;
    set_repo_identity(&target, user, email)?;
    run_git(
        &["commit", "--allow-empty", "-m", "Initial commit"],
        &target,
        &GitRunOptions::default(),
    )?;
    Ok(target)
}

pub fn create_local_repository(
    parent_dir: &str,
    name: &str,
    account_id: &str,
) -> Result<SavedRepo, String> {
    let state = load_state()?;
    let account = state
        .accounts
        .iter()
        .find(|a| a.id == account_id)
        .ok_or("Select a signed-in GitHub account.")?;
    let target = initialize_repository(Path::new(parent_dir), name, &account.name, &account.email)?;
    add_or_update_saved_repo(&target.to_string_lossy(), Some(account_id.to_string()))
}

/// Clone a repository with optional GitHub account authentication, add it to the store,
/// and optionally bind the account & local git identity.
pub fn clone_repository(
    url: &str,
    parent_dir: &str,
    folder_name: &str,
    account_id: Option<String>,
    configure_identity: bool,
) -> Result<SavedRepo, String> {
    let clean_url = url.trim();
    if clean_url.is_empty() {
        return Err("Repository URL is required.".to_string());
    }
    let parent = Path::new(parent_dir.trim());
    if !parent.exists() || !parent.is_dir() {
        return Err(format!("Destination directory does not exist: {parent_dir}"));
    }

    let derived_name = if !folder_name.trim().is_empty() {
        folder_name.trim().to_string()
    } else {
        clean_url
            .trim_end_matches('/')
            .rsplit('/')
            .next()
            .unwrap_or("repository")
            .trim_end_matches(".git")
            .to_string()
    };

    let target_dir = parent.join(&derived_name);
    if target_dir.exists() {
        return Err(format!(
            "Target folder already exists: {}",
            target_dir.to_string_lossy()
        ));
    }

    let target_str = target_dir.to_string_lossy().to_string();
    run_git(
        &["clone", clean_url, &target_str],
        parent,
        &GitRunOptions {
            account_id: account_id.clone(),
            ..Default::default()
        },
    )?;

    let repo_root = resolve_repo_root(&target_str)?;

    if configure_identity {
        if let Some(ref acct_id) = account_id {
            if let Ok(state) = load_state() {
                if let Some(acct) = state.accounts.iter().find(|a| &a.id == acct_id) {
                    let _ = set_repo_identity(Path::new(&repo_root), &acct.name, &acct.email);
                }
            }
        }
    }

    add_or_update_saved_repo(&repo_root, account_id)
}

pub fn add_or_update_saved_repo(
    dir_path: &str,
    account_id: Option<String>,
) -> Result<SavedRepo, String> {
    let repo_root = resolve_repo_root(dir_path)?;
    let repo_name = Path::new(&repo_root)
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| repo_root.clone());

    let mut state = load_state()?;

    if let Some(existing) = state.repositories.iter_mut().find(|r| r.path == repo_root) {
        existing.last_opened_at = now_iso();
        if account_id.is_some() {
            existing.account_id = account_id;
        }
        let cloned = existing.clone();
        state.active_repo_id = Some(cloned.id.clone());
        save_state(&state)?;
        return Ok(cloned);
    }

    // Auto-match account if none explicitly provided
    let resolved_account = account_id.or_else(|| state.default_account_id.clone());

    let saved = SavedRepo {
        id: Uuid::new_v4().to_string(),
        name: repo_name,
        path: repo_root,
        account_id: resolved_account,
        last_opened_at: now_iso(),
    };
    state.active_repo_id = Some(saved.id.clone());
    state.repositories.insert(0, saved.clone());
    save_state(&state)?;
    Ok(saved)
}
