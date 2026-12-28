use super::helpers::{commit_file, init_temp_repo};
use crate::git::exec::{get_git_dir, MAX_MULTI_COMMIT_SHAS};
use crate::git::stash::validate_stash_ref;
use crate::git::*;
use std::fs;
use std::path::Path;
use uuid::Uuid;

#[test]
fn multi_commit_diff_rejects_more_than_max_commits() {
    let repo = init_temp_repo("main");
    let shas: Vec<String> = (0..=MAX_MULTI_COMMIT_SHAS)
        .map(|i| format!("{i:040x}"))
        .collect();
    let err = get_multi_commit_diff(&repo, &shas).unwrap_err();
    assert!(err.contains("Too many commits selected"));
    let _ = fs::remove_dir_all(&repo);
}

#[test]
fn commits_diffs_and_commit_changes() {
    // Empty repo has no commits yet
    let empty = std::env::temp_dir().join(format!("git_studio_empty_{}", Uuid::new_v4()));
    fs::create_dir_all(&empty).unwrap();
    run_git(&["init", "-b", "main"], &empty, &GitRunOptions::default()).unwrap();
    assert!(get_commits(&empty, "", 10).unwrap().is_empty());
    assert!(undo_commit(&empty).is_err());
    let _ = fs::remove_dir_all(&empty);

    let repo = init_temp_repo("main");
    let c1 = run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default())
        .unwrap()
        .0
        .trim()
        .to_string();
    let c2 = commit_file(&repo, "f1.txt", "one\n", "second commit");
    let c3 = commit_file(&repo, "f2.txt", "two\n", "third commit");

    // get_commits (HEAD, specific branch, remote branch -> unpushed empty, invalid branch)
    let commits = get_commits(&repo, "", 10).unwrap();
    assert_eq!(commits.len(), 3);
    assert!(commits.iter().all(|c| c.unpushed));

    let branch_commits = get_commits(&repo, "main", 10).unwrap();
    assert_eq!(branch_commits.len(), 3);
    assert!(get_commits(&repo, "nonexistent-branch", 10).is_err());

    // Push to remote so upstream exists, then add 1 unpushed commit
    let remote = repo.join("remote.git");
    run_git(&["init", "--bare", remote.to_str().unwrap()], &repo, &GitRunOptions::default()).unwrap();
    run_git(&["remote", "add", "origin", remote.to_str().unwrap()], &repo, &GitRunOptions::default()).unwrap();
    run_git(&["push", "-u", "origin", "main"], &repo, &GitRunOptions::default()).unwrap();
    let c4 = commit_file(&repo, "f3.txt", "three\n", "fourth commit");
    let commits_after_push = get_commits(&repo, "main", 10).unwrap();
    assert!(commits_after_push[0].unpushed);
    assert!(!commits_after_push[1].unpushed);
    // Remote branch ref
    let remote_commits = get_commits(&repo, "origin/main", 10).unwrap();
    assert!(remote_commits.iter().all(|c| !c.unpushed));

    // get_commit_diff
    assert!(get_commit_diff(&repo, "bad").is_err());
    assert!(get_commit_diff(&repo, &c2).unwrap().contains("f1.txt"));

    // get_branch_diff
    create_branch(&repo, "feature", "", true).unwrap();
    commit_file(&repo, "feat.txt", "feat\n", "feat commit");
    assert!(get_branch_diff(&repo, "", "feature").is_err());
    assert!(get_branch_diff(&repo, "-bad", "feature").is_err());
    assert!(get_branch_diff(&repo, "main", "has space").is_err());
    assert_eq!(get_branch_diff(&repo, "main", "main").unwrap(), "");
    assert!(get_branch_diff(&repo, "main", "feature").unwrap().contains("feat.txt"));
    switch_branch(&repo, "main").unwrap();

    // get_multi_commit_diff: empty, single, invalid, contiguous with parent, contiguous from root, non-contiguous
    assert_eq!(get_multi_commit_diff(&repo, &[]).unwrap(), "");
    assert!(get_multi_commit_diff(&repo, &[c2.clone()]).unwrap().contains("f1.txt"));
    assert!(get_multi_commit_diff(&repo, &[c2.clone(), "zzz".to_string()]).is_err());
    assert!(get_multi_commit_diff(&repo, &[c2.clone(), c3.clone()]).unwrap().contains("f2.txt"));
    assert!(get_multi_commit_diff(&repo, &[c1.clone(), c2.clone()]).unwrap().contains("README.md"));
    assert!(get_multi_commit_diff(&repo, &[c1.clone(), c4.clone()]).unwrap().contains("f3.txt"));

    // commit_changes
    assert!(commit_changes(&repo, "   ", "", false, false, false, false, false, &[]).is_err());
    fs::write(repo.join("unstaged.txt"), "data\n").unwrap();
    commit_changes(
        &repo,
        "feat: commit all",
        "Body text",
        true,
        true,
        true,
        true,
        false,
        &["Alice <alice@example.com>".to_string(), " ".to_string()],
    )
    .unwrap();
    let head_sha = run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default())
        .unwrap()
        .0
        .trim()
        .to_string();
    let msg = get_commit_message(&repo, &head_sha).unwrap();
    assert_eq!(msg.subject, "feat: commit all");
    assert!(msg.body.contains("Body text"));
    assert!(msg.body.contains("Co-authored-by: Alice <alice@example.com>"));
    assert!(msg.body.contains("Signed-off-by:"));

    // allow_empty without description, with co-author
    commit_changes(
        &repo,
        "empty commit",
        "",
        false,
        false,
        false,
        false,
        true,
        &["Bob <bob@example.com>".to_string()],
    )
    .unwrap();

    let _ = fs::remove_dir_all(&repo);
}

