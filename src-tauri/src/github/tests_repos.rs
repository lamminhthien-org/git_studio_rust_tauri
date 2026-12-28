use super::auth::{api_base_url, normalize_host};
use super::repos::{create_repository, list_account_repos, validate_repository_name};
use super::tests_support::{closed_port, make_account, mock_store, spawn_mock_server, test_guard};
use crate::store::AppStateData;
use serde_json::json;
use std::sync::{Arc, Mutex};

#[test]
fn normalize_and_api_base_and_validation() {
    assert_eq!(normalize_host(""), "github.com");
    assert_eq!(normalize_host("  https://GitHub.com/ "), "github.com");
    assert_eq!(normalize_host("http://ghe.example.com/"), "ghe.example.com");
    assert_eq!(api_base_url("github.com"), "https://api.github.com");
    assert_eq!(api_base_url("ghe.example.com"), "https://ghe.example.com/api/v3");
    assert_eq!(api_base_url("mock.1234.local"), "http://127.0.0.1:1234");

    assert!(validate_repository_name("my-repo_1.0").is_ok());
    assert!(validate_repository_name("").is_err());
    assert!(validate_repository_name(".").is_err());
    assert!(validate_repository_name("..").is_err());
    assert!(validate_repository_name("a/b").is_err());
    assert!(validate_repository_name(&"a".repeat(101)).is_err());
}

#[tokio::test]
async fn create_repository_and_list_account_repos() {
    let _g = test_guard().lock().await;
    mock_store::clear();

    // Invalid name / account not found
    assert!(create_repository("acc1", "bad/name", "", false).await.is_err());
    assert!(create_repository("missing", "good-repo", "", false).await.is_err());
    assert!(list_account_repos("missing").await.is_err());

    // Network error
    let cp = closed_port().await;
    let mut st = AppStateData::default();
    st.accounts.push(make_account("closed", &format!("mock.{cp}.local"), "u"));
    mock_store::set_state(Ok(st));
    mock_store::set_token("closed", Ok("tok".into()));
    assert!(create_repository("closed", "good-repo", "", false).await.is_err());
    assert!(list_account_repos("closed").await.is_err());

    let mode = Arc::new(Mutex::new("ok".to_string()));
    let mode_srv = mode.clone();
    let (port, handle) = spawn_mock_server(move |method, path| {
        let m = mode_srv.lock().unwrap().clone();
        if m == "err" {
            return (422, "error".into());
        }
        if m == "bad_json" {
            return (200, "not-json".into());
        }
        let entry = json!({
            "id": 1, "full_name": "octo/demo", "name": "demo",
            "owner": {"login": "octo"}, "private": true,
            "description": "desc", "clone_url": "https://gh/octo/demo.git",
            "ssh_url": "git@gh:octo/demo.git", "default_branch": "main",
            "updated_at": "2024-01-01", "language": "Rust"
        });
        if method == "POST" && path == "/user/repos" {
            return (201, entry.to_string());
        }
        if method == "GET" && path.starts_with("/user/repos") {
            return (200, json!([entry]).to_string());
        }
        (404, "not found".into())
    })
    .await;

    let mut st = AppStateData::default();
    st.accounts.push(make_account("acc1", &format!("mock.{port}.local"), "octo"));
    mock_store::set_state(Ok(st));
    mock_store::set_token("acc1", Ok("tok".into()));

    let url = create_repository("acc1", "demo", "desc", true).await.unwrap();
    assert_eq!(url, "https://gh/octo/demo.git");

    let repos = list_account_repos("acc1").await.unwrap();
    assert_eq!(repos.len(), 1);
    assert_eq!(repos[0].full_name, "octo/demo");

    *mode.lock().unwrap() = "err".into();
    assert!(create_repository("acc1", "demo", "desc", true).await.is_err());
    assert!(list_account_repos("acc1").await.is_err());

    *mode.lock().unwrap() = "bad_json".into();
    assert!(create_repository("acc1", "demo", "desc", true).await.is_err());
    assert!(list_account_repos("acc1").await.is_err());

    handle.abort();
    mock_store::clear();
}
