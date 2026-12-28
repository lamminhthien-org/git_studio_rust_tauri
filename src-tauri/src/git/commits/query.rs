use super::{CommitInfo, CommitMessageInfo};
use crate::git::exec::{run_git_diff_bounded, validate_sha, MAX_MULTI_COMMIT_SHAS};
use crate::git::{run_git, GitRunOptions};
use std::collections::HashSet;
use std::path::Path;

fn get_unpushed_shas(repo_root: &Path, branch: &str, limit: u32) -> HashSet<String> {
    let clean_branch = branch.trim();
    let rev_limit = (limit.clamp(1, 200) * 2).to_string();

    let (target_ref, upstream_spec) = if clean_branch.is_empty() {
        ("HEAD".to_string(), "@{u}".to_string())
    } else {
        let local_ref = format!("refs/heads/{clean_branch}");
        let is_local = run_git(
            &["show-ref", "--verify", "--quiet", &local_ref],
            repo_root,
            &GitRunOptions::default(),
        )
        .is_ok();
        if !is_local {
            return HashSet::new();
        }
        (clean_branch.to_string(), format!("{clean_branch}@{{u}}"))
    };

    let upstream = run_git(
        &["rev-parse", "--symbolic-full-name", &upstream_spec],
        repo_root,
        &GitRunOptions::default(),
    )
    .ok()
    .map(|(out, _)| out.trim().to_string())
    .filter(|s| !s.is_empty());

    let output = if let Some(up) = upstream {
        let range = format!("{up}..{target_ref}");
        run_git(
            &["rev-list", "-n", &rev_limit, &range],
            repo_root,
            &GitRunOptions::default(),
        )
    } else {
        run_git(
            &["rev-list", "-n", &rev_limit, &target_ref, "--not", "--remotes"],
            repo_root,
            &GitRunOptions::default(),
        )
    };

    match output {
        Ok((stdout, _)) => stdout
            .lines()
            .map(|l| l.trim())
            .filter(|l| !l.is_empty())
            .map(|l| l.to_string())
            .collect(),
        Err(_) => HashSet::new(),
    }
}

pub fn get_commits(repo_root: &Path, branch: &str, limit: u32) -> Result<Vec<CommitInfo>, String> {
    let safe_limit = limit.clamp(1, 200).to_string();
    let mut args = vec!["log"];
    let clean_branch = branch.trim();
    if !clean_branch.is_empty() {
        args.push(clean_branch);
    }
    args.push("-n");
    args.push(&safe_limit);
    args.push("--format=%H%x1f%h%x1f%an%x1f%ae%x1f%ar%x1f%s%x1f%D%x1e");
    args.push("--");

    match run_git(&args, repo_root, &GitRunOptions::default()) {
        Ok((stdout, _)) => {
            let unpushed_shas = if stdout.trim().is_empty() {
                HashSet::new()
            } else {
                get_unpushed_shas(repo_root, clean_branch, limit)
            };

            let commits = stdout
                .split('\x1e')
                .map(|r| r.trim())
                .filter(|r| !r.is_empty())
                .map(|rec| {
                    let parts: Vec<&str> = rec.split('\x1f').collect();
                    let sha = parts.first().copied().unwrap_or("").to_string();
                    let unpushed = unpushed_shas.contains(&sha);
                    CommitInfo {
                        sha,
                        short_sha: parts.get(1).copied().unwrap_or("").to_string(),
                        author: parts.get(2).copied().unwrap_or("").to_string(),
                        email: parts.get(3).copied().unwrap_or("").to_string(),
                        relative_date: parts.get(4).copied().unwrap_or("").to_string(),
                        subject: parts.get(5).copied().unwrap_or("").to_string(),
                        refs: parts.get(6).copied().unwrap_or("").to_string(),
                        unpushed,
                    }
                })
                .collect();
            Ok(commits)
        }
        Err(err) => {
            let lower = err.to_lowercase();
            if lower.contains("does not have any commits yet") {
                Ok(vec![])
            } else {
                Err(err)
            }
        }
    }
}

