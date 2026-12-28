use super::checks::{branch_status, checks, checks_with_target, rerun_checks};
use super::client::{resolve_target, Target};
use super::tests_support::{mock_store, setup_mock_repo_and_store, spawn_mock_server, test_guard};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};

#[tokio::test]
async fn checks_branch_status_and_rerun_checks() {
    let _g = test_guard().lock().await;
    mock_store::clear();

    let mode = Arc::new(Mutex::new("all_ok".to_string()));
    let mode_srv = mode.clone();

    let (port, handle) = spawn_mock_server(move |method, path, _body| {
        let m = mode_srv.lock().unwrap().clone();
        if method == "GET" && path.starts_with("/repos/octo/repo/pulls?state=open&head=") {
            if m == "no_pr" {
                return (200, "[]".into());
            }
            return (
                200,
                json!([{"number": 7, "title": "Branch PR", "state": "open", "head": {"sha": "sha1"}}]).to_string(),
            );
        }
        if method == "GET" && path.contains("/check-runs") {
            if m == "both_err" {
                return (500, r#"{"message":"boom"}"#.into());
            }
            if m == "empty" {
                return (200, json!({"check_runs": []}).to_string());
            }
            if m == "pending" {
                return (
                    200,
                    json!({"check_runs": [{"name": "build", "status": "queued", "app": {"name": "CI"}}]}).to_string(),
                );
            }
            return (
                200,
                json!({"check_runs": [
                    {
                        "name": "test", "status": "completed", "conclusion": "success",
                        "check_suite": {"id": 100},
                        "output": {"title": "ok", "summary": "all passed"},
                        "app": {"name": "GitHub Actions"},
                        "details_url": "https://d",
                        "started_at": "2024-01-01T00:00:00Z",
                        "completed_at": "2024-01-01T00:00:10Z"
                    },
                    {
                        "name": "lint", "status": "completed", "conclusion": "failure",
                        "output": {"text": "failed"},
                        "html_url": "https://h"
                    }
                ]})
                .to_string(),
            );
        }
        if method == "GET" && path.ends_with("/status") {
            if m == "both_err" {
                return (500, r#"{"message":"boom2"}"#.into());
            }
            if m == "empty" || m == "pending" {
                return (200, json!({"statuses": []}).to_string());
            }
            if m == "success_only" {
                return (
                    200,
                    json!({"statuses": [{"context": "ci", "state": "success", "description": "ok"}]}).to_string(),
                );
            }
            return (
                200,
                json!({"statuses": [
                    {"context": "s1", "state": "success"},
                    {"context": "s2", "state": "pending"},
                    {"context": "s3", "state": "error"}
                ]})
                .to_string(),
            );
        }
        if method == "GET" && path.contains("/actions/runs") {
            if m == "rerun_none" {
                return (200, json!({"workflow_runs": []}).to_string());
            }
            if m == "rerun_many_failed" {
                let runs: Vec<Value> = (1..=10)
                    .map(|i| json!({"id": i, "check_suite_id": 100 + i, "name": "CI", "status": "completed", "conclusion": "failure"}))
                    .collect();
                return (200, json!({"workflow_runs": runs}).to_string());
            }
            if m == "rerun_all_passed" {
                return (
                    200,
                    json!({"workflow_runs": [{"id": 50, "status": "completed", "conclusion": "success"}]}).to_string(),
                );
            }
            return (
                200,
                json!({"workflow_runs": [{"id": 500, "check_suite_id": 100, "name": "Workflow CI"}]}).to_string(),
            );
        }
        if method == "POST" && path.contains("/rerun-failed-jobs") {
            if path.contains("/runs/1/") || path.contains("/runs/10/") {
                return (500, r#"{"message":"rerun fail"}"#.into());
            }
            return (201, "{}".into());
        }
        if method == "POST" && path.contains("/rerun") {
            if m == "rerun_all_fail" {
                return (500, r#"{"message":"all fail"}"#.into());
            }
            return (201, "{}".into());
        }
        (404, r#"{"message":"not found"}"#.into())
    })
    .await;

    let (dir, _host) = setup_mock_repo_and_store(port);
    let rp = dir.to_str().unwrap().to_string();

    // checks: failure overall (has check_runs + statuses + workflow_runs)
    let c1 = checks(rp.clone(), None, "sha1".into()).await.unwrap();
    assert_eq!(c1["overall"], "failure");
    assert_eq!(c1["items"][0]["group"], "Workflow CI");
    assert_eq!(c1["items"][0]["runId"], 500);

    // checks: empty -> none
    *mode.lock().unwrap() = "empty".into();
    let c2 = checks(rp.clone(), None, "sha1".into()).await.unwrap();
    assert_eq!(c2["overall"], "none");

    // checks: pending -> pending
    *mode.lock().unwrap() = "pending".into();
    let c3 = checks(rp.clone(), None, "sha1".into()).await.unwrap();
    assert_eq!(c3["overall"], "pending");

    // checks: both_err -> Err
    *mode.lock().unwrap() = "both_err".into();
    assert!(checks(rp.clone(), None, "sha1".into()).await.is_err());

    // checks: success overall
    let t = resolve_target(dir.to_str().unwrap(), None).unwrap();
    *mode.lock().unwrap() = "success_only".into();
    // check-runs returns failure in default branch, so let's test via a quick check:
    // Wait: in "success_only", check-runs returns lint failure; let's verify branch_status!
    let bs = branch_status(rp.clone(), None, "feat".into()).await.unwrap();
    assert_eq!(bs["pr"]["number"], 7);

    *mode.lock().unwrap() = "no_pr".into();
    let bs_none = branch_status(rp.clone(), None, "feat".into()).await.unwrap();
    assert_eq!(bs_none, Value::Null);

    // rerun_checks: 10 failed runs (exercises >= 8 throttle + errors in both loops)
    *mode.lock().unwrap() = "rerun_many_failed".into();
    let cnt = rerun_checks(rp.clone(), None, "sha1".into()).await.unwrap();
    assert_eq!(cnt, 8);

    // rerun_checks: all passed -> rerun
    *mode.lock().unwrap() = "rerun_all_passed".into();
    let cnt2 = rerun_checks(rp.clone(), None, "sha1".into()).await.unwrap();
    assert_eq!(cnt2, 1);

    // rerun_checks: none finished -> Err
    *mode.lock().unwrap() = "rerun_none".into();
    assert!(rerun_checks(rp.clone(), None, "sha1".into()).await.is_err());

    // checks: overall == "success" with dedicated mock
    let (p2, h2) = spawn_mock_server(|_m, path, _b| {
        if path.contains("/check-runs") {
            return (200, json!({"check_runs": [{"name": "ok", "status": "completed", "conclusion": "success"}]}).to_string());
        }
        if path.ends_with("/status") {
            return (200, json!({"statuses": []}).to_string());
        }
        (200, json!({"workflow_runs": []}).to_string())
    })
    .await;
    let t_ok = Target {
        base: format!("http://127.0.0.1:{p2}"),
        owner: "octo".into(),
        repo: "repo".into(),
        token: "tok".into(),
        host: "github.com".into(),
    };
    let c_ok = checks_with_target(&t_ok, "sha1").await.unwrap();
    assert_eq!(c_ok["overall"], "success");
    assert_eq!(t.host, format!("mock.{port}.local"));

    h2.abort();
    handle.abort();
    let _ = std::fs::remove_dir_all(&dir);
    mock_store::clear();
}
