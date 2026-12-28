use super::helpers::{
    add_test_commit, create_merge_conflict, init_temp_repo, install_rejecting_commit_hook,
    recovery_workspace, remove_recovery_workspace,
};
use crate::git::*;
use std::fs;

#[test]
fn conflict_inspection_reports_large_files_as_unchecked_and_requires_marker_override() {
    let repo = init_temp_repo("main");
    create_merge_conflict(&repo);

    let conflicts = get_conflict_files(&repo).unwrap();
    assert_eq!(conflicts.conflicts[0].marker_count, Some(1));
    assert!(!conflicts.conflicts[0].large);
    assert!(resolve_conflict_file(&repo, "README.md", "mark-resolved", "").is_err());

    let large_content = format!("<<<<<<< HEAD\n{}", "x".repeat(512 * 1024));
    fs::write(repo.join("README.md"), &large_content).unwrap();
    let conflicts = get_conflict_files(&repo).unwrap();
    assert_eq!(conflicts.conflicts.len(), 1);
    assert_eq!(conflicts.conflicts[0].marker_count, None);
    assert!(conflicts.conflicts[0].large);
    assert!(resolve_conflict_file(&repo, "README.md", "mark-resolved", "").is_err());

    let intentional_markers = "keep this text\n<<<<<<< example marker\n";
    assert!(resolve_conflict_file(&repo, "README.md", "content", intentional_markers).is_err());
    assert_eq!(fs::read_to_string(repo.join("README.md")).unwrap(), large_content);

    resolve_conflict_file(
        &repo,
        "README.md",
        "content-allow-markers",
        intentional_markers,
    )
    .unwrap();
    assert_eq!(fs::read_to_string(repo.join("README.md")).unwrap(), intentional_markers);
    assert!(get_status(&repo).unwrap().conflicts.is_empty());
    fs::remove_dir_all(repo).unwrap();
}

#[test]
fn squash_commits_keeps_original_head_and_hook_changes_after_rejection() {
    let repo = init_temp_repo("main");
    add_test_commit(&repo, "second");
    add_test_commit(&repo, "third");
    let original_head = run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default())
        .unwrap()
        .0;
    install_rejecting_commit_hook(&repo);

    let error = squash_commits(&repo, 2, "combined", false).unwrap_err();
    let (message, workspace) = recovery_workspace(error);

    assert!(message.contains("squash did not update the original branch"));
    assert_eq!(
        run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default())
            .unwrap()
            .0,
        original_head
    );
    assert!(get_status(&repo).unwrap().staged.is_empty());
    assert_eq!(
        fs::read_to_string(workspace.join("hook-created.txt")).unwrap(),
        "created by hook\n"
    );
    remove_recovery_workspace(&repo, &workspace);
    fs::remove_dir_all(repo).unwrap();
}

#[test]
fn selected_squash_keeps_original_head_and_hook_changes_after_rejection() {
    let repo = init_temp_repo("main");
    let second = add_test_commit(&repo, "second");
    let third = add_test_commit(&repo, "third");
    let original_head = add_test_commit(&repo, "fourth");
    install_rejecting_commit_hook(&repo);

    let error = squash_selected_commits(&repo, &[second, third], "combined", "", false)
        .unwrap_err();
    let (message, workspace) = recovery_workspace(error);

    assert!(message.contains("squash did not update the original branch"));
    assert_eq!(
        run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default())
            .unwrap()
            .0
            .trim(),
        original_head
    );
    assert!(get_status(&repo).unwrap().staged.is_empty());
    assert_eq!(
        fs::read_to_string(workspace.join("hook-created.txt")).unwrap(),
        "created by hook\n"
    );
    remove_recovery_workspace(&repo, &workspace);
    fs::remove_dir_all(repo).unwrap();
}

#[test]
fn squash_commits_succeeds_after_creating_candidate_in_recovery_workspace() {
    let repo = init_temp_repo("main");
    add_test_commit(&repo, "second");
    add_test_commit(&repo, "third");

    squash_commits(&repo, 2, "combined", false).unwrap();

    let (count, _) = run_git(&["rev-list", "--count", "HEAD"], &repo, &GitRunOptions::default())
        .unwrap();
    assert_eq!(count.trim(), "2");
    let (subject, _) = run_git(&["log", "-1", "--format=%s"], &repo, &GitRunOptions::default())
        .unwrap();
    assert_eq!(subject.trim(), "combined");
    assert!(get_status(&repo).unwrap().staged.is_empty());
    fs::remove_dir_all(repo).unwrap();
}

#[test]
fn selected_squash_succeeds_and_preserves_commit_description() {
    let repo = init_temp_repo("main");
    let second = add_test_commit(&repo, "second");
    let third = add_test_commit(&repo, "third");

    squash_selected_commits(
        &repo,
        &[second, third],
        "combined",
        "combined description",
        false,
    )
    .unwrap();

    let (count, _) = run_git(&["rev-list", "--count", "HEAD"], &repo, &GitRunOptions::default())
        .unwrap();
    assert_eq!(count.trim(), "2");
    let (message, _) = run_git(&["log", "-1", "--format=%s%n%b"], &repo, &GitRunOptions::default())
        .unwrap();
    assert_eq!(message.trim(), "combined\ncombined description");
    assert!(get_status(&repo).unwrap().staged.is_empty());
    fs::remove_dir_all(repo).unwrap();
}
