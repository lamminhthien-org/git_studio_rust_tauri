use super::helpers::{commit_file, init_temp_repo};
use crate::git::exec::{
    bytes_to_string_lossy, parse_git_config_regexp, resolve_account_auth, resolve_safe_path,
    AskPassGuard, WorktreeGuard,
};
use crate::git::history::{create_squash_workspace, ensure_conflict_markers_cleared};
use crate::git::remote::parse_credentials_config;
use crate::git::*;
use std::fs;
use std::path::Path;
use uuid::Uuid;

#[test]
fn run_git_bounded_truncates_large_output_and_reaps_child() {
    let repo = init_temp_repo("main");
    let mut big = String::new();
    for i in 0..400 {
        big.push_str(&format!("line-{i:04}-abcdefghijklmnopqrstuvwxyz\n"));
    }
    fs::write(repo.join("README.md"), &big).unwrap();

    let full = run_git_bounded(&repo, &["diff", "--", "README.md"], 1024 * 1024).unwrap();
    assert!(!full.truncated);
    assert!(full.stdout.len() > 10_000);

    let capped = run_git_bounded(&repo, &["diff", "--", "README.md"], 512).unwrap();
    assert!(capped.truncated);
    assert!(capped.stdout.len() <= 512);
    assert!(!capped.stdout.is_empty());

    let _ = fs::remove_dir_all(&repo);
}

#[test]
fn parse_git_config_regexp_and_credentials_handles_overrides_and_pushurl() {
    let raw = "\
user.name Global Name\n\
user.email global@example.com\n\
credential.helper osxkeychain\n\
user.name Repo Name\n\
remote.origin.url https://github.com/org/repo.git\n\
remote.origin.pushurl git@github.com:org/repo.git\n\
remote.my.upstream.url https://github.com/upstream/repo.git\n\
init.defaultbranch main\n";

    let entries = parse_git_config_regexp(raw);
    assert_eq!(entries.len(), 8);
    assert_eq!(entries[7], ("init.defaultbranch".to_string(), "main".to_string()));

    let (name, email, helper, remotes) = parse_credentials_config(&entries);
    assert_eq!(name, "Repo Name");
    assert_eq!(email, "global@example.com");
    assert_eq!(helper, "osxkeychain");
    assert_eq!(remotes.len(), 2);
    assert_eq!(remotes[0].name, "origin");
    assert_eq!(remotes[0].url, "git@github.com:org/repo.git");
    assert_eq!(remotes[1].name, "my.upstream");
    assert_eq!(remotes[1].url, "https://github.com/upstream/repo.git");
}

#[test]
fn parse_worktree_porcelain_handles_main_detached_and_locked() {
    let porcelain = "\
worktree /tmp/repo-main
HEAD 1111111111111111111111111111111111111111
branch refs/heads/main

worktree /tmp/repo-wt
HEAD 2222222222222222222222222222222222222222
detached
locked reason with spaces
prunable gitdir file points to non-existent location
";
    let worktrees = parse_worktree_porcelain(porcelain, Path::new("/tmp/repo-wt"));
    assert_eq!(worktrees.len(), 2);

    assert_eq!(worktrees[0].path, "/tmp/repo-main");
    assert_eq!(worktrees[0].branch.as_deref(), Some("main"));
    assert!(worktrees[0].is_main);
    assert!(!worktrees[0].is_current);
    assert!(!worktrees[0].is_detached);

    assert_eq!(worktrees[1].path, "/tmp/repo-wt");
    assert_eq!(worktrees[1].branch, None);
    assert!(!worktrees[1].is_main);
    assert!(worktrees[1].is_current);
    assert!(worktrees[1].is_detached);
    assert!(worktrees[1].is_locked);
    assert_eq!(worktrees[1].lock_reason.as_deref(), Some("reason with spaces"));
    assert!(worktrees[1].is_prunable);
    assert_eq!(
        worktrees[1].prunable_reason.as_deref(),
        Some("gitdir file points to non-existent location")
    );
}

