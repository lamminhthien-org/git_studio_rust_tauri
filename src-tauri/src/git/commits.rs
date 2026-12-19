use super::exec::{run_git_diff_bounded, validate_sha, MAX_MULTI_COMMIT_SHAS};
use super::{run_git, GitRunOptions};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitInfo {
    pub sha: String,
    pub short_sha: String,
    pub author: String,
    pub email: String,
    pub relative_date: String,
    pub subject: String,
    pub refs: String,
    pub unpushed: bool,
}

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

pub fn commit_changes(
    repo_root: &Path,
    message: &str,
    description: &str,
    skip_husky: bool,
    stage_all: bool,
    no_verify: bool,
    signoff: bool,
    allow_empty: bool,
    co_authors: &[String],
) -> Result<String, String> {
    let clean_msg = message.trim();
    if clean_msg.is_empty() {
        return Err("Commit message is required.".to_string());
    }
    if stage_all {
        run_git(&["add", "-A"], repo_root, &GitRunOptions::default())?;
    }

    let trailers: Vec<String> = co_authors
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| format!("Co-authored-by: {s}"))
        .collect();

    let mut full_desc = description.trim().to_string();
    if !trailers.is_empty() {
        if !full_desc.is_empty() {
            full_desc.push_str("\n\n");
        }
        full_desc.push_str(&trailers.join("\n"));
    }

    let mut args = vec!["commit", "-m", clean_msg];
    if !full_desc.is_empty() {
        args.push("-m");
        args.push(&full_desc);
    }
    let effective_no_verify = skip_husky || no_verify;
    if effective_no_verify {
        args.push("--no-verify");
    }
    if signoff {
        args.push("--signoff");
    }
    if allow_empty {
        args.push("--allow-empty");
    }
    let (stdout, _) = run_git(
        &args,
        repo_root,
        &GitRunOptions {
            skip_husky: effective_no_verify,
            ..Default::default()
        },
    )?;
    Ok(stdout.trim().to_string())
}


pub fn create_tag(
    repo_root: &Path,
    sha: &str,
    name: &str,
    message: &str,
) -> Result<String, String> {
    let clean_sha = validate_sha(sha)?;
    let clean_name = name.trim();
    if clean_name.is_empty()
        || clean_name.contains("..")
        || clean_name
            .chars()
            .any(|c| c.is_whitespace() || "~^:?*[\\".contains(c))
    {
        return Err("Invalid tag name.".to_string());
    }
    let clean_msg = message.trim();
    if clean_msg.is_empty() {
        run_git(
            &["tag", clean_name, &clean_sha],
            repo_root,
            &GitRunOptions::default(),
        )?;
    } else {
        run_git(
            &["tag", "-a", clean_name, "-m", clean_msg, &clean_sha],
            repo_root,
            &GitRunOptions::default(),
        )?;
    }
    Ok(clean_name.to_string())
}


#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitMessageInfo {
    pub subject: String,
    pub body: String,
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

pub fn amend_commit(
    repo_root: &Path,
    message: &str,
    description: &str,
    skip_husky: bool,
) -> Result<String, String> {
    let clean_msg = message.trim();
    if clean_msg.is_empty() {
        return Err("Commit message is required.".to_string());
    }
    let mut args = vec!["commit", "--amend", "-m", clean_msg];
    let clean_desc = description.trim();
    if !clean_desc.is_empty() {
        args.push("-m");
        args.push(clean_desc);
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

pub fn undo_commit(repo_root: &Path) -> Result<CommitMessageInfo, String> {
    let (head_sha, _) = run_git(&["rev-parse", "HEAD"], repo_root, &GitRunOptions::default())
        .map_err(|_| "No commit to undo.".to_string())?;
    let msg = get_commit_message(repo_root, head_sha.trim())?;

    let has_parent = run_git(
        &["rev-parse", "--verify", "HEAD~1"],
        repo_root,
        &GitRunOptions::default(),
    )
    .is_ok();

    if has_parent {
        run_git(&["reset", "--soft", "HEAD~1"], repo_root, &GitRunOptions::default())?;
    } else {
        run_git(&["update-ref", "-d", "HEAD"], repo_root, &GitRunOptions::default())?;
    }

    Ok(msg)
}

pub fn reset_to_commit(repo_root: &Path, sha: &str, mode: &str) -> Result<String, String> {
    let clean_sha = validate_sha(sha)?;
    let flag = match mode.trim() {
        "soft" => "--soft",
        "mixed" => "--mixed",
        "hard" => "--hard",
        _ => return Err("Invalid reset mode. Expected soft, mixed, or hard.".to_string()),
    };
    let (stdout, _) = run_git(
        &["reset", flag, &clean_sha],
        repo_root,
        &GitRunOptions::default(),
    )?;
    Ok(stdout.trim().to_string())
}

pub fn checkout_commit(repo_root: &Path, sha: &str) -> Result<String, String> {
    let clean_sha = validate_sha(sha)?;
    let (stdout, stderr) = run_git(
        &["checkout", &clean_sha],
        repo_root,
        &GitRunOptions::default(),
    )?;
    Ok([stdout.trim(), stderr.trim()]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n"))
}

