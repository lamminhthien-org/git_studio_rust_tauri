use super::query::{local_branch_exists, resolve_default_branch};
use super::DeleteBranchResult;
use crate::git::{run_git, GitRunOptions};
use std::path::Path;

pub fn create_branch(
    repo_root: &Path,
    name: &str,
    start_point: &str,
    checkout: bool,
) -> Result<String, String> {
    let clean = name.trim();
    if clean.is_empty()
        || clean.contains("..")
        || clean.chars().any(|c| c.is_whitespace() || "~^:?*[\\".contains(c))
    {
        return Err("Invalid branch name.".to_string());
    }
    let mut args = if checkout {
        vec!["checkout", "-b", clean]
    } else {
        vec!["branch", clean]
    };
    let sp = start_point.trim();
    if !sp.is_empty() {
        args.push(sp);
    }
    run_git(&args, repo_root, &GitRunOptions::default())?;
    Ok(clean.to_string())
}

pub fn switch_branch(repo_root: &Path, name: &str) -> Result<String, String> {
    let clean = name.trim();
    if clean.is_empty() {
        return Err("Missing branch name.".to_string());
    }
    let is_remote = !local_branch_exists(repo_root, clean)
        && run_git(
            &["show-ref", "--verify", "--quiet", &format!("refs/remotes/{clean}")],
            repo_root,
            &GitRunOptions::default(),
        )
        .is_ok();
    if is_remote {
        let local_name = clean.split_once('/').map(|(_, b)| b).unwrap_or(clean);
        if local_branch_exists(repo_root, local_name) {
            run_git(&["checkout", local_name], repo_root, &GitRunOptions::default())?;
        } else {
            run_git(
                &["checkout", "-b", local_name, "--track", clean],
                repo_root,
                &GitRunOptions::default(),
            )?;
        }
        return Ok(local_name.to_string());
    }
    run_git(&["checkout", clean], repo_root, &GitRunOptions::default())?;
    Ok(clean.to_string())
}

pub fn delete_branch(
    repo_root: &Path,
    name: &str,
    force: bool,
) -> Result<DeleteBranchResult, String> {
    let clean = name.trim();
    if clean.is_empty() {
        return Err("Missing branch name.".to_string());
    }
    if !local_branch_exists(repo_root, clean) {
        return Err(format!("Branch \"{clean}\" does not exist locally."));
    }

    let current = run_git(
        &["symbolic-ref", "--quiet", "--short", "HEAD"],
        repo_root,
        &GitRunOptions::default(),
    )
    .map(|(out, _)| out.trim().to_string())
    .unwrap_or_default();

    let mut switched_to: Option<String> = None;
    if current == clean {
        let fallback = resolve_default_branch(repo_root, clean, None, None)?;
        run_git(&["checkout", &fallback], repo_root, &GitRunOptions::default())?;
        switched_to = Some(fallback);
    }

    let delete_flag = if force { "-D" } else { "-d" };
    if let Err(err) = run_git(
        &["branch", delete_flag, clean],
        repo_root,
        &GitRunOptions::default(),
    ) {
        if switched_to.is_some() {
            let _ = run_git(&["checkout", clean], repo_root, &GitRunOptions::default());
        }
        return Err(err);
    }

    let current_branch = switched_to.unwrap_or(current);
    Ok(DeleteBranchResult {
        deleted_branch: clean.to_string(),
        current_branch,
    })
}

pub fn rename_branch(
    repo_root: &Path,
    old_name: &str,
    new_name: &str,
) -> Result<String, String> {
    let old_clean = old_name.trim();
    let new_clean = new_name.trim();
    if old_clean.is_empty() {
        return Err("Missing current branch name.".to_string());
    }
    if new_clean.is_empty() {
        return Err("Missing new branch name.".to_string());
    }
    if old_clean == new_clean {
        return Err("New branch name must be different from the current name.".to_string());
    }
    if !local_branch_exists(repo_root, old_clean) {
        return Err(format!("Branch \"{old_clean}\" does not exist locally."));
    }
    if local_branch_exists(repo_root, new_clean) {
        return Err(format!("Branch \"{new_clean}\" already exists."));
    }

    run_git(
        &["branch", "-m", old_clean, new_clean],
        repo_root,
        &GitRunOptions::default(),
    )?;

    Ok(new_clean.to_string())
}
