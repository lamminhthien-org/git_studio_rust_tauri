use super::wrap_conflict_err;
use crate::git::exec::validate_sha;
use crate::git::{get_status, run_git, GitErrorPayload, GitRunOptions};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CherryPickResult {
    pub count: usize,
    pub target_branch: String,
    pub output: String,
}

pub fn cherry_pick(
    repo_root: &Path,
    shas: &[String],
    target_branch: &str,
    action: &str,
) -> Result<CherryPickResult, String> {
    let opts = GitRunOptions {
        git_editor_true: true,
        ..Default::default()
    };

    if action == "continue" {
        let (stdout, _) = run_git(&["cherry-pick", "--continue"], repo_root, &opts)
            .map_err(|e| wrap_conflict_err(e, repo_root, "cherry-pick"))?;
        return Ok(CherryPickResult {
            count: 0,
            target_branch: String::new(),
            output: stdout.trim().to_string(),
        });
    }
    if action == "skip" {
        let (stdout, _) = run_git(&["cherry-pick", "--skip"], repo_root, &opts)
            .map_err(|e| wrap_conflict_err(e, repo_root, "cherry-pick"))?;
        return Ok(CherryPickResult {
            count: 0,
            target_branch: String::new(),
            output: stdout.trim().to_string(),
        });
    }
    if action == "abort" {
        let (stdout, _) =
            run_git(&["cherry-pick", "--abort"], repo_root, &GitRunOptions::default())
                .map_err(GitErrorPayload::plain)?;
        return Ok(CherryPickResult {
            count: 0,
            target_branch: String::new(),
            output: stdout.trim().to_string(),
        });
    }

    let clean_shas: Vec<String> = shas
        .iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    if clean_shas.is_empty()
        || clean_shas
            .iter()
            .any(|s| s.len() < 4 || s.len() > 40 || !s.chars().all(|c| c.is_ascii_hexdigit()))
    {
        return Err(GitErrorPayload::plain("Invalid commit SHA for cherry-pick."));
    }

    let clean_target = target_branch.trim();
    if !clean_target.is_empty() {
        let status = get_status(repo_root).map_err(GitErrorPayload::plain)?;
        if status.branch != clean_target {
            run_git(&["checkout", clean_target], repo_root, &GitRunOptions::default())
                .map_err(GitErrorPayload::plain)?;
        }
    }

    let mut args = vec!["cherry-pick"];
    for s in &clean_shas {
        args.push(s.as_str());
    }
    let (stdout, _) = run_git(&args, repo_root, &opts)
        .map_err(|e| wrap_conflict_err(e, repo_root, "cherry-pick"))?;

    Ok(CherryPickResult {
        count: clean_shas.len(),
        target_branch: clean_target.to_string(),
        output: stdout.trim().to_string(),
    })
}

pub fn rebase_branch(
    repo_root: &Path,
    target_branch: &str,
    action: &str,
) -> Result<String, String> {
    let opts = GitRunOptions {
        git_editor_true: true,
        ..Default::default()
    };
    if action == "continue" {
        let (stdout, _) = run_git(&["rebase", "--continue"], repo_root, &opts)
            .map_err(|e| wrap_conflict_err(e, repo_root, "rebase"))?;
        return Ok(stdout.trim().to_string());
    }
    if action == "skip" {
        let (stdout, _) = run_git(&["rebase", "--skip"], repo_root, &opts)
            .map_err(|e| wrap_conflict_err(e, repo_root, "rebase"))?;
        return Ok(stdout.trim().to_string());
    }
    if action == "abort" {
        let (stdout, _) = run_git(&["rebase", "--abort"], repo_root, &GitRunOptions::default())
            .map_err(GitErrorPayload::plain)?;
        return Ok(stdout.trim().to_string());
    }
    let clean_target = target_branch.trim();
    if clean_target.is_empty() {
        return Err(GitErrorPayload::plain("Target branch is required for rebase."));
    }
    let (stdout, _) = run_git(&["rebase", clean_target], repo_root, &opts)
        .map_err(|e| wrap_conflict_err(e, repo_root, "rebase"))?;
    Ok(stdout.trim().to_string())
}

pub fn merge_branch(
    repo_root: &Path,
    source_branch: &str,
    action: &str,
) -> Result<String, String> {
    let opts = GitRunOptions {
        git_editor_true: true,
        ..Default::default()
    };
    if action == "abort" {
        let (stdout, _) = run_git(&["merge", "--abort"], repo_root, &GitRunOptions::default())
            .map_err(GitErrorPayload::plain)?;
        return Ok(stdout.trim().to_string());
    }
    if action == "continue" {
        let (stdout, _) = run_git(&["commit", "--no-edit"], repo_root, &opts)
            .map_err(|e| wrap_conflict_err(e, repo_root, "merge"))?;
        return Ok(stdout.trim().to_string());
    }
    let clean = source_branch.trim();
    if clean.is_empty() || clean.starts_with('-') {
        return Err(GitErrorPayload::plain("A valid source branch is required for merge."));
    }
    let (stdout, _) = run_git(&["merge", "--no-edit", clean], repo_root, &opts)
        .map_err(|e| wrap_conflict_err(e, repo_root, "merge"))?;
    Ok(stdout.trim().to_string())
}

pub fn revert_commits(
    repo_root: &Path,
    shas: &[String],
    action: &str,
) -> Result<String, String> {
    let opts = GitRunOptions {
        git_editor_true: true,
        ..Default::default()
    };

    if action == "continue" {
        let (stdout, _) = run_git(&["revert", "--continue"], repo_root, &opts)
            .map_err(|e| wrap_conflict_err(e, repo_root, "revert"))?;
        return Ok(stdout.trim().to_string());
    }
    if action == "skip" {
        let (stdout, _) = run_git(&["revert", "--skip"], repo_root, &opts)
            .map_err(|e| wrap_conflict_err(e, repo_root, "revert"))?;
        return Ok(stdout.trim().to_string());
    }
    if action == "abort" {
        let (stdout, _) = run_git(&["revert", "--abort"], repo_root, &GitRunOptions::default())
            .map_err(GitErrorPayload::plain)?;
        return Ok(stdout.trim().to_string());
    }

    let mut clean_shas = Vec::with_capacity(shas.len());
    for s in shas {
        clean_shas.push(validate_sha(s).map_err(GitErrorPayload::plain)?);
    }
    if clean_shas.is_empty() {
        return Err(GitErrorPayload::plain("No commits specified to revert."));
    }

    let mut args = vec!["revert", "--no-edit"];
    for s in &clean_shas {
        args.push(s.as_str());
    }
    let (stdout, _) = run_git(&args, repo_root, &opts)
        .map_err(|e| wrap_conflict_err(e, repo_root, "revert"))?;
    Ok(stdout.trim().to_string())
}
