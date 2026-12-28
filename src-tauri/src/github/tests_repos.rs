use super::ssh::{generate_ssh_key_in_dir, parse_ssh_auth_username, validate_ssh_key_name};
use super::tests_support::{
    closed_port, make_account, mock_store, spawn_mock_server, test_guard,
};
use super::*;
use crate::store::AppStateData;
use serde_json::json;
use std::sync::{Arc, Mutex};

#[tokio::test]
async fn create_repository_and_list_account_repos() {
    let _g = test_guard().lock().await;
    mock_store::clear();

    assert!(create_repository("acc1", "bad/name", "", false).await.is_err());
    assert!(create_repository("missing", "good-repo", "", false).await.is_err());
    assert!(list_account_repos("missing").await.is_err());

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

#[test]
fn parse_ssh_auth_username_extracts_login() {
    assert_eq!(
        parse_ssh_auth_username(
            "Hi octocat! You've successfully authenticated, but GitHub does not provide shell access.\n"
        ),
        Some("octocat".to_string())
    );
    assert_eq!(
        parse_ssh_auth_username(
            "Warning: Permanently added 'github.com' to the list of known hosts.\nHi jane-doe! You've successfully authenticated, but GitHub does not provide shell access."
        ),
        Some("jane-doe".to_string())
    );
    assert_eq!(
        parse_ssh_auth_username("git@github.com: Permission denied (publickey)."),
        None
    );
}

#[tokio::test]
async fn login_with_ssh_key_validates_inputs() {
    let err = login_with_ssh_key("github.com".into(), "   ".into())
        .await
        .unwrap_err();
    assert!(err.contains("required"));

    let err2 = login_with_ssh_key("github.com".into(), "/nonexistent/ssh/key_file".into())
        .await
        .unwrap_err();
    assert!(err2.contains("not found"));
}

#[test]
fn validate_ssh_key_name_checks_characters() {
    assert_eq!(validate_ssh_key_name(" id_ed25519_work ").unwrap(), "id_ed25519_work");
    assert!(validate_ssh_key_name("   ").is_err());
    assert!(validate_ssh_key_name("../bad").is_err());
    assert!(validate_ssh_key_name(".hidden").is_err());
    assert!(validate_ssh_key_name("bad/name").is_err());
    assert!(validate_ssh_key_name("bad name").is_err());
}

#[tokio::test]
async fn generate_ssh_key_in_dir_creates_keypair_and_prevents_overwrite() {
    let base_dir = std::env::temp_dir().join(format!(
        "git_studio_ssh_test_{}_{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let ssh_dir = base_dir.join(".ssh");
    let generated = generate_ssh_key_in_dir(
        ssh_dir.clone(),
        "test_git_studio_key".into(),
        Some("test@example.com".into()),
    )
    .await
    .unwrap();

    assert!(std::path::Path::new(&generated.private_key_path).is_file());
    assert!(std::path::Path::new(&generated.public_key_path).is_file());
    assert!(generated.public_key.starts_with("ssh-ed25519 "));
    assert!(generated.public_key.contains("test@example.com"));

    let dup = generate_ssh_key_in_dir(ssh_dir, "test_git_studio_key".into(), None)
        .await
        .unwrap_err();
    assert!(dup.contains("already exists"));

    let _ = std::fs::remove_dir_all(&base_dir);
}
