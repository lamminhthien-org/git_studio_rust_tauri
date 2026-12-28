use super::helpers::{commit_file, init_temp_repo};
use crate::git::history::ensure_conflict_markers_cleared;
use crate::git::*;
use std::fs;

#[test]
fn cherry_pick_rebase_revert_and_conflict_resolution() {
    let repo = init_temp_repo("main");
    commit_file(&repo, "conflict.txt", "base\n", "base");

    // Create branch with conflicting change + clean change
    create_branch(&repo, "side", "", true).unwrap();
    let side_conflict = commit_file(&repo, "conflict.txt", "side\n", "side conflict");
    let side_clean = commit_file(&repo, "clean.txt", "clean\n", "side clean");

    // Back to main with conflicting change
    switch_branch(&repo, "main").unwrap();
    commit_file(&repo, "conflict.txt", "main\n", "main conflict");

    // cherry_pick validation
    assert!(cherry_pick(&repo, &[], "", "").is_err());
    assert!(cherry_pick(&repo, &["bad".to_string()], "", "").is_err());

    // Clean cherry-pick with target_branch switch
    switch_branch(&repo, "side").unwrap();
    let cp_ok = cherry_pick(&repo, &[side_clean.clone()], "main", "").unwrap();
    assert_eq!(cp_ok.count, 1);
    assert_eq!(cp_ok.target_branch, "main");

    // Conflicting cherry-pick -> inspect -> resolve -> continue
    let cp_err = cherry_pick(&repo, &[side_conflict.clone()], "", "").unwrap_err();
    assert!(cp_err.contains("\"hasConflicts\":true"));
    let conflicts = get_conflict_files(&repo).unwrap();
    assert_eq!(conflicts.operation.as_deref(), Some("cherry-pick"));
    assert_eq!(conflicts.conflicts.len(), 1);
    assert_eq!(conflicts.conflicts[0].marker_count, Some(1));

    let content = get_conflict_file_content(&repo, "conflict.txt").unwrap();
    assert_eq!(content.marker_count, 1);

    // resolve_conflict_file error paths
    assert!(resolve_conflict_file(&repo, "conflict.txt", "invalid", "").is_err());
    assert!(resolve_conflict_file(&repo, "conflict.txt", "mark-resolved", "").is_err());
    assert!(resolve_conflict_file(&repo, "conflict.txt", "content", "<<<<<<<\na\n=======\nb\n>>>>>>>\n").is_err());

    // Test content-allow-markers, ours, theirs, content, mark-resolved
    resolve_conflict_file(&repo, "conflict.txt", "ours", "").unwrap();
    resolve_conflict_file(&repo, "conflict.txt", "content", "resolved\n").unwrap();
    cherry_pick(&repo, &[], "", "continue").unwrap();

    // Conflicting cherry-pick -> skip & abort
    let _ = cherry_pick(&repo, &[side_conflict.clone()], "", "");
    cherry_pick(&repo, &[], "", "abort").unwrap();

    let _ = cherry_pick(&repo, &[side_conflict.clone()], "", "");
    cherry_pick(&repo, &[], "", "skip").unwrap();

    // Conflict file content edge cases: binary, non-UTF8, >1MB, missing
    fs::write(repo.join("bin.dat"), b"\x00\x01\x02").unwrap();
    assert!(get_conflict_file_content(&repo, "bin.dat").is_err());
    assert!(ensure_conflict_markers_cleared(&repo, "bin.dat").is_err());

    fs::write(repo.join("nonutf8.dat"), b"\xff\xfe\xfd").unwrap();
    assert!(get_conflict_file_content(&repo, "nonutf8.dat").is_err());
    assert!(ensure_conflict_markers_cleared(&repo, "nonutf8.dat").is_err());

    fs::write(repo.join("huge.txt"), vec![b'a'; 1025 * 1024]).unwrap();
    assert!(get_conflict_file_content(&repo, "huge.txt").is_err());

    assert!(get_conflict_file_content(&repo, "does_not_exist.txt").is_err());
    assert!(ensure_conflict_markers_cleared(&repo, "does_not_exist.txt").is_ok());
    let _ = fs::remove_file(repo.join("bin.dat"));
    let _ = fs::remove_file(repo.join("nonutf8.dat"));
    let _ = fs::remove_file(repo.join("huge.txt"));

    // Rebase validation + conflict + abort + skip + continue
    assert!(rebase_branch(&repo, "   ", "").is_err());
    switch_branch(&repo, "side").unwrap();
    let rb_err = rebase_branch(&repo, "main", "").unwrap_err();
    assert!(rb_err.contains("\"hasConflicts\":true"));
    assert_eq!(get_conflict_files(&repo).unwrap().operation.as_deref(), Some("rebase"));
    rebase_branch(&repo, "", "abort").unwrap();

    let _ = rebase_branch(&repo, "main", "");
    resolve_conflict_file(&repo, "conflict.txt", "theirs", "").unwrap();
    let _ = rebase_branch(&repo, "", "continue");
    let _ = rebase_branch(&repo, "", "abort");

    // Revert validation + clean revert + conflict revert (abort & continue & skip)
    switch_branch(&repo, "main").unwrap();
    assert!(revert_commits(&repo, &[], "").is_err());
    assert!(revert_commits(&repo, &["bad".to_string()], "").is_err());
    let clean_c = commit_file(&repo, "rev.txt", "v1\n", "add rev");
    revert_commits(&repo, &[clean_c], "").unwrap();

    let rev_a = commit_file(&repo, "rev2.txt", "v1\n", "rev2 v1");
    commit_file(&repo, "rev2.txt", "v2\n", "rev2 v2");
    let rev_err = revert_commits(&repo, &[rev_a.clone()], "").unwrap_err();
    assert!(rev_err.contains("\"hasConflicts\":true"));
    assert_eq!(get_conflict_files(&repo).unwrap().operation.as_deref(), Some("revert"));
    revert_commits(&repo, &[], "abort").unwrap();

    let _ = revert_commits(&repo, &[rev_a.clone()], "");
    revert_commits(&repo, &[], "skip").unwrap();

    let _ = revert_commits(&repo, &[rev_a], "");
    resolve_conflict_file(&repo, "rev2.txt", "content-allow-markers", "fixed\n").unwrap();
    revert_commits(&repo, &[], "continue").unwrap();

    let _ = fs::remove_dir_all(&repo);
}

