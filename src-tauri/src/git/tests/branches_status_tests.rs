use super::helpers::{commit_file, init_temp_repo};
use crate::git::*;
use std::fs;

#[test]
fn delete_current_branch_switches_to_master() {
    let repo = init_temp_repo("master");
    create_branch(&repo, "feature/test", "", true).unwrap();

    let res = delete_branch(&repo, "feature/test", false).unwrap();
    assert_eq!(res.deleted_branch, "feature/test");
    assert_eq!(res.current_branch, "master");

    let branches = get_branches(&repo).unwrap();
    assert_eq!(branches.current, "master");
    assert!(!branches.local.iter().any(|b| b.name == "feature/test"));

    let _ = fs::remove_dir_all(&repo);
}

#[test]
fn delete_unmerged_branch_restores_on_failure_and_succeeds_with_force() {
    let repo = init_temp_repo("main");
    create_branch(&repo, "feature/unmerged", "", true).unwrap();
    fs::write(repo.join("work.txt"), "wip\n").unwrap();
    run_git(&["add", "work.txt"], &repo, &GitRunOptions::default()).unwrap();
    run_git(&["commit", "-m", "wip"], &repo, &GitRunOptions::default()).unwrap();

    let err = delete_branch(&repo, "feature/unmerged", false).unwrap_err();
    assert!(err.contains("not fully merged") || err.contains("git branch -D"));
    assert_eq!(get_branches(&repo).unwrap().current, "feature/unmerged");

    let res = delete_branch(&repo, "feature/unmerged", true).unwrap();
    assert_eq!(res.deleted_branch, "feature/unmerged");
    assert_eq!(res.current_branch, "main");
    assert_eq!(get_branches(&repo).unwrap().current, "main");

    let _ = fs::remove_dir_all(&repo);
}

#[test]
fn status_diff_stage_and_discard_cover_all_file_states() {
    let repo = init_temp_repo("main");
    commit_file(&repo, "a.txt", "line1\nline2\n", "add a");
    commit_file(&repo, "b.txt", "hello world\n", "add b");

    // Rename b.txt -> b_renamed.txt (staged) and also modify it (unstaged)
    run_git(&["mv", "b.txt", "b_renamed.txt"], &repo, &GitRunOptions::default()).unwrap();
    fs::write(repo.join("b_renamed.txt"), "hello world\nmodified\n").unwrap();

    // Modify a.txt (unstaged)
    fs::write(repo.join("a.txt"), "line1\nchanged\n").unwrap();

    // Untracked normal and large files
    fs::write(repo.join("new.txt"), "one\r\ntwo").unwrap();
    let large_bytes = vec![b'x'; 260 * 1024];
    fs::write(repo.join("large.txt"), &large_bytes).unwrap();

    let status = get_status(&repo).unwrap();
    assert!(status
        .staged
        .iter()
        .any(|f| f.path == "b_renamed.txt" && f.orig_path.as_deref() == Some("b.txt")));
    assert!(status.unstaged.iter().any(|f| f.path == "b_renamed.txt"));
    assert!(status.unstaged.iter().any(|f| f.path == "a.txt"));
    assert!(status.unstaged.iter().any(|f| f.path == "new.txt" && f.untracked));

    // get_diff
    assert!(get_diff(&repo, "", false, false).is_err());
    assert!(get_diff(&repo, "../bad", false, false).is_err());
    assert!(get_diff(&repo, "missing.txt", false, true).is_err());

    let untracked_diff = get_diff(&repo, "new.txt", false, true).unwrap();
    assert!(untracked_diff.contains("+one\n+two"));

    let large_diff = get_diff(&repo, "large.txt", false, true).unwrap();
    assert!(large_diff.contains("File too large to preview"));

    let unstaged_diff = get_diff(&repo, "a.txt", false, false).unwrap();
    assert!(unstaged_diff.contains("+changed"));

    let staged_diff = get_diff(&repo, "b_renamed.txt", true, false).unwrap();
    assert!(staged_diff.contains("b_renamed.txt"));

    // stage_files specific, unstage specific, stage all, unstage all
    stage_files(&repo, &["a.txt".to_string()], true, false).unwrap();
    assert!(get_status(&repo).unwrap().staged.iter().any(|f| f.path == "a.txt"));

    stage_files(&repo, &["a.txt".to_string()], false, false).unwrap();
    assert!(!get_status(&repo).unwrap().staged.iter().any(|f| f.path == "a.txt"));

    stage_files(&repo, &[], true, true).unwrap();
    assert!(get_status(&repo).unwrap().unstaged.is_empty());

    stage_files(&repo, &[], false, true).unwrap();
    assert!(get_status(&repo).unwrap().staged.is_empty());

    // discard_changes
    discard_changes(&repo, "new.txt", true).unwrap();
    assert!(!repo.join("new.txt").exists());
    assert!(discard_changes(&repo, "new.txt", true).is_err());

    discard_changes(&repo, "a.txt", false).unwrap();
    assert_eq!(fs::read_to_string(repo.join("a.txt")).unwrap(), "line1\nline2\n");

    let _ = fs::remove_dir_all(&repo);
}

