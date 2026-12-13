use notify::{Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::ffi::OsStr;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};

const WATCHER_CHANNEL_CAPACITY: usize = 64;
const WATCHER_DEBOUNCE: Duration = Duration::from_millis(350);
const WATCHER_MAX_WAIT: Duration = Duration::from_millis(2000);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoFsChangedPayload {
    pub repo_path: String,
    pub git_meta_changed: bool,
}

enum WatcherMsg {
    Event(bool),
    Stop,
}

struct ActiveWatcher {
    repo_path: String,
    _watcher: Option<RecommendedWatcher>,
    tx: Option<mpsc::SyncSender<WatcherMsg>>,
    stopped: Arc<AtomicBool>,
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
    inner: Arc<Mutex<Option<ActiveWatcher>>>,
}

fn git_relative_path<'a>(path: &'a Path, repo_root: &Path) -> Option<&'a Path> {
    let rel = path.strip_prefix(repo_root).unwrap_or(path);
    if let Ok(git_rel) = rel.strip_prefix(".git") {
        return Some(git_rel);
    }
    let mut comps = rel.components();
    while let Some(comp) = comps.next() {
        if comp == Component::Normal(OsStr::new(".git")) {
            return Some(comps.as_path());
        }
    }
    None
}

fn should_ignore_path(path: &Path, repo_root: &Path) -> bool {
    let rel = path.strip_prefix(repo_root).unwrap_or(path);

    if rel.file_name().and_then(|n| n.to_str()) == Some(".DS_Store") {
        return true;
    }

    // Inside .git/, ignore noisy object/log/hook/info/worktree/temp/lock churn;
    // keep HEAD, index, packed-refs, config, refs, rebase state, and merge/cherry-pick/revert state.
    if let Some(git_rel) = git_relative_path(path, repo_root) {
        if git_rel
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.ends_with(".lock"))
        {
            return true;
        }
        if let Some(Component::Normal(first)) = git_rel.components().next() {
            if matches!(
                first.to_str(),
                Some(
                    "objects"
                        | "logs"
                        | "hooks"
                        | "info"
                        | "worktrees"
                        | "FETCH_HEAD"
                        | "ORIG_HEAD"
                        | "COMMIT_EDITMSG"
                        | "MERGE_MSG"
                        | "SQUASH_MSG"
                )
            ) {
                return true;
            }
        }
        return false;
    }

    for component in rel.components() {
        if let Component::Normal(os_name) = component {
            if let Some(name) = os_name.to_str() {
                if matches!(
                    name,
                    "node_modules"
                        | "target"
                        | "dist"
                        | "build"
                        | ".next"
                        | ".nuxt"
                        | ".svelte-kit"
                        | ".cache"
                        | ".turbo"
                        | ".parcel-cache"
                        | ".venv"
                        | "venv"
                        | "vendor"
                        | "out"
                        | "coverage"
                        | "Pods"
                        | "DerivedData"
                        | ".gradle"
                        | ".idea"
                        | "__pycache__"
                ) {
                    return true;
                }
            }
        }
    }

    false
}

fn is_git_meta_path(path: &Path, repo_root: &Path) -> bool {
    let Some(git_rel) = git_relative_path(path, repo_root) else {
        return false;
    };
    let mut comps = git_rel.components();
    let Some(Component::Normal(first)) = comps.next() else {
        return false;
    };
    let Some(first_str) = first.to_str() else {
        return false;
    };
    let has_more = comps.next().is_some();

    match first_str {
        "refs" | "rebase-merge" | "rebase-apply" => true,
        "HEAD"
        | "index"
        | "packed-refs"
        | "config"
        | "MERGE_HEAD"
        | "REBASE_HEAD"
        | "CHERRY_PICK_HEAD"
        | "REVERT_HEAD" => !has_more,
        _ => false,
    }
}

fn is_relevant_event(event: &Event) -> bool {
    matches!(
        event.kind,
        EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_)
    )
}

