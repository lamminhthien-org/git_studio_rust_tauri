use super::query::get_commit_message;
use super::CommitMessageInfo;
use crate::git::exec::validate_sha;
use crate::git::{run_git, GitRunOptions};
use std::path::Path;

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