#[test]
fn helpers_payloads_paths_and_askpass_guard() {
    let plain = GitErrorPayload::plain("oops");
    assert!(plain.contains("\"hasConflicts\":false"));
    let conflict = GitErrorPayload::conflict("boom", "rebase");
    assert!(conflict.contains("\"hasConflicts\":true"));
    assert!(conflict.contains("\"operation\":\"rebase\""));

    assert_eq!(bytes_to_string_lossy(b"hello".to_vec()), "hello");
    assert!(bytes_to_string_lossy(vec![0xff, 0xfe]).contains('\u{FFFD}'));

    let guard = AskPassGuard::new("user".to_string(), "tok".to_string()).unwrap();
    let script_path = guard.script_path.clone();
    assert!(script_path.exists());
    drop(guard);
    assert!(!script_path.exists());

    assert!(resolve_account_auth(None).unwrap().is_none());
    assert!(resolve_account_auth(Some("   ")).unwrap().is_none());

    let parsed = parse_git_config_regexp("user.name Alice\r\n\nflag.only\n");
    assert_eq!(
        parsed,
        vec![
            ("user.name".to_string(), "Alice".to_string()),
            ("flag.only".to_string(), String::new()),
        ]
    );

    let repo = init_temp_repo("main");
    assert!(resolve_safe_path(&repo, "/etc/passwd").is_err());
    assert!(resolve_safe_path(&repo, "../escape").is_err());
    assert_eq!(resolve_safe_path(&repo, "a/b.txt").unwrap(), repo.join("a/b.txt"));

    assert!(resolve_repo_root("/nonexistent/path/for/git_studio_test").is_err());
    let non_git = std::env::temp_dir().join(format!("git_studio_nongit_{}", Uuid::new_v4()));
    fs::create_dir_all(&non_git).unwrap();
    assert!(resolve_repo_root(non_git.to_str().unwrap()).is_err());
    let _ = fs::remove_dir_all(&non_git);

    let sub = repo.join("sub");
    fs::create_dir_all(&sub).unwrap();
    let resolved_root = resolve_repo_root(sub.to_str().unwrap()).unwrap();
    assert_eq!(
        fs::canonicalize(&resolved_root).unwrap(),
        fs::canonicalize(&repo).unwrap()
    );

    let (out, _) = run_git(
        &["rev-parse", "--is-inside-work-tree"],
        &repo,
        &GitRunOptions {
            skip_husky: true,
            git_editor_true: true,
            no_optional_locks: true,
            account_id: None,
        },
    )
    .unwrap();
    assert_eq!(out.trim(), "true");
    assert!(run_git(&["not-a-real-subcommand"], &repo, &GitRunOptions::default()).is_err());
    assert!(run_git_bounded(&repo, &["not-a-real-subcommand"], 1024).is_err());

    let creds = get_credentials_status(&repo, None).unwrap();
    assert_eq!(creds.user_name, "Test");
    assert_eq!(creds.user_email, "test@example.com");
    assert!(creds.bound_account.is_none());

    let _ = fs::remove_dir_all(&repo);
}

