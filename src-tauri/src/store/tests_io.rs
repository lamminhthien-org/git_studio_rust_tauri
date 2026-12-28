use super::io::{
    load_state_from_path, save_state_to_path, state_cache, state_file_lock, STATE_PATH_OVERRIDE,
    TMP_FILE_SEQ,
};
use super::keychain::run_security_cmd;
use super::*;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::Ordering;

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

#[test]
fn atomic_save_and_load_round_trip() {
    let dir = std::env::temp_dir().join(format!(
        "git-studio-store-test-{}-{}",
        std::process::id(),
        TMP_FILE_SEQ.fetch_add(1, Ordering::Relaxed)
    ));
    let path = dir.join("nested").join("state.json");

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

    let err = load_state_from_path(&dir).unwrap_err();
    assert!(err.contains("Failed to read state.json"));

    let bad_json = dir.join("bad.json");
    fs::write(&bad_json, "{not valid json").unwrap();
    let err = load_state_from_path(&bad_json).unwrap_err();
    assert!(err.contains("Failed to parse state.json"));

    let blocker = dir.join("blocker");
    fs::write(&blocker, "x").unwrap();
    let err =
        save_state_to_path(&blocker.join("state.json"), &AppStateData::default()).unwrap_err();
    assert!(err.contains("Failed to create app data directory"));

    let target_dir = dir.join("target_dir");
    fs::create_dir_all(&target_dir).unwrap();
    let err = save_state_to_path(&target_dir, &AppStateData::default()).unwrap_err();
    assert!(err.contains("Failed to atomically replace state.json"));

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let ro_dir = dir.join("readonly");
        fs::create_dir_all(&ro_dir).unwrap();
        fs::set_permissions(&ro_dir, fs::Permissions::from_mode(0o555)).unwrap();
        let err =
            save_state_to_path(&ro_dir.join("state.json"), &AppStateData::default()).unwrap_err();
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

    *state_cache().write().unwrap_or_else(|e| e.into_inner()) = None;
    let cold = load_state().expect("cold load_state should succeed");
    assert!(cold.repositories.is_empty());

    let warm = load_state().expect("warm load_state should succeed");
    assert!(warm.repositories.is_empty());

    let mut updated = AppStateData::default();
    updated.theme = Some("nord".to_string());
    save_state(&updated).expect("save_state should succeed");
    let after_save = load_state().expect("load after save should hit cache");
    assert_eq!(after_save.theme.as_deref(), Some("nord"));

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

    *state_cache().write().unwrap_or_else(|e| e.into_inner()) = None;
    drop(_g);
    let _g2 = with_state_path(Err("no data dir".to_string()));
    assert!(load_state().is_err());
    assert!(save_state(&updated).is_err());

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
