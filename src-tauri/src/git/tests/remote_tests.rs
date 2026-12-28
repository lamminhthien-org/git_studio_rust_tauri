use super::helpers::init_temp_repo;
use crate::git::remote::initialize_repository;
use crate::git::*;
use std::fs;
use uuid::Uuid;

#[test]
fn new_repository_has_initial_commit_and_preserves_existing_folders() {
    let parent = std::env::temp_dir().join(format!("git_studio_create_{}", Uuid::new_v4()));
    fs::create_dir(&parent).unwrap();
    let repo = initialize_repository(&parent, "new-repo", "Test", "test@example.com").unwrap();
    let status = get_status(&repo).unwrap();
    assert_eq!(status.branch, "main");
    assert_ne!(status.oid, "(initial)");
    assert!(status.staged.is_empty() && status.unstaged.is_empty());
    fs::write(repo.join("keep.txt"), "keep").unwrap();
    assert!(initialize_repository(&parent, "new-repo", "Other", "other@example.com").is_err());
    assert_eq!(fs::read_to_string(repo.join("keep.txt")).unwrap(), "keep");
    for invalid in ["", "..", "../escape", "/absolute", "two words"] {
        assert!(initialize_repository(&parent, invalid, "Test", "test@example.com").is_err());
    }
    fs::remove_dir_all(parent).unwrap();
}

#[test]
fn publishing_requires_no_origin_and_push_sets_upstream() {
    let repo = init_temp_repo("main");
    let remote = repo.join("remote.git");
    run_git(
        &["init", "--bare", remote.to_str().unwrap()],
        &repo,
        &GitRunOptions::default(),
    )
    .unwrap();
    run_git(
        &["remote", "add", "upstream", remote.to_str().unwrap()],
        &repo,
        &GitRunOptions::default(),
    )
    .unwrap();
    ensure_no_origin(&repo).unwrap();
    run_git(
        &["remote", "add", "origin", remote.to_str().unwrap()],
        &repo,
        &GitRunOptions::default(),
    )
    .unwrap();
    assert!(ensure_no_origin(&repo).is_err());
    push_or_publish(&repo, true, false, false, None).unwrap();
    assert_eq!(get_status(&repo).unwrap().upstream, "origin/main");
    fs::remove_dir_all(repo).unwrap();
}

#[test]
fn force_push_uses_explicit_lease_for_the_configured_remote_and_branch() {
    let repo = init_temp_repo("main");
    let fixture = std::env::temp_dir().join(format!("git_studio_lease_{}", Uuid::new_v4()));
    fs::create_dir_all(&fixture).unwrap();
    let upstream = fixture.join("upstream.git");
    let origin = fixture.join("origin.git");
    let other_clone = fixture.join("other-clone");
    run_git(
        &["init", "--bare", upstream.to_str().unwrap()],
        &fixture,
        &GitRunOptions::default(),
    )
    .unwrap();
    run_git(
        &["init", "--bare", origin.to_str().unwrap()],
        &fixture,
        &GitRunOptions::default(),
    )
    .unwrap();
    run_git(
        &["remote", "add", "upstream", upstream.to_str().unwrap()],
        &repo,
        &GitRunOptions::default(),
    )
    .unwrap();
    run_git(
        &["remote", "add", "origin", origin.to_str().unwrap()],
        &repo,
        &GitRunOptions::default(),
    )
    .unwrap();
    run_git(
        &["push", "-u", "upstream", "main"],
        &repo,
        &GitRunOptions::default(),
    )
    .unwrap();
    run_git(
        &[
            "--git-dir",
            upstream.to_str().unwrap(),
            "symbolic-ref",
            "HEAD",
            "refs/heads/main",
        ],
        &fixture,
        &GitRunOptions::default(),
    )
    .unwrap();
    let original_remote_head = run_git(
        &["--git-dir", upstream.to_str().unwrap(), "rev-parse", "refs/heads/main"],
        &fixture,
        &GitRunOptions::default(),
    )
    .unwrap()
    .0
    .trim()
    .to_string();

    run_git(
        &["clone", upstream.to_str().unwrap(), other_clone.to_str().unwrap()],
        &fixture,
        &GitRunOptions::default(),
    )
    .unwrap();
    run_git(
        &["config", "user.name", "Other"],
        &other_clone,
        &GitRunOptions::default(),
    )
    .unwrap();
    run_git(
        &["config", "user.email", "other@example.com"],
        &other_clone,
        &GitRunOptions::default(),
    )
    .unwrap();
    let other_readme = other_clone.join("README.md");
    fs::write(&other_readme, "advanced remotely\n").unwrap();
    run_git(&["add", "README.md"], &other_clone, &GitRunOptions::default()).unwrap();
    run_git(&["commit", "-m", "remote update"], &other_clone, &GitRunOptions::default())
        .unwrap();
    run_git(&["push", "origin", "main"], &other_clone, &GitRunOptions::default())
        .unwrap();
    let advanced_remote_head = run_git(
        &["--git-dir", upstream.to_str().unwrap(), "rev-parse", "refs/heads/main"],
        &fixture,
        &GitRunOptions::default(),
    )
    .unwrap()
    .0
    .trim()
    .to_string();
    assert_ne!(advanced_remote_head, original_remote_head);

    let error = push_or_publish(&repo, false, false, true, None).unwrap_err();
    assert!(error.contains("stale info"));
    assert_eq!(
        run_git(
            &["--git-dir", upstream.to_str().unwrap(), "rev-parse", "refs/heads/main"],
            &fixture,
            &GitRunOptions::default(),
        )
        .unwrap()
        .0
        .trim(),
        advanced_remote_head
    );

    run_git(&["fetch", "upstream"], &repo, &GitRunOptions::default()).unwrap();
    push_or_publish(&repo, false, false, true, None).unwrap();
    assert_eq!(
        run_git(
            &["--git-dir", upstream.to_str().unwrap(), "rev-parse", "refs/heads/main"],
            &fixture,
            &GitRunOptions::default(),
        )
        .unwrap()
        .0
        .trim(),
        run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default())
            .unwrap()
            .0
            .trim()
    );
    assert!(run_git(
        &["--git-dir", origin.to_str().unwrap(), "show-ref", "--verify", "refs/heads/main"],
        &fixture,
        &GitRunOptions::default(),
    )
    .is_err());

    fs::remove_dir_all(repo).unwrap();
    fs::remove_dir_all(fixture).unwrap();
}

#[test]
fn lease_push_can_publish_only_when_the_remote_branch_does_not_exist() {
    let repo = init_temp_repo("main");
    let remote = repo.join("remote.git");
    run_git(
        &["init", "--bare", remote.to_str().unwrap()],
        &repo,
        &GitRunOptions::default(),
    )
    .unwrap();
    run_git(
        &["remote", "add", "origin", remote.to_str().unwrap()],
        &repo,
        &GitRunOptions::default(),
    )
    .unwrap();

    push_or_publish(&repo, true, false, true, None).unwrap();

    assert_eq!(get_status(&repo).unwrap().upstream, "origin/main");
    let (remote_head, _) = run_git(
        &["--git-dir", remote.to_str().unwrap(), "rev-parse", "refs/heads/main"],
        &repo,
        &GitRunOptions::default(),
    )
    .unwrap();
    let (local_head, _) = run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default())
        .unwrap();
    assert_eq!(remote_head.trim(), local_head.trim());
    fs::remove_dir_all(repo).unwrap();
}
