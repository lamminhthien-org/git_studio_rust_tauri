use crate::git::{get_status, run_git, GitRunOptions};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PushResult {
    pub published: bool,
    pub branch: String,
    pub output: String,
}

pub fn push_or_publish(
    repo_root: &Path,
    publish: bool,
    skip_husky: bool,
    force_with_lease: bool,
    account_id: Option<String>,
) -> Result<PushResult, String> {
    let status = get_status(repo_root)?;
    if status.branch.is_empty() || status.branch == "(detached)" {
        return Err("Cannot push from a detached HEAD. Please switch to a branch first.".to_string());
    }
    let should_publish = publish || status.upstream.is_empty();
    let mut args = vec!["push".to_string()];
    if force_with_lease {
        let (remote_name, remote_branch) = if status.upstream.is_empty() {
            ("origin", status.branch.as_str())
        } else {
            status
                .upstream
                .split_once('/')
                .filter(|(name, branch)| !name.is_empty() && !branch.is_empty())
                .ok_or_else(|| format!("Invalid configured upstream: {}", status.upstream))?
        };
        let remote_ref = format!("refs/heads/{remote_branch}");
        let lease = if status.upstream.is_empty() {
            format!("--force-with-lease={remote_ref}:")
        } else {
            format!("--force-with-lease={remote_ref}")
        };
        let local_ref = format!("refs/heads/{}", status.branch);
        let refspec = format!("{local_ref}:{remote_ref}");
        args.push(lease);
        if should_publish {
            args.push("-u".to_string());
        }
        args.push(remote_name.to_string());
        args.push(refspec);
    } else if should_publish {
        args.push("-u".to_string());
        args.push("origin".to_string());
        args.push(status.branch.clone());
    }
    if skip_husky {
        args.push("--no-verify".to_string());
    }

    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let (stdout, stderr) = run_git(
        &args,
        repo_root,
        &GitRunOptions {
            skip_husky,
            account_id,
            ..Default::default()
        },
    )?;
    let combined = [stdout.trim(), stderr.trim()]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n");

    Ok(PushResult {
        published: should_publish,
        branch: status.branch,
        output: combined,
    })
}

pub fn fetch_or_pull(
    repo_root: &Path,
    action: &str,
    account_id: Option<String>,
) -> Result<String, String> {
    let opts = GitRunOptions {
        account_id,
        ..Default::default()
    };
    let (stdout, stderr) = if action == "pull" {
        run_git(&["pull"], repo_root, &opts)?
    } else {
        run_git(&["fetch", "--all", "--prune"], repo_root, &opts)?
    };
    Ok([stdout.trim(), stderr.trim()]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n"))
}

pub fn ensure_no_origin(repo_root: &Path) -> Result<(), String> {
    let (remotes, _) = run_git(&["remote"], repo_root, &GitRunOptions::default())?;
    if remotes.lines().any(|name| name.trim() == "origin") {
        return Err("This repository already has an origin remote. Use Push instead.".to_string());
    }
    Ok(())
}
