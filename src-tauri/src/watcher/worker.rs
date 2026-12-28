use notify::{Config, Event, RecommendedWatcher, RecursiveMode, Watcher};
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread;

use super::debounce::run_debounce_worker;
use super::filter::{is_ignored_top_level_dir, process_notify_event};
use super::{
    ActiveWatcher, RepoFsChangedPayload, WatcherMsg, WATCHER_CHANNEL_CAPACITY, WATCHER_DEBOUNCE,
    WATCHER_MAX_WAIT,
};

pub(super) fn watch_repo_impl<F>(
    inner: Arc<Mutex<Option<ActiveWatcher>>>,
    repo_path: String,
    emit: F,
) -> Result<(), String>
where
    F: FnMut(RepoFsChangedPayload) + Send + 'static,
{
    {
        let guard = inner.lock().map_err(|e| e.to_string())?;
        if let Some(existing) = guard.as_ref() {
            if existing.repo_path == repo_path {
                return Ok(());
            }
        }
    }

    let root = PathBuf::from(&repo_path);
    if !root.exists() {
        return Err(format!("Repository path does not exist: {}", repo_path));
    }
    let canonical_root = std::fs::canonicalize(&root).unwrap_or_else(|_| root.clone());

    let (tx, rx) = mpsc::sync_channel::<WatcherMsg>(WATCHER_CHANNEL_CAPACITY);
    let pending_meta = Arc::new(AtomicBool::new(false));
    let stopped = Arc::new(AtomicBool::new(false));

    let cb_tx = tx.clone();
    let cb_pending_meta = Arc::clone(&pending_meta);
    let cb_root = root.clone();
    let cb_canonical_root = canonical_root;

    let mut watcher = RecommendedWatcher::new(
        move |res: Result<Event, notify::Error>| {
            process_notify_event(
                res,
                &cb_root,
                &cb_canonical_root,
                &cb_pending_meta,
                &cb_tx,
            );
        },
        Config::default(),
    )
    .map_err(|e| format!("Failed to create file watcher: {}", e))?;

    watcher
        .watch(&root, RecursiveMode::NonRecursive)
        .map_err(|e| format!("Failed to watch repository: {}", e))?;

    if let Ok(entries) = std::fs::read_dir(&root) {
        for entry in entries.flatten() {
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            if !ft.is_dir() {
                continue;
            }
            let path = entry.path();
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if name == ".git" {
                let _ = watcher.watch(&path, RecursiveMode::NonRecursive);
                let refs_dir = path.join("refs");
                if refs_dir.is_dir() {
                    let _ = watcher.watch(&refs_dir, RecursiveMode::Recursive);
                }
            } else if !is_ignored_top_level_dir(name) {
                let _ = watcher.watch(&path, RecursiveMode::Recursive);
            }
        }
    }

    let watched_repo = repo_path.clone();
    let worker_pending_meta = Arc::clone(&pending_meta);
    let worker_stopped = Arc::clone(&stopped);
    thread::spawn(move || {
        run_debounce_worker(
            rx,
            watched_repo,
            worker_pending_meta,
            worker_stopped,
            WATCHER_DEBOUNCE,
            WATCHER_MAX_WAIT,
            emit,
        );
    });

    let new_handle = ActiveWatcher {
        repo_path,
        _watcher: Some(watcher),
        tx: Some(tx),
        stopped,
    };

    let to_drop = {
        let mut guard = inner.lock().map_err(|e| e.to_string())?;
        if let Some(existing) = guard.as_ref() {
            if existing.repo_path == new_handle.repo_path {
                Some(new_handle)
            } else {
                guard.replace(new_handle)
            }
        } else {
            guard.replace(new_handle)
        }
    };
    drop(to_drop);

    Ok(())
}

pub(super) fn unwatch_repo_impl(inner: Arc<Mutex<Option<ActiveWatcher>>>) -> Result<(), String> {
    let old = {
        let mut guard = inner.lock().map_err(|e| e.to_string())?;
        guard.take()
    };
    drop(old);
    Ok(())
}
