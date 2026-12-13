use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock, RwLock};

const KEYCHAIN_SERVICE: &str = "com.gitstudio.mac.github";

static STATE_CACHE: OnceLock<RwLock<Option<AppStateData>>> = OnceLock::new();
static STATE_FILE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static TOKEN_CACHE: OnceLock<RwLock<HashMap<String, Option<String>>>> = OnceLock::new();
static TMP_FILE_SEQ: AtomicU64 = AtomicU64::new(0);

fn state_cache() -> &'static RwLock<Option<AppStateData>> {
    STATE_CACHE.get_or_init(|| RwLock::new(None))
}

fn state_file_lock() -> &'static Mutex<()> {
    STATE_FILE_LOCK.get_or_init(|| Mutex::new(()))
}

fn token_cache() -> &'static RwLock<HashMap<String, Option<String>>> {
    TOKEN_CACHE.get_or_init(|| RwLock::new(HashMap::new()))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedRepo {
    pub id: String,
    pub name: String,
    pub path: String,
    pub account_id: Option<String>,
    pub last_opened_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubAccount {
    pub id: String,
    pub login: String,
    pub name: String,
    pub email: String,
    pub avatar_url: String,
    pub host: String,
    pub auth_method: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AppStateData {
    pub repositories: Vec<SavedRepo>,
    pub accounts: Vec<GitHubAccount>,
    pub active_repo_id: Option<String>,
    pub default_account_id: Option<String>,
    pub oauth_client_id: Option<String>,
    #[serde(default)]
    pub theme: Option<String>,
    #[serde(default)]
    pub zoom: Option<f64>,
}

pub fn state_file_path() -> Result<PathBuf, String> {
    let base = dirs::data_dir()
        .or_else(dirs::home_dir)
        .ok_or_else(|| "Unable to determine application data directory.".to_string())?;
    Ok(base.join("com.gitstudio.mac").join("state.json"))
}

fn load_state_from_path(path: &Path) -> Result<AppStateData, String> {
    if !path.exists() {
        return Ok(AppStateData::default());
    }
    let raw = fs::read_to_string(path).map_err(|e| format!("Failed to read state.json: {e}"))?;
    let state: AppStateData =
        serde_json::from_str(&raw).map_err(|e| format!("Failed to parse state.json: {e}"))?;
    Ok(state)
}

fn save_state_to_path(path: &Path, state: &AppStateData) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create app data directory: {e}"))?;
    }
    let json = serde_json::to_string_pretty(state)
        .map_err(|e| format!("Failed to serialize state: {e}"))?;
    let seq = TMP_FILE_SEQ.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("state.json");
    let tmp_path = path.with_file_name(format!("{file_name}.tmp.{pid}.{seq}"));

    if let Err(e) = fs::write(&tmp_path, json) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Failed to write temporary state file: {e}"));
    }
    if let Err(e) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Failed to atomically replace state.json: {e}"));
    }
    Ok(())
}

pub fn load_state() -> Result<AppStateData, String> {
    if let Some(cached) = state_cache()
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
    {
        return Ok(cached.clone());
    }

    let _guard = state_file_lock().lock().unwrap_or_else(|e| e.into_inner());
    if let Some(cached) = state_cache()
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
    {
        return Ok(cached.clone());
    }

    let path = state_file_path()?;
    let state = load_state_from_path(&path)?;
    *state_cache().write().unwrap_or_else(|e| e.into_inner()) = Some(state.clone());
    Ok(state)
}

pub fn save_state(state: &AppStateData) -> Result<(), String> {
    let _guard = state_file_lock().lock().unwrap_or_else(|e| e.into_inner());
    let path = state_file_path()?;
    save_state_to_path(&path, state)?;
    *state_cache().write().unwrap_or_else(|e| e.into_inner()) = Some(state.clone());
    Ok(())
}

pub fn now_iso() -> String {
    Utc::now().to_rfc3339()
}

