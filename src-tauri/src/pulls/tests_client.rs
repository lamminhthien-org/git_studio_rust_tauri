use super::checks::{check_state_from_run, duration_secs};
use super::client::{gh_send, parse_remote, resolve_target, summarize_pr, truncate_utf8, user_of};
use super::tests_support::{create_temp_git_repo, make_account, mock_store, spawn_mock_server, test_guard};
use crate::github::shared_http_client;
use crate::store::AppStateData;
use serde_json::{json, Value};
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
    assert_eq!(user_of(&json!({"user": {"login": "a", "avatar_url": "u"}})), ("a".into(), "u".into()));
    assert_eq!(user_of(&json!({"author": {"login": "b"}})), ("b".into(), "".into()));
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
    assert_eq!(check_state_from_run(&json!({"status": "completed", "conclusion": "success"})), "success");
    assert_eq!(check_state_from_run(&json!({"status": "completed", "conclusion": "neutral"})), "skipped");
    assert_eq!(check_state_from_run(&json!({"status": "completed", "conclusion": "skipped"})), "skipped");
    assert_eq!(check_state_from_run(&json!({"status": "completed", "conclusion": "failure"})), "failure");

    assert_eq!(
        duration_secs(&json!({"started_at": "2024-01-01T00:00:00Z", "completed_at": "2024-01-01T00:01:30Z"})),
        Some(90)
    );
    assert_eq!(
        duration_secs(&json!({"started_at": "2024-01-01T00:02:00Z", "completed_at": "2024-01-01T00:01:00Z"})),
        Some(0)
    );
    assert_eq!(duration_secs(&json!({"started_at": "bad"})), None);
    assert_eq!(duration_secs(&json!({})), None);
}

#[tokio::test]
async fn resolve_target_covers_remote_and_account_selection() {
    let _g = test_guard().lock().await;
    mock_store::clear();

    // Non-git dir -> no remote
    let non_git = std::env::temp_dir().join(format!("git_studio_nongit_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&non_git).unwrap();
    assert!(resolve_target(non_git.to_str().unwrap(), None).is_err());
    let _ = std::fs::remove_dir_all(&non_git);

    // Fallback to non-origin remote (upstream)
    let dir = create_temp_git_repo(Some("upstream"), Some("https://github.com/octo/demo.git"));

    // load_state error
    mock_store::set_state(Err("state err".into()));
    assert_eq!(resolve_target(dir.to_str().unwrap(), None).err().unwrap(), "state err");

    // No account for host
    mock_store::set_state(Ok(AppStateData::default()));
    assert!(resolve_target(dir.to_str().unwrap(), None).err().unwrap().contains("No GitHub account"));

    // Account selection: explicit, default, fallback first matching host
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

    // Fallback to first matching host when default_account_id is None
    state.default_account_id = None;
    mock_store::set_state(Ok(state));
    let t3 = resolve_target(dir.to_str().unwrap(), Some("nonexistent".into())).unwrap();
    assert_eq!(t3.token, "tok1");

    // Token error
    mock_store::set_token("a1", Err("keychain err".into()));
    assert_eq!(resolve_target(dir.to_str().unwrap(), Some("a1".into())).err().unwrap(), "keychain err");

    let _ = std::fs::remove_dir_all(&dir);
    mock_store::clear();
}

#[tokio::test]
async fn gh_send_handles_errors_and_empty_body() {
    // Network error (closed port)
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
    // Multi-byte UTF-8: 'é' is 2 bytes, '🦀' is 4 bytes
    assert_eq!(truncate_utf8("aé🦀", 2), ("a", true));
    assert_eq!(truncate_utf8("aé🦀", 3), ("aé", true));
    assert_eq!(truncate_utf8("aé🦀", 6), ("aé", true));
    assert_eq!(truncate_utf8("aé🦀", 7), ("aé🦀", false));
}