#[test]
fn push_fetch_pull_worktrees_and_stashes() {
    let repo = init_temp_repo("main");
    let remote = repo.join("remote.git");
    run_git(&["init", "--bare", remote.to_str().unwrap()], &repo, &GitRunOptions::default()).unwrap();
    run_git(&["remote", "add", "origin", remote.to_str().unwrap()], &repo, &GitRunOptions::default()).unwrap();

    // Publish + normal push + skip_husky
    let pub_res = push_or_publish(&repo, false, true, false, None).unwrap();
    assert!(pub_res.published);
    commit_file(&repo, "p.txt", "push\n", "push commit");
    let push_res = push_or_publish(&repo, false, false, false, None).unwrap();
    assert!(!push_res.published);

    // fetch & pull
    fetch_or_pull(&repo, "fetch", None).unwrap();
    fetch_or_pull(&repo, "pull", None).unwrap();

    // Detached HEAD cannot push
    let head = run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default())
        .unwrap()
        .0
        .trim()
        .to_string();
    checkout_commit(&repo, &head).unwrap();
    assert!(push_or_publish(&repo, false, false, false, None).is_err());
    switch_branch(&repo, "main").unwrap();

    // list_worktrees & parse_worktree_porcelain edge cases
    let wt_dir = std::env::temp_dir().join(format!("git_studio_wt_{}", Uuid::new_v4()));
    run_git(
        &["worktree", "add", "--detach", wt_dir.to_str().unwrap(), "HEAD"],
        &repo,
        &GitRunOptions::default(),
    )
    .unwrap();
    let wts = list_worktrees(&repo).unwrap();
    assert_eq!(wts.len(), 2);
    // get_git_dir in worktree returns absolute path
    assert!(get_git_dir(&wt_dir).unwrap().is_absolute());
    run_git(
        &["worktree", "remove", "--force", wt_dir.to_str().unwrap()],
        &repo,
        &GitRunOptions::default(),
    )
    .unwrap();

    let extra_porcelain = "\
HEAD 1111111111111111111111111111111111111111

worktree /tmp/bare-repo
bare
locked
prunable

";
    let parsed_wts = parse_worktree_porcelain(extra_porcelain, Path::new("/tmp/other"));
    assert_eq!(parsed_wts.len(), 1);
    assert!(parsed_wts[0].is_bare);
    assert!(parsed_wts[0].is_locked);
    assert!(parsed_wts[0].lock_reason.is_none());
    assert!(parsed_wts[0].is_prunable);
    assert!(parsed_wts[0].prunable_reason.is_none());

    // Stashes
    assert!(validate_stash_ref("stash@{0}").is_ok());
    assert!(validate_stash_ref("stash@{abc}").is_err());
    assert!(validate_stash_ref("HEAD").is_err());

    fs::write(repo.join("README.md"), "modified for stash\n").unwrap();
    fs::write(repo.join("untracked.txt"), "u\n").unwrap();
    stash_action(&repo, "push", "", "my stash", true, false).unwrap();

    let stashes = list_stashes(&repo).unwrap();
    assert_eq!(stashes.len(), 1);
    assert!(stashes[0].message.contains("my stash"));
    assert!(get_stash_diff(&repo, "stash@{0}").unwrap().contains("modified for stash"));
    assert!(get_stash_diff(&repo, "bad").is_err());

    // rename stash
    assert!(stash_action(&repo, "rename", "stash@{0}", "   ", false, false).is_err());
    stash_action(&repo, "rename", "stash@{0}", "renamed stash", false, false).unwrap();
    assert!(list_stashes(&repo).unwrap()[0].message.contains("renamed stash"));

    // apply, pop, drop, unsupported
    assert!(stash_action(&repo, "unknown", "stash@{0}", "", false, false).is_err());
    stash_action(&repo, "apply", "stash@{0}", "", false, false).unwrap();
    stash_action(&repo, "drop", "stash@{0}", "", false, false).unwrap();
    assert!(list_stashes(&repo).unwrap().is_empty());

    // include_all push + pop
    fs::write(repo.join("README.md"), "stash all\n").unwrap();
    stash_action(&repo, "push", "", "", false, true).unwrap();
    stash_action(&repo, "pop", "stash@{0}", "", false, false).unwrap();

    let _ = fs::remove_dir_all(&repo);
}