/// Store a GitHub token securely in the macOS Keychain.
pub fn store_token(account_id: &str, token: &str) -> Result<(), String> {
    let output = Command::new("/usr/bin/security")
        .args([
            "add-generic-password",
            "-U",
            "-s",
            KEYCHAIN_SERVICE,
            "-a",
            account_id,
            "-w",
            token,
        ])
        .output()
        .map_err(|e| format!("Failed to invoke macOS security CLI: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(format!("Failed to save token in macOS Keychain: {stderr}"));
    }
    token_cache()
        .write()
        .unwrap_or_else(|e| e.into_inner())
        .insert(account_id.to_string(), Some(token.to_string()));
    Ok(())
}

/// Retrieve a GitHub token from the macOS Keychain (with in-memory cache).
pub fn get_token(account_id: &str) -> Result<String, String> {
    if let Some(cached) = token_cache()
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .get(account_id)
    {
        return match cached {
            Some(tok) => Ok(tok.clone()),
            None => Err("Token not found in macOS Keychain.".to_string()),
        };
    }

    let output = Command::new("/usr/bin/security")
        .args([
            "find-generic-password",
            "-s",
            KEYCHAIN_SERVICE,
            "-a",
            account_id,
            "-w",
        ])
        .output()
        .map_err(|e| format!("Failed to invoke macOS security CLI: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        token_cache()
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .insert(account_id.to_string(), None);
        return Err(format!("Token not found in macOS Keychain: {stderr}"));
    }
    let token = String::from_utf8_lossy(&output.stdout).trim().to_string();
    token_cache()
        .write()
        .unwrap_or_else(|e| e.into_inner())
        .insert(account_id.to_string(), Some(token.clone()));
    Ok(token)
}

/// Delete a GitHub token from the macOS Keychain.
pub fn delete_token(account_id: &str) {
    let _ = Command::new("/usr/bin/security")
        .args([
            "delete-generic-password",
            "-s",
            KEYCHAIN_SERVICE,
            "-a",
            account_id,
        ])
        .output();
    token_cache()
        .write()
        .unwrap_or_else(|e| e.into_inner())
        .insert(account_id.to_string(), None);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn atomic_save_and_load_round_trip() {
        let dir = std::env::temp_dir().join(format!(
            "git-studio-store-test-{}-{}",
            std::process::id(),
            TMP_FILE_SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let path = dir.join("nested").join("state.json");

        // Loading a non-existent path returns default without creating parent directories.
        let initial = load_state_from_path(&path).expect("cold load should succeed");
        assert!(initial.repositories.is_empty());
        assert!(!dir.exists());

        let mut state = AppStateData::default();
        state.theme = Some("dracula".to_string());
        state.zoom = Some(1.25);
        state.active_repo_id = Some("repo-1".to_string());
        state.repositories.push(SavedRepo {
            id: "repo-1".to_string(),
            name: "demo".to_string(),
            path: "/tmp/demo".to_string(),
            account_id: Some("acct-1".to_string()),
            last_opened_at: "2026-01-01T00:00:00Z".to_string(),
        });

        save_state_to_path(&path, &state).expect("first atomic save should succeed");
        let loaded = load_state_from_path(&path).expect("load after save should succeed");
        assert_eq!(loaded.theme.as_deref(), Some("dracula"));
        assert_eq!(loaded.zoom, Some(1.25));
        assert_eq!(loaded.repositories.len(), 1);
        assert_eq!(loaded.repositories[0].name, "demo");

        // Second save atomically replaces existing file and leaves no temp files behind.
        state.theme = Some("tokyo-night".to_string());
        save_state_to_path(&path, &state).expect("second atomic save should succeed");
        let reloaded = load_state_from_path(&path).expect("reload should succeed");
        assert_eq!(reloaded.theme.as_deref(), Some("tokyo-night"));

        let entries: Vec<_> = fs::read_dir(path.parent().unwrap())
            .unwrap()
            .filter_map(|e| e.ok())
            .collect();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].file_name(), "state.json");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn token_cache_hits_without_keychain() {
        let key = format!("__test_cached_account_{}", std::process::id());
        {
            let mut map = token_cache().write().unwrap_or_else(|e| e.into_inner());
            map.insert(key.clone(), Some("ghp_cached_secret".to_string()));
        }
        assert_eq!(get_token(&key).as_deref(), Ok("ghp_cached_secret"));

        {
            let mut map = token_cache().write().unwrap_or_else(|e| e.into_inner());
            map.insert(key.clone(), None);
        }
        assert!(get_token(&key).is_err());

        token_cache()
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&key);
    }
}
