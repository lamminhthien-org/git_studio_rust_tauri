use super::{run_git, GitRunOptions};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchInfo {
    pub name: String,
    pub current: bool,
    pub upstream: String,
    pub sha: String,
    pub subject: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchesResult {
    pub current: String,
    pub default_branch: String,
    pub local: Vec<BranchInfo>,
    pub remote: Vec<BranchInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteBranchResult {
    pub deleted_branch: String,
    pub current_branch: String,
}

fn local_branch_exists(repo_root: &Path, branch: &str) -> bool {
    let ref_name = format!("refs/heads/{branch}");
    run_git(
        &["show-ref", "--verify", "--quiet", &ref_name],
        repo_root,
        &GitRunOptions::default(),
    )
    .is_ok()
}

pub(super) fn resolve_default_branch(
    repo_root: &Path,
    exclude_branch: &str,
    known_local: Option<&[BranchInfo]>,
    known_origin_head: Option<&str>,
) -> Result<String, String> {
    let has_local = |candidate: &str| -> bool {
        if let Some(branches) = known_local {
            branches.iter().any(|b| b.name == candidate)
        } else {
            local_branch_exists(repo_root, candidate)
        }
    };

    if known_local.is_some() {
        if let Some(candidate) = known_origin_head {
            let candidate = candidate.trim();
            if !candidate.is_empty() && candidate != exclude_branch && has_local(candidate) {
                return Ok(candidate.to_string());
            }
        }
    } else if let Ok((sym, _)) = run_git(
        &["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"],
        repo_root,
        &GitRunOptions::default(),
    ) {
        let candidate = sym
            .trim()
            .strip_prefix("refs/remotes/origin/")
            .unwrap_or("")
            .trim();
        if !candidate.is_empty() && candidate != exclude_branch && has_local(candidate) {
            return Ok(candidate.to_string());
        }
    }

    if let Ok((cfg, _)) = run_git(
        &["config", "--get", "init.defaultBranch"],
        repo_root,
        &GitRunOptions::default(),
    ) {
        let candidate = cfg.trim();
        if !candidate.is_empty() && candidate != exclude_branch && has_local(candidate) {
            return Ok(candidate.to_string());
        }
    }

    for candidate in ["main", "master", "develop", "trunk"] {
        if candidate != exclude_branch && has_local(candidate) {
            return Ok(candidate.to_string());
        }
    }

    if let Some(branches) = known_local {
        for b in branches {
            let candidate = b.name.trim();
            if !candidate.is_empty() && candidate != exclude_branch {
                return Ok(candidate.to_string());
            }
        }
    } else if let Ok((out, _)) = run_git(
        &["for-each-ref", "--format=%(refname:short)", "refs/heads"],
        repo_root,
        &GitRunOptions::default(),
    ) {
        for line in out.lines() {
            let candidate = line.trim();
            if !candidate.is_empty() && candidate != exclude_branch {
                return Ok(candidate.to_string());
            }
        }
    }

    Err("No other local branch available to switch to.".to_string())
}

pub fn get_branches(repo_root: &Path) -> Result<BranchesResult, String> {
    let format_arg = "--format=%(refname)\x1f%(refname:short)\x1f%(HEAD)\x1f%(upstream:short)\x1f%(objectname:short)\x1f%(subject)\x1f%(symref)";
    let (refs_out, _) = run_git(
        &["for-each-ref", format_arg, "refs/heads", "refs/remotes"],
        repo_root,
        &GitRunOptions::default(),
    )?;

    let mut local = Vec::new();
    let mut remote = Vec::new();
    let mut origin_head_branch: Option<String> = None;

    for line in refs_out.lines().filter(|l| !l.trim().is_empty()) {
        let parts: Vec<&str> = line.split('\x1f').collect();
        let full_ref = parts.first().copied().unwrap_or("");
        let short_ref = parts.get(1).copied().unwrap_or("");
        let current = parts.get(2).copied().unwrap_or("") == "*";
        let upstream = parts.get(3).copied().unwrap_or("").to_string();
        let sha = parts.get(4).copied().unwrap_or("").to_string();
        let subject = parts.get(5).copied().unwrap_or("").to_string();
        let symref = parts.get(6).copied().unwrap_or("");

        if let Some(local_name) = full_ref.strip_prefix("refs/heads/") {
            local.push(BranchInfo {
                name: local_name.to_string(),
                current,
                upstream,
                sha,
                subject,
            });
        } else if let Some(remote_name) = full_ref.strip_prefix("refs/remotes/") {
            if full_ref == "refs/remotes/origin/HEAD" {
                if let Some(target) = symref.trim().strip_prefix("refs/remotes/origin/") {
                    if !target.is_empty() {
                        origin_head_branch = Some(target.to_string());
                    }
                }
            }
            if full_ref.ends_with("/HEAD") || short_ref.ends_with("/HEAD") {
                continue;
            }
            remote.push(BranchInfo {
                name: remote_name.to_string(),
                current,
                upstream,
                sha,
                subject,
            });
        }
    }

    let current = local
        .iter()
        .find(|b| b.current)
        .map(|b| b.name.clone())
        .unwrap_or_default();
    let default_branch = resolve_default_branch(
        repo_root,
        "",
        Some(&local),
        origin_head_branch.as_deref(),
    )
    .unwrap_or_default();

    Ok(BranchesResult {
        current,
        default_branch,
        local,
        remote,
    })
}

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