#[test]
fn branch_operations_and_default_branch_resolution() {
    let repo = init_temp_repo("custom-main");
    let remote = repo.join("remote.git");
    run_git(&["init", "--bare", remote.to_str().unwrap()], &repo, &GitRunOptions::default()).unwrap();
    run_git(&["remote", "add", "origin", remote.to_str().unwrap()], &repo, &GitRunOptions::default()).unwrap();
    run_git(&["push", "-u", "origin", "custom-main"], &repo, &GitRunOptions::default()).unwrap();
    run_git(
        &["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/custom-main"],
        &repo,
        &GitRunOptions::default(),
    )
    .unwrap();

    // get_branches with remote & origin/HEAD
    let branches = get_branches(&repo).unwrap();
    assert_eq!(branches.current, "custom-main");
    assert_eq!(branches.default_branch, "custom-main");
    assert!(branches.remote.iter().any(|b| b.name == "origin/custom-main"));

    // resolve_default_branch without known_local (hits symbolic-ref path)
    assert_eq!(
        resolve_default_branch(&repo, "other", None, None).unwrap(),
        "custom-main"
    );
    // resolve_default_branch error when excluding the only branch
    assert!(resolve_default_branch(&repo, "custom-main", None, None).is_err());
    assert!(resolve_default_branch(&repo, "custom-main", Some(&branches.local), None).is_err());

    // create_branch invalid & valid (checkout=false, checkout=true, start_point)
    assert!(create_branch(&repo, "", "", true).is_err());
    assert!(create_branch(&repo, "bad..name", "", true).is_err());
    assert!(create_branch(&repo, "bad name", "", true).is_err());
    assert_eq!(create_branch(&repo, "feat-1", "HEAD", false).unwrap(), "feat-1");
    assert_eq!(create_branch(&repo, "feat-2", "", true).unwrap(), "feat-2");

    // Fallback to first other branch when neither origin/HEAD nor init.defaultBranch nor standard names exist
    run_git(&["symbolic-ref", "-d", "refs/remotes/origin/HEAD"], &repo, &GitRunOptions::default()).unwrap();
    let all_branches = get_branches(&repo).unwrap();
    assert!(!resolve_default_branch(&repo, "custom-main", Some(&all_branches.local), None)
        .unwrap()
        .is_empty());
    assert!(!resolve_default_branch(&repo, "custom-main", None, None)
        .unwrap()
        .is_empty());

    // switch_branch
    assert!(switch_branch(&repo, "   ").is_err());
    assert_eq!(switch_branch(&repo, "feat-1").unwrap(), "feat-1");

    // Push feat-1 to origin, delete local feat-1, then switch to origin/feat-1
    run_git(&["push", "origin", "feat-1"], &repo, &GitRunOptions::default()).unwrap();
    assert_eq!(switch_branch(&repo, "custom-main").unwrap(), "custom-main");
    delete_branch(&repo, "feat-1", false).unwrap();
    assert_eq!(switch_branch(&repo, "origin/feat-1").unwrap(), "feat-1");
    // Switching to origin/feat-1 again when local feat-1 already exists
    assert_eq!(switch_branch(&repo, "custom-main").unwrap(), "custom-main");
    assert_eq!(switch_branch(&repo, "origin/feat-1").unwrap(), "feat-1");

    // delete_branch validation
    assert!(delete_branch(&repo, "", false).is_err());
    assert!(delete_branch(&repo, "no-such-branch", false).is_err());

    // rename_branch validation & success
    assert!(rename_branch(&repo, "", "new").is_err());
    assert!(rename_branch(&repo, "feat-1", "").is_err());
    assert!(rename_branch(&repo, "feat-1", "feat-1").is_err());
    assert!(rename_branch(&repo, "missing", "new").is_err());
    assert!(rename_branch(&repo, "feat-1", "feat-2").is_err());
    assert_eq!(rename_branch(&repo, "feat-1", "feat-renamed").unwrap(), "feat-renamed");

    let _ = fs::remove_dir_all(&repo);
}
