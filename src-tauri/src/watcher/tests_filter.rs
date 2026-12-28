use super::filter::{
    git_relative_path, is_git_meta_path, is_relevant_event, process_notify_event,
    should_ignore_path,
};
use super::WatcherMsg;
use notify::{Event, EventKind};
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;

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
    assert!(is_relevant_event(&Event::new(EventKind::Create(CreateKind::File))));
    assert!(is_relevant_event(&Event::new(EventKind::Modify(ModifyKind::Any))));
    assert!(is_relevant_event(&Event::new(EventKind::Remove(RemoveKind::File))));
    assert!(!is_relevant_event(&Event::new(EventKind::Access(AccessKind::Any))));
}

#[test]
fn process_notify_event_handles_errors_ignores_and_meta() {
    use notify::event::{AccessKind, ModifyKind};
    let (tx, rx) = mpsc::sync_channel(8);
    let pending_meta = AtomicBool::new(false);
    let root = Path::new("/repo");
    let canonical = Path::new("/private/repo");

    process_notify_event(
        Err(notify::Error::generic("err")),
        root,
        canonical,
        &pending_meta,
        &tx,
    );
    assert!(rx.try_recv().is_err());

    let access_ev = Event::new(EventKind::Access(AccessKind::Any))
        .add_path(PathBuf::from("/repo/src/a.rs"));
    process_notify_event(Ok(access_ev), root, canonical, &pending_meta, &tx);
    assert!(rx.try_recv().is_err());

    let ignored_ev = Event::new(EventKind::Modify(ModifyKind::Any))
        .add_path(PathBuf::from("/repo/node_modules/a.js"));
    process_notify_event(Ok(ignored_ev), root, canonical, &pending_meta, &tx);
    assert!(rx.try_recv().is_err());

    let src_ev = Event::new(EventKind::Modify(ModifyKind::Any))
        .add_path(PathBuf::from("/private/repo/src/lib.rs"));
    process_notify_event(Ok(src_ev), root, canonical, &pending_meta, &tx);
    assert!(matches!(rx.try_recv(), Ok(WatcherMsg::Event(false))));
    assert!(!pending_meta.load(Ordering::Acquire));

    let meta_ev = Event::new(EventKind::Modify(ModifyKind::Any))
        .add_path(PathBuf::from("/repo/.git/HEAD"));
    process_notify_event(Ok(meta_ev), root, canonical, &pending_meta, &tx);
    assert!(matches!(rx.try_recv(), Ok(WatcherMsg::Event(true))));
    assert!(pending_meta.load(Ordering::Acquire));
}
