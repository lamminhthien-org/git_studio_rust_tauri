use notify::{Event, EventKind};
use std::ffi::OsStr;
use std::path::{Component, Path};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;

use super::WatcherMsg;

pub(super) fn git_relative_path<'a>(path: &'a Path, repo_root: &Path) -> Option<&'a Path> {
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

pub(super) fn should_ignore_path(path: &Path, repo_root: &Path) -> bool {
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

pub(super) fn is_git_meta_path(path: &Path, repo_root: &Path) -> bool {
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

pub(super) fn is_relevant_event(event: &Event) -> bool {
    matches!(
        event.kind,
        EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_)
    )
}

pub(super) fn is_ignored_top_level_dir(name: &str) -> bool {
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

pub(super) fn process_notify_event(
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
