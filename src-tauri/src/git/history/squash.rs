use crate::git::{run_git, GitRunOptions};
use std::path::{Path, PathBuf};
use uuid::Uuid;

pub fn squash_commits(
    repo_root: &Path,
    count: u32,
    message: &str,
    skip_husky: bool,
) -> Result<String, String> {
    if !(2..=100).contains(&count) {
        return Err("Squash count must be between 2 and 100.".to_string());
    }
    let clean_msg = message.trim();
    if clean_msg.is_empty() {
        return Err("New commit message is required for squash.".to_string());
    }
    let (porcelain, _) = run_git(
        &["status", "--porcelain"],
        repo_root,
        &GitRunOptions {
            no_optional_locks: true,
            ..Default::default()
        },
    )?;
    if !porcelain.trim().is_empty() {
        return Err(
            "Working tree has uncommitted changes. Please commit or stash them before squashing."
                .to_string(),
        );
    }

    let (head_out, _) = run_git(&["rev-parse", "HEAD"], repo_root, &GitRunOptions::default())?;
    let original_head = head_out.trim().to_string();
    let (ref_out, _) = run_git(
        &["rev-parse", "--symbolic-full-name", "HEAD"],
        repo_root,
        &GitRunOptions::default(),
    )?;
    let head_ref = ref_out.trim().to_string();
    let workspace = create_squash_workspace(repo_root, &original_head)?;
    let recovery_path = workspace.to_string_lossy().to_string();

    let squash_result = (|| {
        let target = format!("HEAD~{count}");
        run_git(
            &["reset", "--soft", &target],
            &workspace,
            &GitRunOptions::default(),
        )?;
        create_squash_commit(&workspace, clean_msg, "", skip_husky)
    })();

    let output = match squash_result {
        Ok(output) => output,
        Err(error) => {
            return Err(format!(
                "{error}\nThe squash did not update the original branch. The recovery workspace was retained at: {recovery_path}"
            ));
        }
    };

    finish_squash_workspace(repo_root, &workspace, &head_ref, &original_head, &output)
}

pub(super) fn create_squash_commit(
    repo_root: &Path,
    message: &str,
    description: &str,
    skip_husky: bool,
) -> Result<String, String> {
    let mut args = vec!["commit", "-m", message];
    if !description.trim().is_empty() {
        args.push("-m");
        args.push(description.trim());
    }
    if skip_husky {
        args.push("--no-verify");
    }
    let (stdout, _) = run_git(
        &args,
        repo_root,
        &GitRunOptions {
            skip_husky,
            ..Default::default()
        },
    )?;
    Ok(stdout.trim().to_string())
}

pub(in crate::git) fn create_squash_workspace(
    repo_root: &Path,
    head: &str,
) -> Result<PathBuf, String> {
    let workspace = std::env::temp_dir().join(format!("git-studio-squash-{}", Uuid::new_v4()));
    let workspace_arg = workspace
        .to_str()
        .ok_or_else(|| "Temporary squash workspace path is not valid UTF-8.".to_string())?;
    run_git(
        &["worktree", "add", "--detach", workspace_arg, head],
        repo_root,
        &GitRunOptions::default(),
    )?;
    Ok(workspace)
}

pub(super) fn finish_squash_workspace(
    repo_root: &Path,
    workspace: &Path,
    head_ref: &str,
    original_head: &str,
    commit_output: &str,
) -> Result<String, String> {
    let (new_head, _) = run_git(&["rev-parse", "HEAD"], workspace, &GitRunOptions::default())
        .map_err(|error| {
            format!(
                "{error}\nThe squash did not update the original branch. The recovery workspace was retained at: {}",
                workspace.display()
            )
        })?;
    let new_head = new_head.trim();
    run_git(
        &["update-ref", head_ref, new_head, original_head],
        repo_root,
        &GitRunOptions::default(),
    )
    .map_err(|error| {
        format!(
            "Squash completed in the recovery workspace, but the original branch changed concurrently and was not updated: {error}\nRecovery workspace retained at: {}",
            workspace.display()
        )
    })?;

    let workspace_arg = workspace.to_string_lossy().to_string();
    match run_git(
        &["worktree", "remove", &workspace_arg],
        repo_root,
        &GitRunOptions::default(),
    ) {
        Ok(_) => Ok(commit_output.to_string()),
        Err(error) => Ok(format!(
            "{commit_output}\nSquash succeeded, but the recovery workspace could not be removed: {error}\nInspect or remove it at: {}",
            workspace.display()
        )),
    }
}
