use super::tests_support::{
    mock_store, setup_mock_repo_and_store, spawn_mock_server, test_guard,
};
use super::{add_comment, comments, create, detail, files, list, merge, set_state, submit_review};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};

#[tokio::test]
async fn list_detail_comments_files_and_mutations() {
    let _g = test_guard().lock().await;
    mock_store::clear();

    let pr_calls = Arc::new(Mutex::new(0u32));
    let pr_calls_srv = pr_calls.clone();

    let (port, handle) = spawn_mock_server(move |method, path, _body| {
        if method == "GET" && path.starts_with("/repos/octo/repo/pulls?") {
            return (
                200,
                json!([{
                    "number": 42, "title": "Fix bug", "state": "open", "draft": false,
                    "user": {"login": "dev", "avatar_url": "https://a"},
                    "head": {"ref": "feat", "sha": "abc123", "repo": {"full_name": "octo/repo"}},
                    "base": {"ref": "main"}, "html_url": "https://example/42"
                }])
                .to_string(),
            );
        }
        if method == "GET" && path == "/repos/octo/repo/pulls/42" {
            let mut c = pr_calls_srv.lock().unwrap();
            *c += 1;
            let mergeable = if *c == 1 { Value::Null } else { json!(true) };
            return (
                200,
                json!({
                    "number": 42, "title": "Fix bug", "state": "open",
                    "mergeable": mergeable, "mergeable_state": "clean",
                    "body": "PR body", "additions": 10, "deletions": 2,
                    "changed_files": 1, "commits": 1,
                    "head": {"ref": "feat", "sha": "abc123"}, "base": {"ref": "main"}
                })
                .to_string(),
            );
        }
        if method == "GET" && path == "/repos/octo/repo" {
            return (
                200,
                json!({
                    "allow_merge_commit": true, "allow_squash_merge": false,
                    "allow_rebase_merge": true, "permissions": {"push": true}
                })
                .to_string(),
            );
        }
        if method == "GET" && path.starts_with("/repos/octo/repo/issues/42/comments") {
            return (
                200,
                json!([{
                    "id": 1, "user": {"login": "u1"}, "body": "hi",
                    "created_at": "2024-01-01T00:00:02Z", "html_url": "https://c1"
                }])
                .to_string(),
            );
        }
        if method == "GET" && path.starts_with("/repos/octo/repo/pulls/42/reviews") {
            return (
                200,
                json!([
                    {"id": 2, "state": "PENDING", "body": "draft"},
                    {"id": 3, "state": "COMMENTED", "body": "   "},
                    {"id": 4, "state": "APPROVED", "body": "lgtm", "user": {"login": "rev"}, "submitted_at": "2024-01-01T00:00:01Z"}
                ])
                .to_string(),
            );
        }
        if method == "GET" && path.starts_with("/repos/octo/repo/pulls/42/comments") {
            return (
                200,
                json!([{
                    "id": 5, "user": {"login": "u2"}, "body": "nit",
                    "created_at": "2024-01-01T00:00:03Z", "path": "a.rs", "original_line": 12, "diff_hunk": "@@"
                }])
                .to_string(),
            );
        }
        if method == "GET" && path.starts_with("/repos/octo/repo/pulls/42/files") {
            return (
                200,
                json!([{
                    "filename": "a.rs", "previous_filename": "old.rs", "status": "renamed",
                    "additions": 3, "deletions": 1, "changes": 4, "patch": "+hi"
                }])
                .to_string(),
            );
        }
        if method == "PUT" && path == "/repos/octo/repo/pulls/42/merge" {
            return (200, json!({"merged": true, "message": "Merged"}).to_string());
        }
        if method == "PATCH" && path == "/repos/octo/repo/pulls/42" {
            return (200, json!({"state": "closed"}).to_string());
        }
        if method == "POST" && path == "/repos/octo/repo/issues/42/comments" {
            return (201, json!({"id": 99}).to_string());
        }
        if method == "POST" && path == "/repos/octo/repo/pulls/42/reviews" {
            return (200, json!({"id": 77, "state": "APPROVED"}).to_string());
        }
        if method == "POST" && path == "/repos/octo/repo/pulls" {
            return (
                201,
                json!({"number": 43, "title": "New PR", "state": "open"}).to_string(),
            );
        }
        (404, r#"{"message":"not found"}"#.into())
    })
    .await;

    let (dir, _host) = setup_mock_repo_and_store(port);
    let rp = dir.to_str().unwrap().to_string();

    let l1 = list(rp.clone(), None, "open".into()).await.unwrap();
    assert_eq!(l1["pulls"].as_array().unwrap().len(), 1);
    let _ = list(rp.clone(), None, "closed".into()).await.unwrap();
    let _ = list(rp.clone(), None, "all".into()).await.unwrap();
    let _ = list(rp.clone(), None, "other".into()).await.unwrap();

    let d = detail(rp.clone(), None, 42).await.unwrap();
    assert_eq!(d["mergeable"], true);
    assert_eq!(d["allowedMethods"]["squash"], false);
    assert_eq!(d["canMerge"], true);

    let c = comments(rp.clone(), None, 42).await.unwrap();
    let arr = c.as_array().unwrap();
    assert_eq!(arr.len(), 3);
    assert_eq!(arr[0]["kind"], "review");
    assert_eq!(arr[1]["kind"], "comment");
    assert_eq!(arr[2]["kind"], "inline");
    assert_eq!(arr[2]["line"], 12);

    let f = files(rp.clone(), None, 42).await.unwrap();
    assert_eq!(f[0]["filename"], "a.rs");

    let m1 = merge(
        rp.clone(),
        None,
        42,
        "squash".into(),
        Some("Title".into()),
        Some("Msg".into()),
        Some("abc".into()),
    )
    .await
    .unwrap();
    assert_eq!(m1["merged"], true);
    let _ = merge(rp.clone(), None, 42, "rebase".into(), None, None, None).await.unwrap();
    let _ = merge(rp.clone(), None, 42, "unknown".into(), None, None, None).await.unwrap();

    set_state(rp.clone(), None, 42, "closed".into()).await.unwrap();
    set_state(rp.clone(), None, 42, "open".into()).await.unwrap();

    assert!(add_comment(rp.clone(), None, 42, "   ".into()).await.is_err());
    add_comment(rp.clone(), None, 42, "Nice work".into()).await.unwrap();

    assert!(submit_review(rp.clone(), None, 42, "BAD".into(), None).await.is_err());
    assert!(submit_review(rp.clone(), None, 42, "REQUEST_CHANGES".into(), Some(" ".into()))
        .await
        .is_err());
    let r1 = submit_review(rp.clone(), None, 42, "APPROVE".into(), None)
        .await
        .unwrap();
    assert_eq!(r1["id"], 77);
    let _ = submit_review(rp.clone(), None, 42, "COMMENT".into(), Some("note".into()))
        .await
        .unwrap();

    assert!(create(rp.clone(), None, " ".into(), None, "h".into(), "b".into(), false).await.is_err());
    assert!(create(rp.clone(), None, "t".into(), None, " ".into(), "b".into(), false).await.is_err());
    assert!(create(rp.clone(), None, "t".into(), None, "h".into(), " ".into(), false).await.is_err());
    assert!(create(rp.clone(), None, "t".into(), None, "main".into(), "main".into(), false).await.is_err());
    let cr = create(
        rp.clone(),
        None,
        "New PR".into(),
        Some("desc".into()),
        "feat".into(),
        "main".into(),
        true,
    )
    .await
    .unwrap();
    assert_eq!(cr["number"], 43);

    handle.abort();
    let _ = std::fs::remove_dir_all(&dir);
    mock_store::clear();
}
