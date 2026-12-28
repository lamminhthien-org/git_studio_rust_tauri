use super::ssh::{
    generate_ssh_key_in_dir, login_with_ssh_key, parse_ssh_auth_username, validate_ssh_key_name,
};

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

    // Second generation with same name should fail instead of overwriting
    let dup = generate_ssh_key_in_dir(ssh_dir, "test_git_studio_key".into(), None)
        .await
        .unwrap_err();
    assert!(dup.contains("already exists"));

    let _ = std::fs::remove_dir_all(&base_dir);
}
