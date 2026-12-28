use crate::git::exec::set_executable_permissions;
use crate::git::{run_git, GitErrorPayload, GitRunOptions};
use std::fs;
use std::path::{Path, PathBuf};
use uuid::Uuid;

pub(super) fn init_temp_repo(default_branch: &str) -> PathBuf {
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

pub(super) fn add_test_commit(repo: &Path, message: &str) -> String {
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

pub(super) fn install_rejecting_commit_hook(repo: &Path) {
    let hook = repo.join(".git").join("hooks").join("pre-commit");
    fs::write(
        &hook,
        "#!/bin/sh\nprintf 'created by hook\\n' > hook-created.txt\nexit 1\n",
    )
    .unwrap();
    set_executable_permissions(&hook).unwrap();
}

pub(super) fn recovery_workspace(error: String) -> (String, PathBuf) {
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

pub(super) fn remove_recovery_workspace(repo: &Path, workspace: &Path) {
    run_git(
        &["worktree", "remove", "--force", workspace.to_str().unwrap()],
        repo,
        &GitRunOptions::default(),
    )
    .unwrap();
}

pub(super) fn create_merge_conflict(repo: &Path) {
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

pub(super) fn commit_file(repo: &Path, rel: &str, content: &str, msg: &str) -> String {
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
