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
static TOKEN_LOOKUP_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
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

fn token_lookup_lock() -> &'static Mutex<()> {
    TOKEN_LOOKUP_LOCK.get_or_init(|| Mutex::new(()))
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
    #[serde(default)]
    pub ssh_key_path: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AppStateData {
    pub repositories: Vec<SavedRepo>,
    pub accounts: Vec<GitHubAccount>,
    pub active_repo_id: Option<String>,
    pub default_account_id: Option<String>,
    #[serde(default)]
    pub theme: Option<String>,
    #[serde(default)]
    pub zoom: Option<f64>,
}

#[cfg(test)]
type SecurityHook = Box<dyn FnMut(&[&str]) -> Result<std::process::Output, std::io::Error>>;

#[cfg(test)]
thread_local! {
    static STATE_PATH_OVERRIDE: std::cell::RefCell<Option<Result<PathBuf, String>>> =
        std::cell::RefCell::new(None);
    static SECURITY_HOOK: std::cell::RefCell<Option<SecurityHook>> =
        std::cell::RefCell::new(None);
}

fn run_security_cmd(args: &[&str]) -> Result<std::process::Output, std::io::Error> {
    #[cfg(test)]
    {
        let hooked = SECURITY_HOOK.with(|hook| {
            hook.borrow_mut().as_mut().map(|f| f(args))
        });
        if let Some(res) = hooked {
            return res;
        }
    }
    Command::new("/usr/bin/security").args(args).output()
}

