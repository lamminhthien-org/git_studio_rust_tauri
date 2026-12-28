use super::settings::{
    build_notification_script, get_default_clone_dir, resolve_default_clone_dir,
};
use super::windows::{build_pr_window_spec, build_repo_window_spec, percent_encode_component};

#[test]
fn build_notification_script_escapes_quotes_and_backslashes() {
    let plain = build_notification_script("Git Studio", "Push succeeded");
    assert_eq!(
        plain,
        "display notification \"Push succeeded\" with title \"Git Studio\" sound name \"Glass\""
    );

    let escaped = build_notification_script("He said \"hi\"", "path\\to\\\"file\"");
    assert_eq!(
        escaped,
        "display notification \"path\\\\to\\\\\\\"file\\\"\" with title \"He said \\\"hi\\\"\" sound name \"Glass\""
    );
}

#[test]
fn resolve_default_clone_dir_prefers_code_subdir_and_falls_back() {
    assert_eq!(resolve_default_clone_dir(None), "/");

    let tmp_dir = std::env::temp_dir().join(format!(
        "git-studio-lib-test-{}",
        uuid::Uuid::new_v4()
    ));
    std::fs::create_dir_all(&tmp_dir).unwrap();
    assert_eq!(
        resolve_default_clone_dir(Some(tmp_dir.clone())),
        tmp_dir.to_string_lossy()
    );

    let code_dir = tmp_dir.join("Code");
    std::fs::create_dir(&code_dir).unwrap();
    assert_eq!(
        resolve_default_clone_dir(Some(tmp_dir.clone())),
        code_dir.to_string_lossy()
    );
    let _ = std::fs::remove_dir_all(&tmp_dir);

    assert!(!get_default_clone_dir().is_empty());
}

#[test]
fn percent_encode_component_encodes_reserved_and_utf8_bytes() {
    assert_eq!(percent_encode_component(""), "");
    assert_eq!(percent_encode_component("AZaz09-_.~"), "AZaz09-_.~");
    assert_eq!(
        percent_encode_component("/Users/a b/c?d=1&e=100%"),
        "%2FUsers%2Fa%20b%2Fc%3Fd%3D1%26e%3D100%25"
    );
    assert_eq!(percent_encode_component("é"), "%C3%A9");
}

#[test]
fn build_pr_window_spec_formats_query_and_title() {
    let (query, title) = build_pr_window_spec("/tmp/my repo", Some("my-repo".into()), Some(42));
    assert_eq!(
        query,
        "index.html?window=pr&repoPath=%2Ftmp%2Fmy%20repo&prNumber=42"
    );
    assert_eq!(title, "my-repo — Pull Request #42");

    let (query, title) = build_pr_window_spec("/tmp/repo", Some("   ".into()), None);
    assert_eq!(query, "index.html?window=pr&repoPath=%2Ftmp%2Frepo");
    assert_eq!(title, "Pull Requests");

    let (query, title) = build_pr_window_spec("/tmp/repo", None, Some(7));
    assert_eq!(
        query,
        "index.html?window=pr&repoPath=%2Ftmp%2Frepo&prNumber=7"
    );
    assert_eq!(title, "Pull Request #7");

    let (query, title) = build_pr_window_spec("/tmp/repo", Some("app".into()), None);
    assert_eq!(query, "index.html?window=pr&repoPath=%2Ftmp%2Frepo");
    assert_eq!(title, "app — Pull Requests");
}

#[test]
fn build_repo_window_spec_formats_query_and_title() {
    let (query, title) = build_repo_window_spec("repo/1", Some("My App".into()));
    assert_eq!(query, "index.html?window=repo&repoId=repo%2F1");
    assert_eq!(title, "My App — Git Studio");

    let (query, title) = build_repo_window_spec("repo-2", Some("   ".into()));
    assert_eq!(query, "index.html?window=repo&repoId=repo-2");
    assert_eq!(title, "Git Studio");

    let (query, title) = build_repo_window_spec("repo-3", None);
    assert_eq!(query, "index.html?window=repo&repoId=repo-3");
    assert_eq!(title, "Git Studio");
}
