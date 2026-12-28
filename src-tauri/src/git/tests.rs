use super::*;
use super::exec::{
    bytes_to_string_lossy, get_git_dir, parse_git_config_regexp, resolve_account_auth,
    resolve_safe_path, set_executable_permissions, AskPassGuard, WorktreeGuard,
    MAX_MULTI_COMMIT_SHAS,
};
use super::history::{create_squash_workspace, ensure_conflict_markers_cleared};
use super::remote::{initialize_repository, parse_credentials_config};
use super::search::{detect_language_from_path, encode_base64, media_mime_for_path, parse_grep_line};
use super::stash::validate_stash_ref;
use std::path::{Path, PathBuf};
use uuid::Uuid;
use std::fs;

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

    run_git(
        &["fetch", "upstream"],
        &repo,
        &GitRunOptions::default(),
    )
    .unwrap();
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

fn init_temp_repo(default_branch: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("git_studio_test_{}", Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    run_git(&["init", "-b", default_branch], &dir, &GitRunOptions::default()).unwrap();
    run_git(&["config", "user.name", "Test"], &dir, &GitRunOptions::default()).unwrap();
    run_git(&["config", "user.email", "test@example.com"], &dir, &GitRunOptions::default()).unwrap();
    fs::write(dir.join("README.md"), "hello\n").unwrap();
    run_git(&["add", "README.md"], &dir, &GitRunOptions::default()).unwrap();
    run_git(&["commit", "-m", "initial"], &dir, &GitRunOptions::default()).unwrap();
    dir
}

fn add_test_commit(repo: &Path, message: &str) -> String {
    let path = repo.join("README.md");
    let mut content = fs::read_to_string(&path).unwrap();
    content.push_str(message);
    content.push('\n');
    fs::write(path, content).unwrap();
    run_git(&["add", "README.md"], repo, &GitRunOptions::default()).unwrap();
    run_git(&["commit", "-m", message], repo, &GitRunOptions::default()).unwrap();
    run_git(&["rev-parse", "HEAD"], repo, &GitRunOptions::default())
        .unwrap()
        .0
        .trim()
        .to_string()
}

fn install_rejecting_commit_hook(repo: &Path) {
    let hook = repo.join(".git").join("hooks").join("pre-commit");
    fs::write(
        &hook,
        "#!/bin/sh\nprintf 'created by hook\\n' > hook-created.txt\nexit 1\n",
    )
    .unwrap();
    set_executable_permissions(&hook).unwrap();
}

fn recovery_workspace(error: String) -> (String, PathBuf) {
    let message = serde_json::from_str::<GitErrorPayload>(&error)
        .map(|payload| payload.message)
        .unwrap_or(error);
    let marker = "recovery workspace was retained at: ";
    let path = message
        .lines()
        .find_map(|line| line.split_once(marker).map(|(_, path)| PathBuf::from(path)))
        .unwrap_or_else(|| panic!("error should identify the retained recovery workspace: {message}"));
    (message, path)
}

fn remove_recovery_workspace(repo: &Path, workspace: &Path) {
    run_git(
        &["worktree", "remove", "--force", workspace.to_str().unwrap()],
        repo,
        &GitRunOptions::default(),
    )
    .unwrap();
}

fn create_merge_conflict(repo: &Path) {
    run_git(&["checkout", "-b", "incoming"], repo, &GitRunOptions::default()).unwrap();
    fs::write(repo.join("README.md"), "incoming\n").unwrap();
    run_git(&["add", "README.md"], repo, &GitRunOptions::default()).unwrap();
    run_git(&["commit", "-m", "incoming"], repo, &GitRunOptions::default()).unwrap();
    run_git(&["checkout", "main"], repo, &GitRunOptions::default()).unwrap();
    fs::write(repo.join("README.md"), "current\n").unwrap();
    run_git(&["add", "README.md"], repo, &GitRunOptions::default()).unwrap();
    run_git(&["commit", "-m", "current"], repo, &GitRunOptions::default()).unwrap();
    assert!(run_git(&["merge", "incoming"], repo, &GitRunOptions::default()).is_err());
}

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
fn run_git_bounded_truncates_large_output_and_reaps_child() {
    let repo = init_temp_repo("main");
    // Write a tracked file with > 4 KiB of lines so `git diff` easily exceeds a small cap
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

fn commit_file(repo: &Path, rel: &str, content: &str, msg: &str) -> String {
    let full = repo.join(rel);
    if let Some(parent) = full.parent() {
        fs::create_dir_all(parent).unwrap();
    }
    fs::write(&full, content).unwrap();
    run_git(&["add", rel], repo, &GitRunOptions::default()).unwrap();
    run_git(&["commit", "-m", msg], repo, &GitRunOptions::default()).unwrap();
    run_git(&["rev-parse", "HEAD"], repo, &GitRunOptions::default())
        .unwrap()
        .0
        .trim()
        .to_string()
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

    // run_git with skip_husky and git_editor_true and error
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

    // credentials status
    let creds = get_credentials_status(&repo, None).unwrap();
    assert_eq!(creds.user_name, "Test");
    assert_eq!(creds.user_email, "test@example.com");
    assert!(creds.bound_account.is_none());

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
    assert!(status.staged.iter().any(|f| f.path == "b_renamed.txt" && f.orig_path.as_deref() == Some("b.txt")));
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
    assert!(!resolve_default_branch(&repo, "custom-main", Some(&all_branches.local), None).unwrap().is_empty());
    assert!(!resolve_default_branch(&repo, "custom-main", None, None).unwrap().is_empty());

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
    // If another conflict or clean, abort if still in progress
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
    let amended = get_commit_message(&repo, &run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default()).unwrap().0.trim()).unwrap();
    assert_eq!(amended.subject, "amended subject");
    assert_eq!(amended.body, "amended body");

    // Undo root commit (no parent)
    let undone_root = undo_commit(&repo).unwrap();
    assert_eq!(undone_root.subject, "amended subject");
    // Re-commit
    run_git(&["commit", "-m", "recommit root"], &repo, &GitRunOptions::default()).unwrap();
    let r1 = run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default()).unwrap().0.trim().to_string();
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
    let s1 = run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default()).unwrap().0.trim().to_string();
    let s2 = commit_file(&repo, "s2.txt", "s2\n", "s2");
    let s3 = commit_file(&repo, "s3.txt", "s3\n", "s3");
    let _s4 = commit_file(&repo, "s4.txt", "s4\n", "s4");
    squash_selected_commits(&repo, &[s1, s2], "squashed middle", "with desc", true).unwrap();
    let _ = s3;

    // Root squash via general path (rebase -i --root)
    let repo2 = init_temp_repo("main");
    let a1 = run_git(&["rev-parse", "HEAD"], &repo2, &GitRunOptions::default()).unwrap().0.trim().to_string();
    let a2 = commit_file(&repo2, "a2.txt", "a2\n", "a2");
    let _a3 = commit_file(&repo2, "a3.txt", "a3\n", "a3");
    squash_selected_commits(&repo2, &[a1, a2], "squashed root", "", false).unwrap();
    assert_eq!(get_commits(&repo2, "main", 10).unwrap().len(), 2);

    let _ = fs::remove_dir_all(&repo);
    let _ = fs::remove_dir_all(&repo2);
}

