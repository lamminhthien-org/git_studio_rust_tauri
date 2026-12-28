use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock, RwLock};

use super::models::AppStateData;

static STATE_CACHE: OnceLock<RwLock<Option<AppStateData>>> = OnceLock::new();
static STATE_FILE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
pub(super) static TMP_FILE_SEQ: AtomicU64 = AtomicU64::new(0);

pub(super) fn state_cache() -> &'static RwLock<Option<AppStateData>> {
    STATE_CACHE.get_or_init(|| RwLock::new(None))
}

pub(super) fn state_file_lock() -> &'static Mutex<()> {
    STATE_FILE_LOCK.get_or_init(|| Mutex::new(()))
}

#[cfg(test)]
thread_local! {
    pub(super) static STATE_PATH_OVERRIDE: std::cell::RefCell<Option<Result<PathBuf, String>>> =
        std::cell::RefCell::new(None);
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

pub(super) fn load_state_from_path(path: &Path) -> Result<AppStateData, String> {
    if !path.exists() {
        return Ok(AppStateData::default());
    }
    let raw = fs::read_to_string(path).map_err(|e| format!("Failed to read state.json: {e}"))?;
    let state: AppStateData =
        serde_json::from_str(&raw).map_err(|e| format!("Failed to parse state.json: {e}"))?;
    Ok(state)
}

pub(super) fn save_state_to_path(path: &Path, state: &AppStateData) -> Result<(), String> {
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
