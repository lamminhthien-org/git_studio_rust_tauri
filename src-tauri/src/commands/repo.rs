use crate::git::{self, GitCredentialsStatus, GitStatus};
use crate::github;
use crate::store::{load_state, now_iso, save_state, AppStateData, SavedRepo};
use serde::Serialize;
use std::path::Path;
use tauri::Emitter;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusAndCreds {
    pub repo_root: String,
    pub status: GitStatus,
    pub credentials: GitCredentialsStatus,
}

#[tauri::command]
pub async fn add_local_repository(
    path: String,
    account_id: Option<String>,
) -> Result<SavedRepo, String> {
    tokio::task::spawn_blocking(move || git::add_or_update_saved_repo(&path, account_id))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

pub(crate) fn remove_repository_from_state(state: &mut AppStateData, repo_id: &str) {
    state.repositories.retain(|r| r.id != repo_id);
    if state.active_repo_id.as_deref() == Some(repo_id) {
        state.active_repo_id = state.repositories.first().map(|r| r.id.clone());
    }
}

#[tauri::command]
pub async fn remove_repository(repo_id: String) -> Result<AppStateData, String> {
    tokio::task::spawn_blocking(move || {
        let mut state = load_state()?;
        remove_repository_from_state(&mut state, &repo_id);
        save_state(&state)?;
        Ok(state)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

pub(crate) fn set_active_repository_in_state(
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
pub async fn set_active_repository(repo_id: String) -> Result<AppStateData, String> {
    tokio::task::spawn_blocking(move || {
        let mut state = load_state()?;
        set_active_repository_in_state(&mut state, &repo_id)?;
        save_state(&state)?;
        Ok(state)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

pub(crate) fn bind_repo_account_in_state(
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
pub async fn bind_repo_account(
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
pub async fn clone_repository(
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

#[tauri::command]
pub async fn create_repository(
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

pub(crate) fn validate_publish_status(status: &GitStatus) -> Result<bool, String> {
    if status.branch.is_empty() || status.branch == "(detached)" {
        return Err("Switch to a branch before publishing.".to_string());
    }
    Ok(status.oid == "(initial)")
}

#[tauri::command]
pub async fn publish_repository(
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