#[test]
fn repo_settings_media_preview_and_search() {
    let repo = init_temp_repo("main");
    let repo_str = repo.to_str().unwrap();

    // Repo settings: add origin, set-url origin, remove origin, gitignore, user.name/email
    save_repo_settings(repo_str, "https://example.com/a.git", "target/\n", "Alice", "alice@example.com").unwrap();
    let settings = get_repo_settings(repo_str).unwrap();
    assert_eq!(settings.remote_url, "https://example.com/a.git");
    assert_eq!(settings.gitignore, "target/\n");
    assert_eq!(settings.git_user_name, "Alice");
    assert_eq!(settings.git_user_email, "alice@example.com");

    save_repo_settings(repo_str, "https://example.com/b.git", "", "", "").unwrap();
    assert_eq!(get_repo_settings(repo_str).unwrap().remote_url, "https://example.com/b.git");
    save_repo_settings(repo_str, "", "", "", "").unwrap();
    assert_eq!(get_repo_settings(repo_str).unwrap().remote_url, "");

    // get_global_git_config (read-only)
    let _ = get_global_git_config();

    // clone_repository validation
    assert!(clone_repository("", repo_str, "", None, false).is_err());
    assert!(clone_repository("https://example.com/r.git", "/nonexistent/dir/xyz", "", None, false).is_err());
    let existing_sub = repo.join("existing");
    fs::create_dir_all(&existing_sub).unwrap();
    assert!(clone_repository("https://example.com/existing.git", repo_str, "", None, false).is_err());

    // media_mime_for_path
    for (ext, expected_type) in [
        ("a.png", "image"), ("a.jpg", "image"), ("a.jpeg", "image"), ("a.gif", "image"),
        ("a.webp", "image"), ("a.svg", "image"), ("a.bmp", "image"), ("a.ico", "image"),
        ("a.avif", "image"), ("a.mp4", "video"), ("a.m4v", "video"), ("a.webm", "video"),
        ("a.mov", "video"), ("a.ogv", "video"), ("a.mp3", "audio"), ("a.wav", "audio"),
        ("a.ogg", "audio"), ("a.opus", "audio"), ("a.flac", "audio"), ("a.aac", "audio"),
        ("a.m4a", "audio"),
    ] {
        assert_eq!(media_mime_for_path(ext).unwrap().0, expected_type);
    }
    assert!(media_mime_for_path("a.txt").is_none());
    assert!(media_mime_for_path("noext").is_none());

    // encode_base64
    assert_eq!(encode_base64(b""), "");
    assert_eq!(encode_base64(b"f"), "Zg==");
    assert_eq!(encode_base64(b"fo"), "Zm8=");
    assert_eq!(encode_base64(b"foo"), "Zm9v");

    // read_media_preview
    commit_file(&repo, "img.png", "PNGDATA", "add png");
    let preview = read_media_preview(&repo, "img.png", None).unwrap();
    assert_eq!(preview.media_type, "image");
    assert!(preview.data_url.starts_with("data:image/png;base64,"));
    let rev_preview = read_media_preview(&repo, "img.png", Some("HEAD")).unwrap();
    assert_eq!(rev_preview.size_bytes, 7);
    assert!(read_media_preview(&repo, "img.png", Some("nonexistent")).is_err());
    assert!(read_media_preview(&repo, "file.txt", None).is_err());
    assert!(read_media_preview(&repo, "/abs/img.png", None).is_err());
    assert!(read_media_preview(&repo, "../img.png", None).is_err());
    assert!(read_media_preview(&repo, "missing.png", None).is_err());

    // detect_language_from_path
    for (p, lang) in [
        ("a.rs", "Rust"), ("a.ts", "TypeScript"), ("a.js", "JavaScript"), ("a.md", "Markdown"),
        ("a.html", "HTML"), ("a.css", "CSS"), ("a.json", "JSON"), ("a.py", "Python"),
        ("a.go", "Go"), ("a.yml", "YAML"), ("a.toml", "TOML"), ("a.sh", "Shell"),
        ("a.sql", "SQL"), ("a.swift", "Swift"), ("a.kt", "Kotlin"), ("a.java", "Java"),
        ("a.c", "C"), ("a.cpp", "C++"), ("a.rb", "Ruby"), ("a.php", "PHP"),
        ("a.xml", "XML"), ("a.unknown", "Other"),
    ] {
        assert_eq!(detect_language_from_path(p), lang);
    }

    // search_repo_files & search_repo_code
    commit_file(&repo, "src/lib.rs", "fn alpha() {}\n// line2\n// line3\n// line4\n// line5\nfn alpha_two() {}\n", "add lib.rs");
    commit_file(&repo, "src/app.ts", "export const Alpha = 1;\n", "add app.ts");

    let files_all = search_repo_files(repo_str, "", Some(1)).unwrap();
    assert_eq!(files_all.files.len(), 1);
    assert!(files_all.truncated);
    let files_rs = search_repo_files(repo_str, "lib.rs", None).unwrap();
    assert_eq!(files_rs.total_count, 1);
    assert_eq!(files_rs.files[0].language, "Rust");

    // parse_grep_line
    assert_eq!(parse_grep_line("a.rs:10:hello"), Some(("a.rs", 10, "hello", true)));
    assert_eq!(parse_grep_line("a.rs-11-world"), Some(("a.rs", 11, "world", false)));
    assert_eq!(parse_grep_line("not a grep line"), None);

    // search_repo_code
    assert_eq!(search_repo_code(repo_str, "   ", false, false, None).unwrap().total_matches, 0);
    assert_eq!(search_repo_code(repo_str, "no_such_symbol_xyz", false, false, None).unwrap().total_matches, 0);
    let code_ci = search_repo_code(repo_str, "alpha", false, false, Some(1)).unwrap();
    assert!(code_ci.truncated);
    assert_eq!(code_ci.total_files, 1);

    let code_cs_regex = search_repo_code(repo_str, "alpha(_two)?", true, true, None).unwrap();
    assert_eq!(code_cs_regex.total_files, 1);
    assert_eq!(code_cs_regex.total_matches, 2);
    assert!(code_cs_regex.files[0].blocks.len() >= 1);

    // Invalid regex error
    assert!(search_repo_code(repo_str, "[invalid", true, true, None).is_err());

    let _ = fs::remove_dir_all(&repo);
}

