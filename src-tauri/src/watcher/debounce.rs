use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::Arc;
use std::time::{Duration, Instant};

use super::{RepoFsChangedPayload, WatcherMsg};

pub(super) fn run_debounce_worker<F>(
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