#[tauri::command]
pub async fn watch_repo(
    app: AppHandle,
    state: State<'_, RepoWatcherState>,
    repo_path: String,
) -> Result<(), String> {
    let inner = Arc::clone(&state.inner);
    tokio::task::spawn_blocking(move || {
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
                if let Ok(event) = res {
                    if !is_relevant_event(&event) {
                        return;
                    }
                    let mut any_relevant = false;
                    let mut git_meta = false;
                    for p in &event.paths {
                        let base = if p.starts_with(&cb_canonical_root) {
                            cb_canonical_root.as_path()
                        } else {
                            cb_root.as_path()
                        };
                        if !should_ignore_path(p, base) {
                            any_relevant = true;
                            if is_git_meta_path(p, base) {
                                git_meta = true;
                            }
                        }
                    }
                    if any_relevant {
                        // Record meta flag atomically before try_send so channel saturation
                        // never drops a git_meta_changed = true notification.
                        if git_meta {
                            cb_pending_meta.store(true, Ordering::Release);
                        }
                        let _ = cb_tx.try_send(WatcherMsg::Event(git_meta));
                    }
                }
            },
            Config::default(),
        )
        .map_err(|e| format!("Failed to create file watcher: {}", e))?;

        watcher
            .watch(&root, RecursiveMode::Recursive)
            .map_err(|e| format!("Failed to watch repository: {}", e))?;

        let watched_repo = repo_path.clone();
        let worker_pending_meta = Arc::clone(&pending_meta);
        let worker_stopped = Arc::clone(&stopped);
        thread::spawn(move || {
            let mut pending = false;
            let mut git_meta_changed = false;
            let mut first_event = Instant::now();
            let mut last_event = Instant::now();

            loop {
                if worker_stopped.load(Ordering::Acquire) {
                    break;
                }

                if !pending {
                    match rx.recv() {
                        Ok(WatcherMsg::Event(meta)) => {
                            let now = Instant::now();
                            pending = true;
                            first_event = now;
                            last_event = now;
                            git_meta_changed |=
                                meta | worker_pending_meta.swap(false, Ordering::AcqRel);
                        }
                        Ok(WatcherMsg::Stop) | Err(_) => break,
                    }

                    let mut should_stop = false;
                    while let Ok(msg) = rx.try_recv() {
                        match msg {
                            WatcherMsg::Event(meta) => {
                                last_event = Instant::now();
                                git_meta_changed |=
                                    meta | worker_pending_meta.swap(false, Ordering::AcqRel);
                            }
                            WatcherMsg::Stop => {
                                should_stop = true;
                                break;
                            }
                        }
                    }
                    if should_stop || worker_stopped.load(Ordering::Acquire) {
                        break;
                    }
                } else {
                    let debounce_rem = WATCHER_DEBOUNCE.saturating_sub(last_event.elapsed());
                    let max_wait_rem = WATCHER_MAX_WAIT.saturating_sub(first_event.elapsed());
                    let remaining = debounce_rem.min(max_wait_rem);

                    if remaining.is_zero() {
                        git_meta_changed |= worker_pending_meta.swap(false, Ordering::AcqRel);
                        let _ = app.emit(
                            "repo-fs-changed",
                            RepoFsChangedPayload {
                                repo_path: watched_repo.clone(),
                                git_meta_changed,
                            },
                        );
                        pending = false;
                        git_meta_changed = false;
                        continue;
                    }

                    match rx.recv_timeout(remaining) {
                        Ok(WatcherMsg::Event(meta)) => {
                            last_event = Instant::now();
                            git_meta_changed |=
                                meta | worker_pending_meta.swap(false, Ordering::AcqRel);

                            let mut should_stop = false;
                            while let Ok(msg) = rx.try_recv() {
                                match msg {
                                    WatcherMsg::Event(m) => {
                                        last_event = Instant::now();
                                        git_meta_changed |=
                                            m | worker_pending_meta.swap(false, Ordering::AcqRel);
                                    }
                                    WatcherMsg::Stop => {
                                        should_stop = true;
                                        break;
                                    }
                                }
                            }
                            if should_stop || worker_stopped.load(Ordering::Acquire) {
                                break;
                            }

                            if first_event.elapsed() >= WATCHER_MAX_WAIT {
                                git_meta_changed |=
                                    worker_pending_meta.swap(false, Ordering::AcqRel);
                                let _ = app.emit(
                                    "repo-fs-changed",
                                    RepoFsChangedPayload {
                                        repo_path: watched_repo.clone(),
                                        git_meta_changed,
                                    },
                                );
                                pending = false;
                                git_meta_changed = false;
                            }
                        }
                        Ok(WatcherMsg::Stop) | Err(RecvTimeoutError::Disconnected) => break,
                        Err(RecvTimeoutError::Timeout) => {
                            if worker_stopped.load(Ordering::Acquire) {
                                break;
                            }

                            let mut should_stop = false;
                            let mut got_new = false;
                            while let Ok(msg) = rx.try_recv() {
                                match msg {
                                    WatcherMsg::Event(m) => {
                                        got_new = true;
                                        last_event = Instant::now();
                                        git_meta_changed |=
                                            m | worker_pending_meta.swap(false, Ordering::AcqRel);
                                    }
                                    WatcherMsg::Stop => {
                                        should_stop = true;
                                        break;
                                    }
                                }
                            }
                            if should_stop || worker_stopped.load(Ordering::Acquire) {
                                break;
                            }

                            if !got_new
                                || last_event.elapsed() >= WATCHER_DEBOUNCE
                                || first_event.elapsed() >= WATCHER_MAX_WAIT
                            {
                                git_meta_changed |=
                                    worker_pending_meta.swap(false, Ordering::AcqRel);
                                let _ = app.emit(
                                    "repo-fs-changed",
                                    RepoFsChangedPayload {
                                        repo_path: watched_repo.clone(),
                                        git_meta_changed,
                                    },
                                );
                                pending = false;
                                git_meta_changed = false;
                            }
                        }
                    }
                }
            }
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
    })
    .await
    .map_err(|e| format!("Watcher task failed: {e}"))?
}

