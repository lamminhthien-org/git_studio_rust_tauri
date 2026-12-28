use super::tests_support::{
    closed_port, make_account, mock_store, set_gh_bin, spawn_mock_server, test_guard,
};
use super::*;
use crate::store::SavedRepo;
use serde_json::json;
use std::os::unix::fs::PermissionsExt;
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
async fn account_store_operations_and_login_with_pat() {
    let _g = test_guard().lock().await;
    mock_store::clear();

    assert!(login_with_pat("github.com".into(), "  ".into()).await.is_err());

    let cp = closed_port().await;
    assert!(login_with_pat(format!("mock.{cp}.local"), "tok".into()).await.is_err());

    let mode = Arc::new(Mutex::new("ok_full".to_string()));
    let mode_srv = mode.clone();
    let (port, handle) = spawn_mock_server(move |_m, path| {
        let m = mode_srv.lock().unwrap().clone();
        if path == "/user" {
            return match m.as_str() {
                "err_401" => (401, "unauthorized".into()),
                "bad_json" => (200, "not-json".into()),
                "no_email_primary" | "no_email_first" | "no_email_empty" => (
                    200,
                    json!({"login": "octo", "name": "  ", "email": null, "avatar_url": null}).to_string(),
                ),
                _ => (
                    200,
                    json!({"login": "octo", "name": "Octo Cat", "email": "octo@gh.com", "avatar_url": "https://av"}).to_string(),
                ),
            };
        }
        if path == "/user/emails" {
            return match m.as_str() {
                "no_email_primary" => (
                    200,
                    json!([
                        {"email": "a@b.com", "primary": false, "verified": true},
                        {"email": "p@b.com", "primary": true, "verified": true}
                    ])
                    .to_string(),
                ),
                "no_email_first" => (
                    200,
                    json!([{"email": "first@b.com", "primary": false, "verified": false}]).to_string(),
                ),
                _ => (200, "[]".into()),
            };
        }
        (404, "not found".into())
    })
    .await;

    let host = format!("mock.{port}.local");

    *mode.lock().unwrap() = "err_401".into();
    assert!(login_with_pat(host.clone(), "tok".into()).await.is_err());

    *mode.lock().unwrap() = "bad_json".into();
    assert!(login_with_pat(host.clone(), "tok".into()).await.is_err());

    *mode.lock().unwrap() = "ok_full".into();
    let a1 = login_with_pat(host.clone(), "tok1".into()).await.unwrap();
    assert_eq!(a1.login, "octo");
    assert_eq!(a1.email, "octo@gh.com");

    *mode.lock().unwrap() = "no_email_primary".into();
    let a2 = login_with_pat(host.clone(), "tok2".into()).await.unwrap();
    assert_eq!(a2.id, a1.id);
    assert_eq!(a2.email, "p@b.com");
    assert_eq!(a2.name, "octo");

    *mode.lock().unwrap() = "no_email_first".into();
    let a3 = login_with_pat(host.clone(), "tok3".into()).await.unwrap();
    assert_eq!(a3.email, "first@b.com");

    *mode.lock().unwrap() = "no_email_empty".into();
    let a4 = login_with_pat(host.clone(), "tok4".into()).await.unwrap();
    assert!(a4.email.starts_with("octo@users.noreply."));

    let mut st = mock_store::load_state().unwrap();
    st.accounts.push(make_account("acc2", &host, "second"));
    st.repositories.push(SavedRepo {
        id: "r1".into(),
        name: "repo".into(),
        path: "/tmp/repo".into(),
        account_id: Some(a1.id.clone()),
        last_opened_at: "2024-01-01".into(),
    });
    mock_store::set_state(Ok(st));

    assert!(set_default_account("missing").is_err());
    let st_def = set_default_account("acc2").unwrap();
    assert_eq!(st_def.default_account_id.as_deref(), Some("acc2"));

    let _ = set_default_account(&a1.id).unwrap();
    let st_after = remove_account(&a1.id).unwrap();
    assert_eq!(st_after.default_account_id.as_deref(), Some("acc2"));
    assert_eq!(st_after.repositories[0].account_id, None);

    handle.abort();
    mock_store::clear();
}

#[tokio::test]
async fn import_gh_cli_accounts_covers_all_paths() {
    let _g = test_guard().lock().await;
    mock_store::clear();

    set_gh_bin("/nonexistent/gh-binary-for-test");
    assert!(import_gh_cli_accounts().await.unwrap_err().contains("not installed"));

    let dir = std::env::temp_dir().join(format!("git_studio_gh_test_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let non_exec = dir.join("gh_noexec");
    std::fs::write(&non_exec, "#!/bin/sh\n").unwrap();
    std::fs::set_permissions(&non_exec, std::fs::Permissions::from_mode(0o644)).unwrap();
    set_gh_bin(non_exec.to_str().unwrap());
    assert!(import_gh_cli_accounts().await.unwrap_err().contains("Failed to run gh auth status"));

    let empty_gh = dir.join("gh_empty");
    std::fs::write(&empty_gh, "#!/bin/sh\necho 'not logged in'\n").unwrap();
    std::fs::set_permissions(&empty_gh, std::fs::Permissions::from_mode(0o755)).unwrap();
    set_gh_bin(empty_gh.to_str().unwrap());
    assert!(import_gh_cli_accounts().await.unwrap_err().contains("No logged-in GitHub CLI accounts"));

    let (port, handle) = spawn_mock_server(|_m, path| {
        if path == "/user" {
            return (
                200,
                json!({"login": "octo", "name": "Octo", "email": "o@e.com", "avatar_url": ""}).to_string(),
            );
        }
        (404, "not found".into())
    })
    .await;
    let host = format!("mock.{port}.local");

    let bad_tok_gh = dir.join("gh_bad_tok");
    let script_bad = format!(
        "#!/bin/sh\nif [ \"$2\" = \"status\" ]; then\n  echo 'Logged in to {host} account octo (keyring)'\n  exit 0\nfi\nexit 1\n"
    );
    std::fs::write(&bad_tok_gh, script_bad).unwrap();
    std::fs::set_permissions(&bad_tok_gh, std::fs::Permissions::from_mode(0o755)).unwrap();
    set_gh_bin(bad_tok_gh.to_str().unwrap());
    assert!(import_gh_cli_accounts().await.unwrap_err().contains("could not retrieve valid tokens"));

    let ok_gh = dir.join("gh_ok");
    let script_ok = format!(
        "#!/bin/sh\nif [ \"$2\" = \"status\" ]; then\n  echo 'Logged in to {host} account octo (keyring)'\n  echo 'Logged in to {host} as fallbackuser'\n  exit 0\nfi\nif [ \"$2\" = \"token\" ]; then\n  for arg in \"$@\"; do\n    if [ \"$arg\" = \"fallbackuser\" ]; then exit 1; fi\n  done\n  echo 'gho_valid_token'\n  exit 0\nfi\nexit 1\n"
    );
    std::fs::write(&ok_gh, script_ok).unwrap();
    std::fs::set_permissions(&ok_gh, std::fs::Permissions::from_mode(0o755)).unwrap();
    set_gh_bin(ok_gh.to_str().unwrap());
    let imported = import_gh_cli_accounts().await.unwrap();
    assert_eq!(imported.len(), 2);

    handle.abort();
    let _ = std::fs::remove_dir_all(&dir);
    mock_store::clear();
}
