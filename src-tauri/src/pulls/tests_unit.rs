use super::checks::{check_state_from_run, duration_secs};
use super::client::{
    gh_send, parse_remote, resolve_target, summarize_pr, truncate_utf8, user_of, MAX_PATCH_BYTES,
};
use super::tests_support::{
    create_temp_git_repo, make_account, mock_store, setup_mock_repo_and_store, spawn_mock_server,
    test_guard,
};
use super::{detail, file_lines, files};
use crate::github::shared_http_client;
use crate::store::AppStateData;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use tokio::net::TcpListener;

#[test]
fn parses_remote_urls() {
    let exp = Some(("github.com".to_string(), "o".to_string(), "r".to_string()));
    assert_eq!(parse_remote("https://github.com/o/r.git"), exp);
    assert_eq!(parse_remote("git@github.com:o/r.git"), exp);
    assert_eq!(parse_remote("ssh://git@github.com/o/r"), exp);
    assert_eq!(parse_remote("https://user:tok@github.com/o/r"), exp);
    assert_eq!(parse_remote("https://github.com:443/o/r.git"), exp);
    assert_eq!(parse_remote("/local/path"), None);
    assert_eq!(parse_remote("https://github.com/o/r/extra"), None);
    assert_eq!(parse_remote("https://github.com//r"), None);
    assert_eq!(parse_remote("https://github.com/o/"), None);
}

#[test]
fn helper_functions_cover_all_branches() {
    assert_eq!(
        user_of(&json!({"user": {"login": "a", "avatar_url": "u"}})),
        ("a".into(), "u".into())
    );
    assert_eq!(
        user_of(&json!({"author": {"login": "b"}})),
        ("b".into(), "".into())
    );
    assert_eq!(user_of(&json!({})), ("ghost".into(), "".into()));

    let pr = summarize_pr(&json!({
        "number": 1,
        "title": "T",
        "state": "closed",
        "merged": true,
        "labels": [{"name": "bug", "color": "f00"}]
    }));
    assert_eq!(pr["merged"], true);
    assert_eq!(pr["labels"][0]["name"], "bug");

    assert_eq!(check_state_from_run(&json!({"status": "in_progress"})), "pending");
    assert_eq!(
        check_state_from_run(&json!({"status": "completed", "conclusion": "success"})),
        "success"
    );
    assert_eq!(
        check_state_from_run(&json!({"status": "completed", "conclusion": "neutral"})),
        "skipped"
    );
    assert_eq!(
        check_state_from_run(&json!({"status": "completed", "conclusion": "skipped"})),
        "skipped"
    );
    assert_eq!(
        check_state_from_run(&json!({"status": "completed", "conclusion": "failure"})),
        "failure"
    );

    assert_eq!(
        duration_secs(
            &json!({"started_at": "2024-01-01T00:00:00Z", "completed_at": "2024-01-01T00:01:30Z"})
        ),
        Some(90)
    );
    assert_eq!(
        duration_secs(
            &json!({"started_at": "2024-01-01T00:02:00Z", "completed_at": "2024-01-01T00:01:00Z"})
        ),
        Some(0)
    );
    assert_eq!(duration_secs(&json!({"started_at": "bad"})), None);
    assert_eq!(duration_secs(&json!({})), None);
}

