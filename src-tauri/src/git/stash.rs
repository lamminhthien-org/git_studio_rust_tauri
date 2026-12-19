use super::exec::run_git_diff_bounded;
use super::{run_git, GitRunOptions};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StashInfo {
    pub r#ref: String,
    pub message: String,
    pub relative_date: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeInfo {
    pub path: String,
    pub head: String,
    pub branch: Option<String>,
    pub is_bare: bool,
    pub is_detached: bool,
    pub is_locked: bool,
    pub lock_reason: Option<String>,
    pub is_prunable: bool,
    pub prunable_reason: Option<String>,
    pub is_main: bool,
    pub is_current: bool,
}

pub fn parse_worktree_porcelain(stdout: &str, repo_root: &Path) -> Vec<WorktreeInfo> {
    let canonical_repo = std::fs::canonicalize(repo_root).ok();
    let repo_root_str = repo_root.to_string_lossy();
    let mut worktrees = Vec::new();

    for (idx, block) in stdout.split("\n\n").enumerate() {
        let block = block.trim();
        if block.is_empty() {
            continue;
        }
        let mut path = String::new();
        let mut head = String::new();
        let mut branch = None;
        let mut is_bare = false;
        let mut is_detached = false;
        let mut is_locked = false;
        let mut lock_reason = None;
        let mut is_prunable = false;
        let mut prunable_reason = None;

        for line in block.lines() {
            let line = line.trim();
            if let Some(p) = line.strip_prefix("worktree ") {
                path = p.to_string();
            } else if let Some(h) = line.strip_prefix("HEAD ") {
                head = h.to_string();
            } else if let Some(b) = line.strip_prefix("branch ") {
                let short = b.strip_prefix("refs/heads/").unwrap_or(b);
                branch = Some(short.to_string());
            } else if line == "bare" {
                is_bare = true;
            } else if line == "detached" {
                is_detached = true;
            } else if line == "locked" {
                is_locked = true;
            } else if let Some(reason) = line.strip_prefix("locked ") {
                is_locked = true;
                let r = reason.trim();
                if !r.is_empty() {
                    lock_reason = Some(r.to_string());
                }
            } else if line == "prunable" {
                is_prunable = true;
            } else if let Some(reason) = line.strip_prefix("prunable ") {
                is_prunable = true;
                let r = reason.trim();
                if !r.is_empty() {
                    prunable_reason = Some(r.to_string());
                }
            }
        }

        if path.is_empty() {
            continue;
        }

        let is_current = match (&canonical_repo, std::fs::canonicalize(&path).ok()) {
            (Some(a), Some(b)) => a == &b,
            _ => path == repo_root_str.as_ref(),
        };

        worktrees.push(WorktreeInfo {
            path,
            head,
            branch,
            is_bare,
            is_detached,
            is_locked,
            lock_reason,
            is_prunable,
            prunable_reason,
            is_main: idx == 0,
            is_current,
        });
    }

    worktrees
}

pub fn list_worktrees(repo_root: &Path) -> Result<Vec<WorktreeInfo>, String> {
    let (stdout, _) = run_git(
        &["worktree", "list", "--porcelain"],
        repo_root,
        &GitRunOptions::default(),
    )?;
    Ok(parse_worktree_porcelain(&stdout, repo_root))
}

pub fn add_worktree(
    repo_root: &Path,
    path: &str,
    branch: &str,
    create_branch: bool,
) -> Result<(), String> {
    let path = path.trim();
    let branch = branch.trim();
    if path.is_empty() {
        return Err("Worktree path is required".to_string());
    }
    let mut args: Vec<&str> = vec!["worktree", "add"];
    if create_branch {
        if branch.is_empty() {
            return Err("Branch name is required".to_string());
        }
        args.extend(["-b", branch, path]);
    } else {
        args.push(path);
        if !branch.is_empty() {
            args.push(branch);
        }
    }
    run_git(&args, repo_root, &GitRunOptions::default())?;
    Ok(())
}

pub fn rename_worktree_branch(repo_root: &Path, old: &str, new: &str) -> Result<(), String> {
    let new = new.trim();
    if new.is_empty() {
        return Err("New branch name is required".to_string());
    }
    run_git(
        &["branch", "-m", old, new],
        repo_root,
        &GitRunOptions::default(),
    )?;
    Ok(())
}

pub fn move_worktree(repo_root: &Path, path: &str, new_path: &str) -> Result<(), String> {
    if new_path.trim().is_empty() {
        return Err("New path is required".to_string());
    }
    run_git(
        &["worktree", "move", path, new_path.trim()],
        repo_root,
        &GitRunOptions::default(),
    )?;
    Ok(())
}

pub fn lock_worktree(
    repo_root: &Path,
    path: &str,
    lock: bool,
    reason: &str,
) -> Result<(), String> {
    let reason = reason.trim();
    let mut args: Vec<&str> = vec!["worktree", if lock { "lock" } else { "unlock" }];
    if lock && !reason.is_empty() {
        args.extend(["--reason", reason]);
    }
    args.push(path);
    run_git(&args, repo_root, &GitRunOptions::default())?;
    Ok(())
}

pub fn remove_worktree(repo_root: &Path, path: &str, force: bool) -> Result<(), String> {
    let mut args: Vec<&str> = vec!["worktree", "remove"];
    if force {
        args.push("--force");
    }
    args.push(path);
    run_git(&args, repo_root, &GitRunOptions::default())?;
    Ok(())
}

pub fn list_stashes(repo_root: &Path) -> Result<Vec<StashInfo>, String> {
    let (stdout, _) = run_git(
        &["stash", "list", "--format=%gd%x1f%gs%x1f%ar%x1e"],
        repo_root,
        &GitRunOptions::default(),
    )?;
    let stashes = stdout
        .split('\x1e')
        .map(|r| r.trim())
        .filter(|r| !r.is_empty())
        .map(|rec| {
            let parts: Vec<&str> = rec.split('\x1f').collect();
            StashInfo {
                r#ref: parts.first().copied().unwrap_or("").to_string(),
                message: parts.get(1).copied().unwrap_or("").to_string(),
                relative_date: parts.get(2).copied().unwrap_or("").to_string(),
            }
        })
        .collect();
    Ok(stashes)
}

pub(super) fn validate_stash_ref(stash_ref: &str) -> Result<(), String> {
    if let Some(inner) = stash_ref
        .strip_prefix("stash@{")
        .and_then(|s| s.strip_suffix('}'))
    {
        if !inner.is_empty() && inner.chars().all(|c| c.is_ascii_digit()) {
            return Ok(());
        }
    }
    Err("Invalid stash reference.".to_string())
}

pub fn get_stash_diff(repo_root: &Path, stash_ref: &str) -> Result<String, String> {
    validate_stash_ref(stash_ref)?;
    run_git_diff_bounded(repo_root, &["stash", "show", "-p", stash_ref])
}

pub fn stash_action(
    repo_root: &Path,
    action: &str,
    stash_ref: &str,
    message: &str,
    include_untracked: bool,
    include_all: bool,
) -> Result<String, String> {
    if action == "push" {
        let mut args = vec!["stash", "push"];
        if include_all {
            args.push("-a");
        } else if include_untracked {
            args.push("-u");
        }
        let clean_msg = message.trim();
        if !clean_msg.is_empty() {
            args.push("-m");
            args.push(clean_msg);
        }
        let (stdout, _) = run_git(&args, repo_root, &GitRunOptions::default())?;
        return Ok(stdout.trim().to_string());
    }
    validate_stash_ref(stash_ref)?;
    if action == "rename" {
        let clean_msg = message.trim();
        if clean_msg.is_empty() {
            return Err("Stash name cannot be empty.".to_string());
        }
        let (sha_out, _) = run_git(
            &["rev-parse", "--verify", stash_ref],
            repo_root,
            &GitRunOptions::default(),
        )?;
        let sha = sha_out.trim();
        if sha.is_empty() {
            return Err("Could not resolve stash commit.".to_string());
        }
        run_git(&["stash", "drop", stash_ref], repo_root, &GitRunOptions::default())?;
        let (stdout, _) = run_git(
            &["stash", "store", "-m", clean_msg, sha],
            repo_root,
            &GitRunOptions::default(),
        )?;
        return Ok(stdout.trim().to_string());
    }
    if !matches!(action, "apply" | "pop" | "drop") {
        return Err("Unsupported stash action.".to_string());
    }
    let (stdout, _) = run_git(&["stash", action, stash_ref], repo_root, &GitRunOptions::default())?;
    Ok(stdout.trim().to_string())
}

