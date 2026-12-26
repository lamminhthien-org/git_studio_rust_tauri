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

fn process_notify_event(
    res: Result<Event, notify::Error>,
    cb_root: &Path,
    cb_canonical_root: &Path,
    cb_pending_meta: &AtomicBool,
    cb_tx: &mpsc::SyncSender<WatcherMsg>,
) {
    if let Ok(event) = res {
        if !is_relevant_event(&event) {
            return;
        }
        let mut any_relevant = false;
        let mut git_meta = false;
        for p in &event.paths {
            let base = if p.starts_with(cb_canonical_root) {
                cb_canonical_root
            } else {
                cb_root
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
}

fn run_debounce_worker<F>(
    rx: mpsc::Receiver<WatcherMsg>,
    watched_repo: String,
    worker_pending_meta: Arc<AtomicBool>,
    worker_stopped: Arc<AtomicBool>,
    debounce: Duration,
    max_wait: Duration,
    mut emit: F,
) where
    F: FnMut(RepoFsChangedPayload),
{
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
                    git_meta_changed |= meta | worker_pending_meta.swap(false, Ordering::AcqRel);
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
            let debounce_rem = debounce.saturating_sub(last_event.elapsed());
            let max_wait_rem = max_wait.saturating_sub(first_event.elapsed());
            let remaining = debounce_rem.min(max_wait_rem);

            if remaining.is_zero() {
                git_meta_changed |= worker_pending_meta.swap(false, Ordering::AcqRel);
                emit(RepoFsChangedPayload {
                    repo_path: watched_repo.clone(),
                    git_meta_changed,
                });
                pending = false;
                git_meta_changed = false;
                continue;
            }

            match rx.recv_timeout(remaining) {
                Ok(WatcherMsg::Event(meta)) => {
                    last_event = Instant::now();
                    git_meta_changed |= meta | worker_pending_meta.swap(false, Ordering::AcqRel);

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

                    if first_event.elapsed() >= max_wait {
                        git_meta_changed |= worker_pending_meta.swap(false, Ordering::AcqRel);
                        emit(RepoFsChangedPayload {
                            repo_path: watched_repo.clone(),
                            git_meta_changed,
                        });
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
                        || last_event.elapsed() >= debounce
                        || first_event.elapsed() >= max_wait
                    {
                        git_meta_changed |= worker_pending_meta.swap(false, Ordering::AcqRel);
                        emit(RepoFsChangedPayload {
                            repo_path: watched_repo.clone(),
                            git_meta_changed,
                        });
                        pending = false;
                        git_meta_changed = false;
                    }
                }
            }
        }
    }
}

fn is_ignored_top_level_dir(name: &str) -> bool {
    matches!(
        name,
        "node_modules"
            | "target"
            | "dist"
            | "build"
            | ".next"
            | ".nuxt"
            | "out"
            | "vendor"
            | ".venv"
            | "venv"
            | "__pycache__"
            | ".cache"
            | "coverage"
            | "e2e-results"
            | "e2e-report"
            | "e2e-videos"
            | ".idea"
            | ".vscode"
    )
}

fn watch_repo_impl<F>(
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

fn unwatch_repo_impl(inner: Arc<Mutex<Option<ActiveWatcher>>>) -> Result<(), String> {
    let old = {
        let mut guard = inner.lock().map_err(|e| e.to_string())?;
        guard.take()
    };
    drop(old);
    Ok(())
}

#[tauri::command]
pub async fn watch_repo(
    app: AppHandle,
    state: State<'_, RepoWatcherState>,
    repo_path: String,
) -> Result<(), String> {
    let inner = Arc::clone(&state.inner);
    tokio::task::spawn_blocking(move || {
        watch_repo_impl(inner, repo_path, move |payload| {
            let _ = app.emit("repo-fs-changed", payload);
        })
    })
    .await
    .map_err(|e| format!("Watcher task failed: {e}"))?
}

#[tauri::command]
pub async fn unwatch_repo(state: State<'_, RepoWatcherState>) -> Result<(), String> {
    let inner = Arc::clone(&state.inner);
    tokio::task::spawn_blocking(move || unwatch_repo_impl(inner))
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
            "/Users/dev/my-repo/.git",
            "/Users/dev/my-repo/.git/HEAD/extra",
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

        // Nested .git component, bare .git, and non-UTF8 component
        assert_eq!(
            git_relative_path(Path::new("/Users/dev/my-repo/sub/.git/HEAD"), repo_root),
            Some(Path::new("HEAD"))
        );
        assert!(!should_ignore_path(Path::new("/Users/dev/my-repo/.git"), repo_root));
        #[cfg(unix)]
        {
            use std::os::unix::ffi::OsStrExt;
            let bad = PathBuf::from("/Users/dev/my-repo/.git").join(OsStr::from_bytes(b"\xff"));
            assert!(!is_git_meta_path(&bad, repo_root));
        }
    }

    #[test]
    fn is_relevant_event_filters_kinds() {
        use notify::event::{AccessKind, CreateKind, ModifyKind, RemoveKind};
        assert!(is_relevant_event(&Event::new(EventKind::Create(
            CreateKind::File
        ))));
        assert!(is_relevant_event(&Event::new(EventKind::Modify(
            ModifyKind::Any
        ))));
        assert!(is_relevant_event(&Event::new(EventKind::Remove(
            RemoveKind::File
        ))));
        assert!(!is_relevant_event(&Event::new(EventKind::Access(
            AccessKind::Any
        ))));
    }

    #[test]
    fn process_notify_event_handles_errors_ignores_and_meta() {
        use notify::event::{AccessKind, ModifyKind};
        let (tx, rx) = mpsc::sync_channel(8);
        let pending_meta = AtomicBool::new(false);
        let root = Path::new("/repo");
        let canonical = Path::new("/private/repo");

        // Error result is ignored
        process_notify_event(
            Err(notify::Error::generic("err")),
            root,
            canonical,
            &pending_meta,
            &tx,
        );
        assert!(rx.try_recv().is_err());

        // Irrelevant event kind is ignored
        let access_ev = Event::new(EventKind::Access(AccessKind::Any))
            .add_path(PathBuf::from("/repo/src/a.rs"));
        process_notify_event(Ok(access_ev), root, canonical, &pending_meta, &tx);
        assert!(rx.try_recv().is_err());

        // Ignored path does not send
        let ignored_ev = Event::new(EventKind::Modify(ModifyKind::Any))
            .add_path(PathBuf::from("/repo/node_modules/a.js"));
        process_notify_event(Ok(ignored_ev), root, canonical, &pending_meta, &tx);
        assert!(rx.try_recv().is_err());

        // Relevant non-meta path under canonical root
        let src_ev = Event::new(EventKind::Modify(ModifyKind::Any))
            .add_path(PathBuf::from("/private/repo/src/lib.rs"));
        process_notify_event(Ok(src_ev), root, canonical, &pending_meta, &tx);
        assert!(matches!(rx.try_recv(), Ok(WatcherMsg::Event(false))));
        assert!(!pending_meta.load(Ordering::Acquire));

        // Relevant git meta path under non-canonical root
        let meta_ev = Event::new(EventKind::Modify(ModifyKind::Any))
            .add_path(PathBuf::from("/repo/.git/HEAD"));
        process_notify_event(Ok(meta_ev), root, canonical, &pending_meta, &tx);
        assert!(matches!(rx.try_recv(), Ok(WatcherMsg::Event(true))));
        assert!(pending_meta.load(Ordering::Acquire));
    }

    #[test]
    fn run_debounce_worker_covers_stop_debounce_max_wait_and_drain() {
        // 1. Already stopped at start
        {
            let (_tx, rx) = mpsc::sync_channel(4);
            let stopped = Arc::new(AtomicBool::new(true));
            let emitted = Arc::new(Mutex::new(Vec::new()));
            let em = Arc::clone(&emitted);
            run_debounce_worker(
                rx,
                "/r".into(),
                Arc::new(AtomicBool::new(false)),
                stopped,
                Duration::from_millis(10),
                Duration::from_millis(50),
                move |p| em.lock().unwrap().push(p),
            );
            assert!(emitted.lock().unwrap().is_empty());
        }

        // 2. Stop immediately while idle
        {
            let (tx, rx) = mpsc::sync_channel(4);
            tx.send(WatcherMsg::Stop).unwrap();
            run_debounce_worker(
                rx,
                "/r".into(),
                Arc::new(AtomicBool::new(false)),
                Arc::new(AtomicBool::new(false)),
                Duration::from_millis(10),
                Duration::from_millis(50),
                |_| {},
            );
        }

        // 3. Idle drain loop: Event + Event + Stop
        {
            let (tx, rx) = mpsc::sync_channel(8);
            tx.send(WatcherMsg::Event(false)).unwrap();
            tx.send(WatcherMsg::Event(true)).unwrap();
            tx.send(WatcherMsg::Stop).unwrap();
            run_debounce_worker(
                rx,
                "/r".into(),
                Arc::new(AtomicBool::new(false)),
                Arc::new(AtomicBool::new(false)),
                Duration::from_millis(10),
                Duration::from_millis(50),
                |_| {},
            );
        }

        // 4. Zero debounce hits remaining.is_zero() branch
        {
            let (tx, rx) = mpsc::sync_channel(4);
            let emitted = Arc::new(Mutex::new(Vec::new()));
            let em = Arc::clone(&emitted);
            tx.send(WatcherMsg::Event(true)).unwrap();
            drop(tx);
            run_debounce_worker(
                rx,
                "/r".into(),
                Arc::new(AtomicBool::new(false)),
                Arc::new(AtomicBool::new(false)),
                Duration::ZERO,
                Duration::ZERO,
                move |p| em.lock().unwrap().push(p),
            );
            let items = emitted.lock().unwrap();
            assert_eq!(items.len(), 1);
            assert!(items[0].git_meta_changed);
        }

        // 5. Pending recv_timeout: Timeout emits, then Stop exits
        {
            let (tx, rx) = mpsc::sync_channel(8);
            let emitted = Arc::new(Mutex::new(Vec::new()));
            let em = Arc::clone(&emitted);
            let handle = thread::spawn(move || {
                run_debounce_worker(
                    rx,
                    "/r".into(),
                    Arc::new(AtomicBool::new(false)),
                    Arc::new(AtomicBool::new(false)),
                    Duration::from_millis(15),
                    Duration::from_millis(100),
                    move |p| em.lock().unwrap().push(p),
                );
            });
            tx.send(WatcherMsg::Event(false)).unwrap();
            let deadline = Instant::now() + Duration::from_secs(1);
            while emitted.lock().unwrap().is_empty() && Instant::now() < deadline {
                thread::sleep(Duration::from_millis(10));
            }
            tx.send(WatcherMsg::Stop).unwrap();
            handle.join().unwrap();
            assert_eq!(emitted.lock().unwrap().len(), 1);
        }

        // 6. Pending recv_timeout: continuous events hit max_wait emit, then Stop in pending
        {
            let (tx, rx) = mpsc::sync_channel(16);
            let emitted = Arc::new(Mutex::new(Vec::new()));
            let em = Arc::clone(&emitted);
            let handle = thread::spawn(move || {
                run_debounce_worker(
                    rx,
                    "/r".into(),
                    Arc::new(AtomicBool::new(false)),
                    Arc::new(AtomicBool::new(false)),
                    Duration::from_millis(40),
                    Duration::from_millis(25),
                    move |p| em.lock().unwrap().push(p),
                );
            });
            tx.send(WatcherMsg::Event(false)).unwrap();
            thread::sleep(Duration::from_millis(30));
            // This event arrives after max_wait elapsed, triggering the max_wait emit branch
            tx.send(WatcherMsg::Event(true)).unwrap();
            // Send another event + Stop right after to cover pending recv_timeout Stop
            thread::sleep(Duration::from_millis(10));
            tx.send(WatcherMsg::Event(false)).unwrap();
            tx.send(WatcherMsg::Stop).unwrap();
            handle.join().unwrap();
            assert!(!emitted.lock().unwrap().is_empty());
        }

        // 7. Pending recv_timeout: worker_stopped set before timeout fires
        {
            let (tx, rx) = mpsc::sync_channel(4);
            let stopped = Arc::new(AtomicBool::new(false));
            let st = Arc::clone(&stopped);
            let handle = thread::spawn(move || {
                run_debounce_worker(
                    rx,
                    "/r".into(),
                    Arc::new(AtomicBool::new(false)),
                    st,
                    Duration::from_millis(25),
                    Duration::from_millis(100),
                    |_| {},
                );
            });
            tx.send(WatcherMsg::Event(false)).unwrap();
            thread::sleep(Duration::from_millis(5));
            stopped.store(true, Ordering::Release);
            handle.join().unwrap();
        }
    }

    #[test]
    fn watch_and_unwatch_repo_impl_lifecycle() {
        let base = std::env::temp_dir().join(format!("git-studio-watch-{}", std::process::id()));
        let dir1 = base.join("repo1");
        let dir2 = base.join("repo2");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&dir1).unwrap();
        std::fs::create_dir_all(&dir2).unwrap();

        let state = RepoWatcherState::default();

        // Nonexistent path returns error
        let err = watch_repo_impl(
            Arc::clone(&state.inner),
            base.join("missing").to_string_lossy().into_owned(),
            |_| {},
        )
        .unwrap_err();
        assert!(err.contains("does not exist"));

        // Watch dir1 and trigger a real fs event so the notify callback executes
        let p1 = dir1.to_string_lossy().into_owned();
        watch_repo_impl(Arc::clone(&state.inner), p1.clone(), |_| {}).unwrap();
        std::fs::write(dir1.join("hello.txt"), "world").unwrap();
        thread::sleep(Duration::from_millis(80));

        // Watching same path again is a no-op
        watch_repo_impl(Arc::clone(&state.inner), p1, |_| {}).unwrap();

        // Watching dir2 replaces dir1 (drops previous ActiveWatcher)
        let p2 = dir2.to_string_lossy().into_owned();
        watch_repo_impl(Arc::clone(&state.inner), p2, |_| {}).unwrap();

        // Unwatch drops active watcher
        unwatch_repo_impl(Arc::clone(&state.inner)).unwrap();
        assert!(state.inner.lock().unwrap().is_none());

        let _ = std::fs::remove_dir_all(&base);
    }
}