pub fn get_commit_diff(repo_root: &Path, sha: &str) -> Result<String, String> {
    let clean = sha.trim();
    if clean.len() < 4 || clean.len() > 40 || !clean.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Invalid commit SHA.".to_string());
    }
    run_git_diff_bounded(repo_root, &["show", "--stat", "--patch", clean])
}

pub fn get_branch_diff(repo_root: &Path, base: &str, head: &str) -> Result<String, String> {
    let base = base.trim();
    let head = head.trim();
    for ref_name in [base, head] {
        if ref_name.is_empty()
            || ref_name.starts_with('-')
            || ref_name.chars().any(char::is_whitespace)
        {
            return Err("Invalid branch name.".to_string());
        }
        let args = ["rev-parse", "--verify", ref_name];
        run_git(&args, repo_root, &GitRunOptions::default())?;
    }
    if base == head {
        return Ok(String::new());
    }

    let range = format!("{base}...{head}");
    run_git_diff_bounded(repo_root, &["diff", "--stat", "--patch", &range])
}

pub fn get_multi_commit_diff(repo_root: &Path, shas: &[String]) -> Result<String, String> {
    if shas.is_empty() {
        return Ok(String::new());
    }
    if shas.len() > MAX_MULTI_COMMIT_SHAS {
        return Err(format!(
            "Too many commits selected ({}). Please select at most {} commits to view a combined diff.",
            shas.len(),
            MAX_MULTI_COMMIT_SHAS
        ));
    }
    if shas.len() == 1 {
        return get_commit_diff(repo_root, &shas[0]);
    }
    let mut clean_shas = Vec::with_capacity(shas.len());
    for sha in shas {
        let clean = sha.trim();
        if clean.len() < 4 || clean.len() > 40 || !clean.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err("Invalid commit SHA.".to_string());
        }
        clean_shas.push(clean);
    }

    let oldest = clean_shas[0];
    let newest = clean_shas[clean_shas.len() - 1];
    let parent_ref = format!("{oldest}^");
    let has_parent = run_git(&["rev-parse", "--verify", &parent_ref], repo_root, &GitRunOptions::default()).is_ok();

    let is_contiguous = if has_parent {
        let range = format!("{parent_ref}..{newest}");
        run_git(&["rev-list", "--count", &range], repo_root, &GitRunOptions::default())
            .ok()
            .and_then(|(out, _)| out.trim().parse::<usize>().ok())
            .map(|count| count == clean_shas.len())
            .unwrap_or(false)
    } else {
        run_git(&["rev-list", "--count", newest], repo_root, &GitRunOptions::default())
            .ok()
            .and_then(|(out, _)| out.trim().parse::<usize>().ok())
            .map(|count| count == clean_shas.len())
            .unwrap_or(false)
    };

    if is_contiguous {
        let base = if has_parent {
            parent_ref.as_str()
        } else {
            // Git's well-known empty tree SHA for root commit ranges
            "4b825dc642cb6eb9a060e54bf8d69288fbee4904"
        };
        return run_git_diff_bounded(repo_root, &["diff", "--stat", "--patch", base, newest]);
    }

    let mut args = vec!["show", "--format=", "--stat", "--patch"];
    args.extend(clean_shas);
    run_git_diff_bounded(repo_root, &args)
}

pub fn get_commit_message(repo_root: &Path, sha: &str) -> Result<CommitMessageInfo, String> {
    let clean_sha = validate_sha(sha)?;
    let (stdout, _) = run_git(
        &["log", "-1", "--format=%s%x1f%b", &clean_sha],
        repo_root,
        &GitRunOptions::default(),
    )?;
    let mut parts = stdout.splitn(2, '\x1f');
    let subject = parts.next().unwrap_or("").trim().to_string();
    let body = parts.next().unwrap_or("").trim().to_string();
    Ok(CommitMessageInfo { subject, body })
}