#[tokio::test]
async fn resolve_target_covers_remote_and_account_selection() {
    let _g = test_guard().lock().await;
    mock_store::clear();

    let non_git = std::env::temp_dir().join(format!("git_studio_nongit_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&non_git).unwrap();
    assert!(resolve_target(non_git.to_str().unwrap(), None).is_err());
    let _ = std::fs::remove_dir_all(&non_git);

    let dir = create_temp_git_repo(Some("upstream"), Some("https://github.com/octo/demo.git"));

    mock_store::set_state(Err("state err".into()));
    assert_eq!(
        resolve_target(dir.to_str().unwrap(), None).err().unwrap(),
        "state err"
    );

    mock_store::set_state(Ok(AppStateData::default()));
    assert!(resolve_target(dir.to_str().unwrap(), None)
        .err()
        .unwrap()
        .contains("No GitHub account"));

    let mut state = AppStateData::default();
    state.accounts.push(make_account("a1", "github.com"));
    state.accounts.push(make_account("a2", "github.com"));
    state.default_account_id = Some("a2".to_string());
    mock_store::set_state(Ok(state.clone()));
    mock_store::set_token("a1", Ok("tok1".into()));
    mock_store::set_token("a2", Ok("tok2".into()));

    let t1 = resolve_target(dir.to_str().unwrap(), Some("a1".into())).unwrap();
    assert_eq!(t1.token, "tok1");
    let t2 = resolve_target(dir.to_str().unwrap(), None).unwrap();
    assert_eq!(t2.token, "tok2");

    state.default_account_id = None;
    mock_store::set_state(Ok(state));
    let t3 = resolve_target(dir.to_str().unwrap(), Some("nonexistent".into())).unwrap();
    assert_eq!(t3.token, "tok1");

    mock_store::set_token("a1", Err("keychain err".into()));
    assert_eq!(
        resolve_target(dir.to_str().unwrap(), Some("a1".into()))
            .err()
            .unwrap(),
        "keychain err"
    );

    let _ = std::fs::remove_dir_all(&dir);
    mock_store::clear();
}

#[tokio::test]
async fn gh_send_handles_errors_and_empty_body() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let closed_port = listener.local_addr().unwrap().port();
    drop(listener);
    let req = shared_http_client().get(format!("http://127.0.0.1:{closed_port}/test"));
    assert!(gh_send(req).await.unwrap_err().contains("GitHub request failed"));

    let (port, handle) = spawn_mock_server(|_m, path, _b| match path.as_str() {
        "/json-err" => (422, r#"{"message":"Validation Failed"}"#.into()),
        "/text-err" => (500, "internal error".into()),
        "/empty-ok" => (204, String::new()),
        _ => (200, r#"{"ok":true}"#.into()),
    })
    .await;

    let e1 = gh_send(shared_http_client().get(format!("http://127.0.0.1:{port}/json-err")))
        .await
        .unwrap_err();
    assert!(e1.contains("Validation Failed"));

    let e2 = gh_send(shared_http_client().get(format!("http://127.0.0.1:{port}/text-err")))
        .await
        .unwrap_err();
    assert!(e2.contains("internal error"));

    let v = gh_send(shared_http_client().get(format!("http://127.0.0.1:{port}/empty-ok")))
        .await
        .unwrap();
    assert_eq!(v, Value::Null);

    handle.abort();
}

#[test]
fn truncate_utf8_respects_char_boundaries() {
    assert_eq!(truncate_utf8("hello", 10), ("hello", false));
    assert_eq!(truncate_utf8("hello", 5), ("hello", false));
    assert_eq!(truncate_utf8("hello", 3), ("hel", true));
    assert_eq!(truncate_utf8("aé🦀", 2), ("a", true));
    assert_eq!(truncate_utf8("aé🦀", 3), ("aé", true));
    assert_eq!(truncate_utf8("aé🦀", 6), ("aé", true));
    assert_eq!(truncate_utf8("aé🦀", 7), ("aé🦀", false));
}

#[tokio::test]
async fn caches_repo_info_and_file_lines_and_truncates_large_patches() {
    let _g = test_guard().lock().await;
    mock_store::clear();

    let repo_calls = Arc::new(Mutex::new(0u32));
    let repo_calls_srv = repo_calls.clone();
    let contents_calls = Arc::new(Mutex::new(0u32));
    let contents_calls_srv = contents_calls.clone();
    let huge_patch = "a".repeat(MAX_PATCH_BYTES + 1024);

    let (port, handle) = spawn_mock_server(move |method, path, _body| {
        if method == "GET" && path == "/repos/octo/repo/pulls/99" {
            return (
                200,
                json!({
                    "number": 99, "title": "Perf", "state": "open",
                    "mergeable": true, "mergeable_state": "clean",
                    "head": {"ref": "feat", "sha": "abc"}, "base": {"ref": "main"}
                })
                .to_string(),
            );
        }
        if method == "GET" && path == "/repos/octo/repo" {
            *repo_calls_srv.lock().unwrap() += 1;
            return (
                200,
                json!({
                    "allow_merge_commit": true, "allow_squash_merge": true,
                    "allow_rebase_merge": false, "permissions": {"push": true}
                })
                .to_string(),
            );
        }
        if method == "GET" && path.starts_with("/repos/octo/repo/pulls/99/files") {
            return (
                200,
                json!([
                    {"filename": "small.rs", "status": "modified", "patch": "+ok"},
                    {"filename": "huge.lock", "status": "modified", "patch": huge_patch}
                ])
                .to_string(),
            );
        }
        if method == "GET" && path.starts_with("/repos/octo/repo/contents/src/lib.rs") {
            *contents_calls_srv.lock().unwrap() += 1;
            use base64::Engine as _;
            let encoded = base64::engine::general_purpose::STANDARD
                .encode("line1\nline2\nline3\nline4\n");
            return (200, json!({"content": encoded}).to_string());
        }
        (404, r#"{"message":"not found"}"#.into())
    })
    .await;

    let (dir, _host) = setup_mock_repo_and_store(port);
    let rp = dir.to_str().unwrap().to_string();

    let d1 = detail(rp.clone(), None, 99).await.unwrap();
    let d2 = detail(rp.clone(), None, 99).await.unwrap();
    assert_eq!(d1["allowedMethods"]["rebase"], false);
    assert_eq!(d2["allowedMethods"]["rebase"], false);
    assert_eq!(*repo_calls.lock().unwrap(), 1);

    let f = files(rp.clone(), None, 99).await.unwrap();
    assert_eq!(f[0]["patch"], "+ok");
    assert!(f[0].get("patchTruncated").is_none());
    assert_eq!(f[1]["patch"].as_str().unwrap().len(), MAX_PATCH_BYTES);
    assert_eq!(f[1]["patchTruncated"], true);

    let fl1 = file_lines(rp.clone(), None, "src/lib.rs".into(), "sha1".into(), 1, 2)
        .await
        .unwrap();
    let fl2 = file_lines(rp.clone(), None, "src/lib.rs".into(), "sha1".into(), 3, 4)
        .await
        .unwrap();
    assert_eq!(fl1["lines"], json!(["line1", "line2"]));
    assert_eq!(fl2["lines"], json!(["line3", "line4"]));
    assert_eq!(*contents_calls.lock().unwrap(), 1);

    handle.abort();
    let _ = std::fs::remove_dir_all(&dir);
    mock_store::clear();
}
