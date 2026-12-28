mod debounce;
mod filter;
mod worker;

#[cfg(test)]
mod tests_filter;
#[cfg(test)]
mod tests_worker;

use notify::RecommendedWatcher;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};

pub(super) const WATCHER_CHANNEL_CAPACITY: usize = 64;
pub(super) const WATCHER_DEBOUNCE: Duration = Duration::from_millis(350);
pub(super) const WATCHER_MAX_WAIT: Duration = Duration::from_millis(2000);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoFsChangedPayload {
    pub repo_path: String,
    pub git_meta_changed: bool,
}

pub(super) enum WatcherMsg {
    Event(bool),
    Stop,
}

pub(super) struct ActiveWatcher {
    pub(super) repo_path: String,
    pub(super) _watcher: Option<RecommendedWatcher>,
    pub(super) tx: Option<mpsc::SyncSender<WatcherMsg>>,
    pub(super) stopped: Arc<AtomicBool>,
}

impl Drop for ActiveWatcher {
    fn drop(&mut self) {
        self.stopped.store(true, Ordering::Release);
        if let Some(tx) = self.tx.take() {
            let _ = tx.try_send(WatcherMsg::Stop);
        }
        // Drop the notify watcher so its callback (and cloned SyncSender) is released,
        // ensuring the debounce worker exits even if the channel was saturated.
        self._watcher.take();
    }
}

#[derive(Default)]
pub struct RepoWatcherState {
    pub(super) inner: Arc<Mutex<Option<ActiveWatcher>>>,
}

#[tauri::command]
pub async fn watch_repo(
    app: AppHandle,
    state: State<'_, RepoWatcherState>,
    repo_path: String,
) -> Result<(), String> {
    let inner = Arc::clone(&state.inner);
    tokio::task::spawn_blocking(move || {
        worker::watch_repo_impl(inner, repo_path, move |payload| {
            let _ = app.emit("repo-fs-changed", payload);
        })
    })
    .await
    .map_err(|e| format!("Watcher task failed: {e}"))?
}

#[tauri::command]
pub async fn unwatch_repo(state: State<'_, RepoWatcherState>) -> Result<(), String> {
    let inner = Arc::clone(&state.inner);
    tokio::task::spawn_blocking(move || worker::unwatch_repo_impl(inner))
        .await
        .map_err(|e| format!("Unwatch task failed: {e}"))?
}