#[test]
fn tags_amend_undo_reset_and_squash_edge_cases() {
    let repo = init_temp_repo("main");
    let c1 = run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default())
        .unwrap()
        .0
        .trim()
        .to_string();

    // Tags
    assert!(create_tag(&repo, "bad", "v1", "").is_err());
    assert!(create_tag(&repo, &c1, "", "").is_err());
    assert!(create_tag(&repo, &c1, "bad..tag", "").is_err());
    assert_eq!(create_tag(&repo, &c1, "v0.1.0", "").unwrap(), "v0.1.0");
    assert_eq!(create_tag(&repo, &c1, "v0.2.0", "Release 0.2").unwrap(), "v0.2.0");

    // Amend
    assert!(amend_commit(&repo, "   ", "", false).is_err());
    amend_commit(&repo, "amended subject", "amended body", true).unwrap();
    let amended = get_commit_message(
        &repo,
        run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default())
            .unwrap()
            .0
            .trim(),
    )
    .unwrap();
    assert_eq!(amended.subject, "amended subject");
    assert_eq!(amended.body, "amended body");

    // Undo root commit (no parent)
    let undone_root = undo_commit(&repo).unwrap();
    assert_eq!(undone_root.subject, "amended subject");
    // Re-commit
    run_git(&["commit", "-m", "recommit root"], &repo, &GitRunOptions::default()).unwrap();
    let r1 = run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default())
        .unwrap()
        .0
        .trim()
        .to_string();
    let r2 = commit_file(&repo, "f2.txt", "2\n", "c2");
    let r3 = commit_file(&repo, "f3.txt", "3\n", "c3");

    // Undo with parent
    let undone = undo_commit(&repo).unwrap();
    assert_eq!(undone.subject, "c3");
    run_git(&["commit", "-m", "c3 again"], &repo, &GitRunOptions::default()).unwrap();

    // Reset modes
    assert!(reset_to_commit(&repo, &r2, "invalid").is_err());
    reset_to_commit(&repo, &r2, "soft").unwrap();
    reset_to_commit(&repo, &r2, "mixed").unwrap();
    reset_to_commit(&repo, &r2, "hard").unwrap();
    let _ = fs::remove_file(repo.join("f3.txt"));
    let _ = (r1, r3);

    // Squash validation
    assert!(squash_commits(&repo, 1, "msg", false).is_err());
    assert!(squash_commits(&repo, 101, "msg", false).is_err());
    assert!(squash_commits(&repo, 2, "   ", false).is_err());
    assert!(squash_selected_commits(&repo, &["abcd".to_string()], "msg", "", false).is_err());
    assert!(squash_selected_commits(&repo, &["abcd".to_string(), "ef01".to_string()], "  ", "", false).is_err());
    assert!(squash_selected_commits(&repo, &["bad".to_string(), "ef01".to_string()], "msg", "", false).is_err());

    fs::write(repo.join("dirty.txt"), "dirty\n").unwrap();
    assert!(squash_commits(&repo, 2, "msg", false).is_err());
    assert!(squash_selected_commits(&repo, &[r2.clone(), r2.clone()], "msg", "", false).is_err());
    fs::remove_file(repo.join("dirty.txt")).unwrap();

    // General path squash_selected_commits (non-HEAD contiguous commits via rebase -i)
    let s1 = run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default())
        .unwrap()
        .0
        .trim()
        .to_string();
    let s2 = commit_file(&repo, "s2.txt", "s2\n", "s2");
    let s3 = commit_file(&repo, "s3.txt", "s3\n", "s3");
    let _s4 = commit_file(&repo, "s4.txt", "s4\n", "s4");
    squash_selected_commits(&repo, &[s1, s2], "squashed middle", "with desc", true).unwrap();
    let _ = s3;

    // Root squash via general path (rebase -i --root)
    let repo2 = init_temp_repo("main");
    let a1 = run_git(&["rev-parse", "HEAD"], &repo2, &GitRunOptions::default())
        .unwrap()
        .0
        .trim()
        .to_string();
    let a2 = commit_file(&repo2, "a2.txt", "a2\n", "a2");
    let _a3 = commit_file(&repo2, "a3.txt", "a3\n", "a3");
    squash_selected_commits(&repo2, &[a1, a2], "squashed root", "", false).unwrap();
    assert_eq!(get_commits(&repo2, "main", 10).unwrap().len(), 2);

    let _ = fs::remove_dir_all(&repo);
    let _ = fs::remove_dir_all(&repo2);
}