pub fn state_file_path() -> Result<PathBuf, String> {
    #[cfg(test)]
    {
        let overridden = STATE_PATH_OVERRIDE.with(|cell| cell.borrow().clone());
        if let Some(res) = overridden {
            return res;
        }
    }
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

/// Immediately updates the in-memory state cache and persists to disk on a background thread
/// so rapid UI updates (e.g. zoom/theme changes) never block the main/IPC thread.
pub fn save_state_async(state: AppStateData) {
    *state_cache().write().unwrap_or_else(|e| e.into_inner()) = Some(state.clone());
    let Ok(path) = state_file_path() else {
        return;
    };
    std::thread::spawn(move || {
        let _guard = state_file_lock().lock().unwrap_or_else(|e| e.into_inner());
        let latest = state_cache()
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
            .unwrap_or(state);
        let _ = save_state_to_path(&path, &latest);
    });
}

pub fn now_iso() -> String {
    Utc::now().to_rfc3339()
}

/// Store a GitHub token securely in the macOS Keychain.
pub fn store_token(account_id: &str, token: &str) -> Result<(), String> {
    let output = run_security_cmd(&[
        "add-generic-password",
        "-U",
        "-s",
        KEYCHAIN_SERVICE,
        "-a",
        account_id,
        "-w",
        token,
    ])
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

    let _lookup_guard = token_lookup_lock().lock().unwrap_or_else(|e| e.into_inner());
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

    let output = run_security_cmd(&[
        "find-generic-password",
        "-s",
        KEYCHAIN_SERVICE,
        "-a",
        account_id,
        "-w",
    ])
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
    let _ = run_security_cmd(&[
        "delete-generic-password",
        "-s",
        KEYCHAIN_SERVICE,
        "-a",
        account_id,
    ]);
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

    struct SecurityHookGuard;
    impl Drop for SecurityHookGuard {
        fn drop(&mut self) {
            SECURITY_HOOK.with(|h| *h.borrow_mut() = None);
        }
    }

    fn with_security_hook<F>(f: F) -> SecurityHookGuard
    where
        F: FnMut(&[&str]) -> Result<std::process::Output, std::io::Error> + 'static,
    {
        SECURITY_HOOK.with(|h| *h.borrow_mut() = Some(Box::new(f)));
        SecurityHookGuard
    }

    struct StatePathGuard;
    impl Drop for StatePathGuard {
        fn drop(&mut self) {
            STATE_PATH_OVERRIDE.with(|c| *c.borrow_mut() = None);
        }
    }

    fn with_state_path(res: Result<PathBuf, String>) -> StatePathGuard {
        STATE_PATH_OVERRIDE.with(|c| *c.borrow_mut() = Some(res));
        StatePathGuard
    }

    fn fake_output(code: i32, stdout: &[u8], stderr: &[u8]) -> std::process::Output {
        use std::os::unix::process::ExitStatusExt;
        std::process::Output {
            status: std::process::ExitStatus::from_raw(code << 8),
            stdout: stdout.to_vec(),
            stderr: stderr.to_vec(),
        }
    }

    #[test]
    fn state_file_path_and_now_iso_work() {
        let p = state_file_path().expect("state_file_path should succeed");
        assert!(p.ends_with("com.gitstudio.mac/state.json"));

        let iso = now_iso();
        assert!(chrono::DateTime::parse_from_rfc3339(&iso).is_ok());
    }

    #[test]
    fn load_and_save_state_error_paths() {
        let dir = std::env::temp_dir().join(format!(
            "git-studio-store-err-{}-{}",
            std::process::id(),
            TMP_FILE_SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&dir).unwrap();

        // Reading a directory as state.json fails
        let err = load_state_from_path(&dir).unwrap_err();
        assert!(err.contains("Failed to read state.json"));

        // Invalid JSON fails to parse
        let bad_json = dir.join("bad.json");
        fs::write(&bad_json, "{not valid json").unwrap();
        let err = load_state_from_path(&bad_json).unwrap_err();
        assert!(err.contains("Failed to parse state.json"));

        // Parent is a regular file -> create_dir_all fails
        let blocker = dir.join("blocker");
        fs::write(&blocker, "x").unwrap();
        let err = save_state_to_path(&blocker.join("state.json"), &AppStateData::default())
            .unwrap_err();
        assert!(err.contains("Failed to create app data directory"));

        // Target path is an existing directory -> rename fails
        let target_dir = dir.join("target_dir");
        fs::create_dir_all(&target_dir).unwrap();
        let err = save_state_to_path(&target_dir, &AppStateData::default()).unwrap_err();
        assert!(err.contains("Failed to atomically replace state.json"));

        // Read-only parent directory -> write tmp file fails
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let ro_dir = dir.join("readonly");
            fs::create_dir_all(&ro_dir).unwrap();
            fs::set_permissions(&ro_dir, fs::Permissions::from_mode(0o555)).unwrap();
            let err =
                save_state_to_path(&ro_dir.join("state.json"), &AppStateData::default())
                    .unwrap_err();
            assert!(err.contains("Failed to write temporary state file"));
            fs::set_permissions(&ro_dir, fs::Permissions::from_mode(0o755)).unwrap();
        }

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn load_and_save_state_uses_cache_and_disk() {
        let dir = std::env::temp_dir().join(format!(
            "git-studio-store-cache-{}-{}",
            std::process::id(),
            TMP_FILE_SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let path = dir.join("state.json");
        let _g = with_state_path(Ok(path.clone()));

        // Clear cache so cold load runs
        *state_cache().write().unwrap_or_else(|e| e.into_inner()) = None;
        let cold = load_state().expect("cold load_state should succeed");
        assert!(cold.repositories.is_empty());

        // Warm load hits cache
        let warm = load_state().expect("warm load_state should succeed");
        assert!(warm.repositories.is_empty());

        // Save updates disk and cache
        let mut updated = AppStateData::default();
        updated.theme = Some("nord".to_string());
        save_state(&updated).expect("save_state should succeed");
        let after_save = load_state().expect("load after save should hit cache");
        assert_eq!(after_save.theme.as_deref(), Some("nord"));

        // Clear cache and test double-checked lock cache hit
        *state_cache().write().unwrap_or_else(|e| e.into_inner()) = None;
        {
            let lock_guard = state_file_lock().lock().unwrap_or_else(|e| e.into_inner());
            let handle = std::thread::spawn(load_state);
            std::thread::sleep(std::time::Duration::from_millis(15));
            *state_cache().write().unwrap_or_else(|e| e.into_inner()) = Some(updated.clone());
            drop(lock_guard);
            let raced = handle.join().unwrap().expect("raced load_state should hit cache");
            assert_eq!(raced.theme.as_deref(), Some("nord"));
        }

        // Clear cache and test state_file_path error propagation
        *state_cache().write().unwrap_or_else(|e| e.into_inner()) = None;
        drop(_g);
        let _g2 = with_state_path(Err("no data dir".to_string()));
        assert!(load_state().is_err());
        assert!(save_state(&updated).is_err());

        // Exercise real run_security_cmd fallback (no hook) on a nonexistent service
        let out = run_security_cmd(&[
            "find-generic-password",
            "-s",
            "com.gitstudio.mac.nonexistent_unit_test_service",
            "-a",
            "nobody",
        ])
        .expect("security binary should execute");
        assert!(!out.status.success());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn keychain_token_store_get_delete_all_branches() {
        let key = format!("__test_kc_account_{}", std::process::id());
        token_cache()
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&key);

        // store_token: io error
        {
            let _g = with_security_hook(|_| {
                Err(std::io::Error::new(std::io::ErrorKind::NotFound, "missing"))
            });
            let err = store_token(&key, "tok1").unwrap_err();
            assert!(err.contains("Failed to invoke macOS security CLI"));
        }

        // store_token: non-zero status
        {
            let _g = with_security_hook(|_| Ok(fake_output(1, b"", b"denied")));
            let err = store_token(&key, "tok1").unwrap_err();
            assert!(err.contains("Failed to save token in macOS Keychain: denied"));
        }

        // store_token: success
        {
            let _g = with_security_hook(|args| {
                assert_eq!(args[0], "add-generic-password");
                Ok(fake_output(0, b"", b""))
            });
            store_token(&key, "tok1").unwrap();
        }
        assert_eq!(get_token(&key).as_deref(), Ok("tok1"));

        // delete_token clears cache to None
        {
            let _g = with_security_hook(|args| {
                assert_eq!(args[0], "delete-generic-password");
                Ok(fake_output(0, b"", b""))
            });
            delete_token(&key);
        }
        assert!(get_token(&key).is_err());

        // Remove from cache to test get_token cache-miss paths
        token_cache()
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&key);

        // get_token: io error
        {
            let _g = with_security_hook(|_| {
                Err(std::io::Error::new(std::io::ErrorKind::Other, "io err"))
            });
            let err = get_token(&key).unwrap_err();
            assert!(err.contains("Failed to invoke macOS security CLI"));
        }

        // get_token: non-zero status -> caches None
        {
            let _g = with_security_hook(|_| Ok(fake_output(44, b"", b"not found")));
            let err = get_token(&key).unwrap_err();
            assert!(err.contains("Token not found in macOS Keychain: not found"));
        }

        // Remove from cache again and test get_token success
        token_cache()
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&key);
        {
            let _g = with_security_hook(|args| {
                assert_eq!(args[0], "find-generic-password");
                Ok(fake_output(0, b"  ghp_secret_123 \n", b""))
            });
            assert_eq!(get_token(&key).as_deref(), Ok("ghp_secret_123"));
        }

        token_cache()
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&key);
    }
}