#[test]
fn extra_edge_cases_for_full_coverage() {
    // parse_credentials_config: pushurl-only remote + duplicate url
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

    // get_repo_settings without .gitignore
    assert_eq!(get_repo_settings(repo_str).unwrap().gitignore, "");

    // get_conflict_files when no operation is in progress
    let no_conflicts = get_conflict_files(&repo).unwrap();
    assert!(no_conflicts.operation.is_none());

    // run_git_diff_bounded truncation (> 2 MiB diff)
    let big_content = "0123456789abcdef0123456789abcdef\n".repeat(70_000);
    commit_file(&repo, "big.txt", "small\n", "add big");
    fs::write(repo.join("big.txt"), &big_content).unwrap();
    let truncated_diff = get_diff(&repo, "big.txt", false, false).unwrap();
    assert!(truncated_diff.contains("Output truncated at 2 MiB"));
    discard_changes(&repo, "big.txt", false).unwrap();

    // ensure_conflict_markers_cleared on clean file
    assert!(ensure_conflict_markers_cleared(&repo, "README.md").is_ok());

    // wrap_conflict_err with no conflict (plain error)
    let non_conflict_err = rebase_branch(&repo, "nonexistent-branch", "").unwrap_err();
    assert!(non_conflict_err.contains("\"hasConflicts\":false"));

    // Clean rebase + skip rebase
    create_branch(&repo, "clean-rb", "", true).unwrap();
    commit_file(&repo, "rb_side.txt", "side\n", "rb side");
    switch_branch(&repo, "main").unwrap();
    commit_file(&repo, "rb_main.txt", "main\n", "rb main");
    switch_branch(&repo, "clean-rb").unwrap();
    rebase_branch(&repo, "main", "").unwrap();

    // Rebase conflict -> skip
    commit_file(&repo, "rb_conf.txt", "side\n", "rb conf side");
    switch_branch(&repo, "main").unwrap();
    commit_file(&repo, "rb_conf.txt", "main\n", "rb conf main");
    switch_branch(&repo, "clean-rb").unwrap();
    let _ = rebase_branch(&repo, "main", "");
    rebase_branch(&repo, "", "skip").unwrap();
    switch_branch(&repo, "main").unwrap();

    // Binary conflict + missing conflicted file + mark-resolved / mark-resolved-allow-markers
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
    // Delete conflicted file to hit `missing = true`
    fs::remove_file(repo.join("bin_conf.dat")).unwrap();
    let missing_conflicts = get_conflict_files(&repo).unwrap();
    assert!(missing_conflicts.conflicts.iter().any(|c| c.path == "bin_conf.dat" && c.missing));
    resolve_conflict_file(&repo, "bin_conf.dat", "mark-resolved-allow-markers", "").unwrap();
    cherry_pick(&repo, &[], "", "abort").unwrap();

    // mark-resolved on clean file
    resolve_conflict_file(&repo, "README.md", "mark-resolved", "").unwrap();

    // squash_commits with skip_husky = true
    commit_file(&repo, "sq1.txt", "1\n", "sq1");
    commit_file(&repo, "sq2.txt", "2\n", "sq2");
    squash_commits(&repo, 2, "squashed with skip_husky", true).unwrap();

    // WorktreeGuard::drop when armed == true
    let head = run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default()).unwrap().0.trim().to_string();
    let wt = create_squash_workspace(&repo, &head).unwrap();
    assert!(wt.exists());
    {
        let _guard = WorktreeGuard::new(&repo, wt.clone());
    }
    assert!(!wt.exists());

    // search_repo_code with 2 separate blocks in the same file (triggers `--` separator and existing file append)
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

#[test]
fn read_file_lines_working_tree_and_rev() {
    let repo = init_temp_repo("read-lines");
    let content = (1..=30).map(|i| format!("line {i}")).collect::<Vec<_>>().join("\n") + "\n";
    commit_file(&repo, "sample.txt", &content, "add sample");

    let res = read_file_lines(&repo, "sample.txt", None, 5, 10).unwrap();
    assert_eq!(res.start_line, 5);
    assert_eq!(res.end_line, 10);
    assert_eq!(res.total_lines, 30);
    assert_eq!(res.lines.len(), 6);
    assert_eq!(res.lines[0], "line 5");
    assert_eq!(res.lines[5], "line 10");

    let eof = read_file_lines(&repo, "sample.txt", None, 25, 50).unwrap();
    assert_eq!(eof.start_line, 25);
    assert_eq!(eof.end_line, 30);
    assert_eq!(eof.lines.len(), 6);

    let rev_res = read_file_lines(&repo, "sample.txt", Some("HEAD"), 1, 3).unwrap();
    assert_eq!(rev_res.lines, vec!["line 1", "line 2", "line 3"]);

    assert!(read_file_lines(&repo, "../sample.txt", None, 1, 5).is_err());

    let _ = fs::remove_dir_all(&repo);
}
