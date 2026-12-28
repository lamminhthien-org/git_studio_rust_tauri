use super::debounce::run_debounce_worker;
use super::worker::{unwatch_repo_impl, watch_repo_impl};
use super::{RepoWatcherState, WatcherMsg};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

#[test]
fn run_debounce_worker_covers_stop_debounce_max_wait_and_drain() {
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
        tx.send(WatcherMsg::Event(true)).unwrap();
        thread::sleep(Duration::from_millis(10));
        tx.send(WatcherMsg::Event(false)).unwrap();
        tx.send(WatcherMsg::Stop).unwrap();
        handle.join().unwrap();
        assert!(!emitted.lock().unwrap().is_empty());
    }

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

    let err = watch_repo_impl(
        Arc::clone(&state.inner),
        base.join("missing").to_string_lossy().into_owned(),
        |_| {},
    )
    .unwrap_err();
    assert!(err.contains("does not exist"));

    let p1 = dir1.to_string_lossy().into_owned();
    watch_repo_impl(Arc::clone(&state.inner), p1.clone(), |_| {}).unwrap();
    std::fs::write(dir1.join("hello.txt"), "world").unwrap();
    thread::sleep(Duration::from_millis(80));

    watch_repo_impl(Arc::clone(&state.inner), p1, |_| {}).unwrap();

    let p2 = dir2.to_string_lossy().into_owned();
    watch_repo_impl(Arc::clone(&state.inner), p2, |_| {}).unwrap();

    unwatch_repo_impl(Arc::clone(&state.inner)).unwrap();
    assert!(state.inner.lock().unwrap().is_none());

    let _ = std::fs::remove_dir_all(&base);
}