#[tauri::command]
pub async fn unwatch_repo(state: State<'_, RepoWatcherState>) -> Result<(), String> {
    let inner = Arc::clone(&state.inner);
    tokio::task::spawn_blocking(move || {
        let old = {
            let mut guard = inner.lock().map_err(|e| e.to_string())?;
            guard.take()
        };
        drop(old);
        Ok(())
    })
    .await
    .map_err(|e| format!("Unwatch task failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn should_ignore_path_allows_ancestor_build_or_dist_dirs() {
        let repo_root = Path::new("/Users/dev/build/dist/my-repo");
        assert!(!should_ignore_path(
            Path::new("/Users/dev/build/dist/my-repo/src/main.rs"),
            repo_root
        ));
        assert!(!should_ignore_path(
            Path::new("/Users/dev/build/dist/my-repo/.git/HEAD"),
            repo_root
        ));
        assert!(!should_ignore_path(
            Path::new("/Users/dev/build/dist/my-repo/.git/refs/heads/build"),
            repo_root
        ));
    }

    #[test]
    fn should_ignore_path_ignores_noisy_dirs_and_git_internals() {
        let repo_root = Path::new("/Users/dev/my-repo");

        for ignored in [
            "/Users/dev/my-repo/.DS_Store",
            "/Users/dev/my-repo/src/.DS_Store",
            "/Users/dev/my-repo/node_modules/pkg/index.js",
            "/Users/dev/my-repo/.venv/lib/python3.11/site.py",
            "/Users/dev/my-repo/venv/bin/python",
            "/Users/dev/my-repo/vendor/github.com/pkg/a.go",
            "/Users/dev/my-repo/target/debug/app",
            "/Users/dev/my-repo/dist/bundle.js",
            "/Users/dev/my-repo/build/output.o",
            "/Users/dev/my-repo/.next/cache/data",
            "/Users/dev/my-repo/.nuxt/app.mjs",
            "/Users/dev/my-repo/.svelte-kit/output/client",
            "/Users/dev/my-repo/.cache/foo",
            "/Users/dev/my-repo/.turbo/cache",
            "/Users/dev/my-repo/.parcel-cache/abc",
            "/Users/dev/my-repo/out/index.html",
            "/Users/dev/my-repo/coverage/lcov.info",
            "/Users/dev/my-repo/Pods/Manifest.lock",
            "/Users/dev/my-repo/DerivedData/Build/app",
            "/Users/dev/my-repo/.gradle/caches/a",
            "/Users/dev/my-repo/.idea/workspace.xml",
            "/Users/dev/my-repo/__pycache__/mod.pyc",
            "/Users/dev/my-repo/.git/objects/ab/cdef",
            "/Users/dev/my-repo/.git/logs/HEAD",
            "/Users/dev/my-repo/.git/hooks/pre-commit",
            "/Users/dev/my-repo/.git/info/exclude",
            "/Users/dev/my-repo/.git/worktrees/wt1/HEAD",
            "/Users/dev/my-repo/.git/FETCH_HEAD",
            "/Users/dev/my-repo/.git/ORIG_HEAD",
            "/Users/dev/my-repo/.git/COMMIT_EDITMSG",
            "/Users/dev/my-repo/.git/MERGE_MSG",
            "/Users/dev/my-repo/.git/SQUASH_MSG",
            "/Users/dev/my-repo/.git/index.lock",
            "/Users/dev/my-repo/.git/refs/heads/main.lock",
        ] {
            assert!(
                should_ignore_path(Path::new(ignored), repo_root),
                "expected path to be ignored: {ignored}"
            );
        }
    }

    #[test]
    fn is_git_meta_path_matches_only_expected_git_state_files() {
        let repo_root = Path::new("/Users/dev/my-repo");

        for meta in [
            "/Users/dev/my-repo/.git/HEAD",
            "/Users/dev/my-repo/.git/index",
            "/Users/dev/my-repo/.git/packed-refs",
            "/Users/dev/my-repo/.git/config",
            "/Users/dev/my-repo/.git/refs/heads/main",
            "/Users/dev/my-repo/.git/refs/remotes/origin/main",
            "/Users/dev/my-repo/.git/rebase-merge/git-rebase-todo",
            "/Users/dev/my-repo/.git/rebase-apply/next",
            "/Users/dev/my-repo/.git/MERGE_HEAD",
            "/Users/dev/my-repo/.git/REBASE_HEAD",
            "/Users/dev/my-repo/.git/CHERRY_PICK_HEAD",
            "/Users/dev/my-repo/.git/REVERT_HEAD",
        ] {
            assert!(
                is_git_meta_path(Path::new(meta), repo_root),
                "expected path to be git meta: {meta}"
            );
        }

        for non_meta in [
            "/Users/dev/my-repo/src/lib.rs",
            "/Users/dev/my-repo/.git/FETCH_HEAD",
            "/Users/dev/my-repo/.git/ORIG_HEAD",
            "/Users/dev/my-repo/.git/COMMIT_EDITMSG",
            "/Users/dev/my-repo/.git/index.lock",
            "/Users/dev/my-repo/.git/objects/pack/foo.idx",
        ] {
            assert!(
                !is_git_meta_path(Path::new(non_meta), repo_root),
                "expected path NOT to be git meta: {non_meta}"
            );
        }
    }
}