#[test]
fn extra_edge_cases_for_full_coverage() {
    let entries = vec![
        ("remote.pushonly.pushurl".to_string(), "https://example.com/p.git".to_string()),
        ("remote.pushonly.pushurl".to_string(), "https://example.com/p.git".to_string()),
        ("remote.dup.url".to_string(), "https://example.com/d.git".to_string()),
        ("remote.dup.url".to_string(), "https://example.com/d.git".to_string()),
    ];
    let (_, _, _, remotes) = parse_credentials_config(&entries);
    assert_eq!(remotes.len(), 2);

    let repo = init_temp_repo("main");
    let repo_str = repo.to_str().unwrap();

    assert_eq!(get_repo_settings(repo_str).unwrap().gitignore, "");
    let no_conflicts = get_conflict_files(&repo).unwrap();
    assert!(no_conflicts.operation.is_none());

    let big_content = "0123456789abcdef0123456789abcdef\n".repeat(70_000);
    commit_file(&repo, "big.txt", "small\n", "add big");
    fs::write(repo.join("big.txt"), &big_content).unwrap();
    let truncated_diff = get_diff(&repo, "big.txt", false, false).unwrap();
    assert!(truncated_diff.contains("Output truncated at 2 MiB"));
    discard_changes(&repo, "big.txt", false).unwrap();

    assert!(ensure_conflict_markers_cleared(&repo, "README.md").is_ok());

    let non_conflict_err = rebase_branch(&repo, "nonexistent-branch", "").unwrap_err();
    assert!(non_conflict_err.contains("\"hasConflicts\":false"));

    create_branch(&repo, "clean-rb", "", true).unwrap();
    commit_file(&repo, "rb_side.txt", "side\n", "rb side");
    switch_branch(&repo, "main").unwrap();
    commit_file(&repo, "rb_main.txt", "main\n", "rb main");
    switch_branch(&repo, "clean-rb").unwrap();
    rebase_branch(&repo, "main", "").unwrap();

    commit_file(&repo, "rb_conf.txt", "side\n", "rb conf side");
    switch_branch(&repo, "main").unwrap();
    commit_file(&repo, "rb_conf.txt", "main\n", "rb conf main");
    switch_branch(&repo, "clean-rb").unwrap();
    let _ = rebase_branch(&repo, "main", "");
    rebase_branch(&repo, "", "skip").unwrap();
    switch_branch(&repo, "main").unwrap();

    create_branch(&repo, "bin-side", "", true).unwrap();
    fs::write(repo.join("bin_conf.dat"), b"\x00\x01\x02side").unwrap();
    run_git(&["add", "bin_conf.dat"], &repo, &GitRunOptions::default()).unwrap();
    run_git(&["commit", "-m", "bin side"], &repo, &GitRunOptions::default()).unwrap();
    let bin_sha = run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default()).unwrap().0.trim().to_string();
    switch_branch(&repo, "main").unwrap();
    fs::write(repo.join("bin_conf.dat"), b"\x00\x01\x02main").unwrap();
    run_git(&["add", "bin_conf.dat"], &repo, &GitRunOptions::default()).unwrap();
    run_git(&["commit", "-m", "bin main"], &repo, &GitRunOptions::default()).unwrap();

    let _ = cherry_pick(&repo, &[bin_sha], "", "");
    let bin_conflicts = get_conflict_files(&repo).unwrap();
    assert!(bin_conflicts.conflicts.iter().any(|c| c.path == "bin_conf.dat" && c.binary));
    fs::remove_file(repo.join("bin_conf.dat")).unwrap();
    let missing_conflicts = get_conflict_files(&repo).unwrap();
    assert!(missing_conflicts.conflicts.iter().any(|c| c.path == "bin_conf.dat" && c.missing));
    resolve_conflict_file(&repo, "bin_conf.dat", "mark-resolved-allow-markers", "").unwrap();
    cherry_pick(&repo, &[], "", "abort").unwrap();

    resolve_conflict_file(&repo, "README.md", "mark-resolved", "").unwrap();

    commit_file(&repo, "sq1.txt", "1\n", "sq1");
    commit_file(&repo, "sq2.txt", "2\n", "sq2");
    squash_commits(&repo, 2, "squashed with skip_husky", true).unwrap();

    let head = run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default()).unwrap().0.trim().to_string();
    let wt = create_squash_workspace(&repo, &head).unwrap();
    assert!(wt.exists());
    {
        let _guard = WorktreeGuard::new(&repo, wt.clone());
    }
    assert!(!wt.exists());

    commit_file(
        &repo,
        "multi.rs",
        "fn needle_one() {}\n// 2\n// 3\n// 4\n// 5\n// 6\n// 7\n// 8\nfn needle_two() {}\n",
        "add multi.rs",
    );
    let multi_res = search_repo_code(repo_str, "needle_", true, false, None).unwrap();
    assert_eq!(multi_res.total_files, 1);
    assert_eq!(multi_res.files[0].blocks.len(), 2);

    let _ = fs::remove_dir_all(&repo);
}
