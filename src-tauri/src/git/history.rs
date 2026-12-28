use super::exec::{
    bytes_to_string_lossy, enhanced_path, resolve_safe_path, validate_sha, TempFileGuard,
    WorktreeGuard,
};
use super::{get_status, run_git, GitErrorPayload, GitRunOptions, InProgressOps};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use uuid::Uuid;

fn wrap_conflict_err(err: String, repo_root: &Path, operation: &str) -> String {
    if let Ok(status) = get_status(repo_root) {
        let has_conflicts = !status.conflicts.is_empty()
            || status.in_progress.cherry_pick
            || status.in_progress.rebase
            || status.in_progress.merge
            || status.in_progress.revert;
        if has_conflicts {
            return GitErrorPayload::conflict(err, operation);
        }
    }
    GitErrorPayload::plain(err)
}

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
        let (stdout, _) = run_git(&["cherry-pick", "--abort"], repo_root, &GitRunOptions::default())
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

pub(super) fn count_conflict_markers(text: &str) -> usize {
    text.lines()
        .filter(|line| line.starts_with("<<<<<<<"))
        .count()
}

pub(super) fn ensure_conflict_markers_cleared(repo_root: &Path, file_path: &str) -> Result<(), String> {
    let resolved = resolve_safe_path(repo_root, file_path)?;
    let metadata = match fs::metadata(&resolved) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(format!("Failed to inspect conflicted file: {error}")),
    };
    if metadata.len() > 512 * 1024 {
        return Err(
            "Marker check is unavailable for files larger than 512 KiB. Review the file and explicitly confirm marking it resolved."
                .to_string(),
        );
    }
    let bytes = fs::read(&resolved).map_err(|e| format!("Failed to inspect conflicted file: {e}"))?;
    if bytes.contains(&0) {
        return Err(
            "Marker check is unavailable for binary files. Choose a side or explicitly confirm marking it resolved."
                .to_string(),
        );
    }
    let text = String::from_utf8(bytes)
        .map_err(|_| "Marker check is unavailable for non-UTF-8 files. Review and explicitly confirm.".to_string())?;
    let marker_count = count_conflict_markers(&text);
    if marker_count > 0 {
        return Err(format!(
            "{marker_count} conflict marker block(s) remain. Resolve them or explicitly confirm marking the file resolved."
        ));
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictFileInfo {
    pub path: String,
    pub status: String,
    pub marker_count: Option<usize>,
    pub binary: bool,
    pub missing: bool,
    pub large: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictsResult {
    pub operation: Option<String>,
    pub branch: String,
    pub in_progress: InProgressOps,
    pub conflicts: Vec<ConflictFileInfo>,
}

pub fn get_conflict_files(repo_root: &Path) -> Result<ConflictsResult, String> {
    let status = get_status(repo_root)?;
    let operation = if status.in_progress.cherry_pick {
        Some("cherry-pick".to_string())
    } else if status.in_progress.rebase {
        Some("rebase".to_string())
    } else if status.in_progress.revert {
        Some("revert".to_string())
    } else if status.in_progress.merge {
        Some("merge".to_string())
    } else {
        None
    };

    let mut files = Vec::new();
    for item in &status.conflicts {
        let mut marker_count = None;
        let mut binary = false;
        let mut missing = false;
        let mut large = false;
        let resolved = resolve_safe_path(repo_root, &item.path)?;
        match fs::metadata(&resolved) {
            Ok(meta) if meta.len() > 512 * 1024 => large = true,
            Ok(_) => {
                let bytes = fs::read(&resolved)
                    .map_err(|e| format!("Failed to inspect conflicted file {}: {e}", item.path))?;
                if bytes.contains(&0) {
                    binary = true;
                } else if let Ok(text) = String::from_utf8(bytes) {
                    marker_count = Some(count_conflict_markers(&text));
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => missing = true,
            Err(error) => {
                return Err(format!(
                    "Failed to inspect conflicted file {}: {error}",
                    item.path
                ))
            }
        }
        files.push(ConflictFileInfo {
            path: item.path.clone(),
            status: item.status.clone(),
            marker_count,
            binary,
            missing,
            large,
        });
    }

    Ok(ConflictsResult {
        operation,
        branch: status.branch,
        in_progress: status.in_progress,
        conflicts: files,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictFileContent {
    pub file_path: String,
    pub content: String,
    pub marker_count: usize,
}

pub fn get_conflict_file_content(repo_root: &Path, file_path: &str) -> Result<ConflictFileContent, String> {
    let resolved = resolve_safe_path(repo_root, file_path)?;
    let meta = fs::metadata(&resolved).map_err(|e| format!("Failed to inspect file: {e}"))?;
    if meta.len() > 1024 * 1024 {
        return Err("Conflicted file is too large to edit inline (> 1 MB). Please open it in VS Code.".to_string());
    }
    let bytes = fs::read(&resolved).map_err(|e| format!("Failed to read file: {e}"))?;
    if bytes.contains(&0) {
        return Err("Binary file cannot be edited inline. Use Current/Incoming or open in VS Code.".to_string());
    }
    let content = String::from_utf8(bytes)
        .map_err(|_| "Conflicted file is not valid UTF-8 and cannot be edited inline.".to_string())?;
    let marker_count = count_conflict_markers(&content);
    Ok(ConflictFileContent {
        file_path: file_path.to_string(),
        content,
        marker_count,
    })
}

pub fn resolve_conflict_file(
    repo_root: &Path,
    file_path: &str,
    strategy: &str,
    content: &str,
) -> Result<(), String> {
    let resolved = resolve_safe_path(repo_root, file_path)?;
    match strategy {
        "ours" => {
            run_git(&["checkout", "--ours", "--", file_path], repo_root, &GitRunOptions::default())?;
            run_git(&["add", "--", file_path], repo_root, &GitRunOptions::default())?;
        }
        "theirs" => {
            run_git(&["checkout", "--theirs", "--", file_path], repo_root, &GitRunOptions::default())?;
            run_git(&["add", "--", file_path], repo_root, &GitRunOptions::default())?;
        }
        "mark-resolved" => {
            ensure_conflict_markers_cleared(repo_root, file_path)?;
            run_git(&["add", "-A", "--", file_path], repo_root, &GitRunOptions::default())?;
        }
        "mark-resolved-allow-markers" => {
            run_git(&["add", "-A", "--", file_path], repo_root, &GitRunOptions::default())?;
        }
        "content" | "content-allow-markers" => {
            let marker_count = count_conflict_markers(content);
            if strategy == "content" && marker_count > 0 {
                return Err(format!(
                    "{marker_count} conflict marker block(s) remain. Review the content or explicitly confirm saving it with markers."
                ));
            }
            fs::write(&resolved, content).map_err(|e| format!("Failed to write file: {e}"))?;
            run_git(&["add", "--", file_path], repo_root, &GitRunOptions::default())?;
        }
        _ => return Err("Unsupported conflict resolution strategy.".to_string()),
    }
    Ok(())
}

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
        return Err("Working tree has uncommitted changes. Please commit or stash them before squashing.".to_string());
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

fn create_squash_commit(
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

pub(super) fn create_squash_workspace(repo_root: &Path, head: &str) -> Result<PathBuf, String> {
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

fn finish_squash_workspace(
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


/// Squash 2 or more contiguous commits on the current branch.
/// `shas` must be ordered oldest -> newest.
pub fn squash_selected_commits(
    repo_root: &Path,
    shas: &[String],
    message: &str,
    description: &str,
    skip_husky: bool,
) -> Result<String, String> {
    if shas.len() < 2 {
        return Err(GitErrorPayload::plain(
            "Select at least 2 commits to squash.",
        ));
    }
    let clean_msg = message.trim();
    if clean_msg.is_empty() {
        return Err(GitErrorPayload::plain(
            "Commit message is required for squash.",
        ));
    }

    let mut clean_shas = Vec::with_capacity(shas.len());
    for s in shas {
        clean_shas.push(validate_sha(s).map_err(GitErrorPayload::plain)?);
    }

    let (porcelain, _) = run_git(
        &["status", "--porcelain"],
        repo_root,
        &GitRunOptions {
            no_optional_locks: true,
            ..Default::default()
        },
    )
    .map_err(GitErrorPayload::plain)?;
    if !porcelain.trim().is_empty() {
        return Err(GitErrorPayload::plain(
            "Working tree has uncommitted changes. Please commit or stash them before squashing.",
        ));
    }

    let (head_out, _) = run_git(&["rev-parse", "HEAD"], repo_root, &GitRunOptions::default())
        .map_err(GitErrorPayload::plain)?;
    let head_sha = head_out.trim().to_string();
    let (ref_out, _) = run_git(
        &["rev-parse", "--symbolic-full-name", "HEAD"],
        repo_root,
        &GitRunOptions::default(),
    )
    .map_err(GitErrorPayload::plain)?;
    let head_ref = ref_out.trim().to_string();
    let mut worktree = WorktreeGuard::new(
        repo_root,
        create_squash_workspace(repo_root, &head_sha).map_err(GitErrorPayload::plain)?,
    );

    let oldest = &clean_shas[0];
    let newest = &clean_shas[clean_shas.len() - 1];

    // Check if oldest has a parent
    let oldest_parent = run_git(
        &["rev-parse", "--verify", &format!("{oldest}^")],
        worktree.path(),
        &GitRunOptions::default(),
    )
    .ok()
    .map(|(s, _)| s.trim().to_string());

    // Fast path: newest selected commit is HEAD and selected commits are contiguous
    if newest == &head_sha {
        let rev_range = if let Some(ref parent) = oldest_parent {
            format!("{parent}..HEAD")
        } else {
            "HEAD".to_string()
        };
        let (rev_out, _) = run_git(
            &["rev-list", "--reverse", &rev_range],
            worktree.path(),
            &GitRunOptions::default(),
        )
        .map_err(GitErrorPayload::plain)?;
        let actual: Vec<&str> = rev_out.lines().map(|l| l.trim()).filter(|l| !l.is_empty()).collect();
        let expected: Vec<&str> = clean_shas.iter().map(|s| s.as_str()).collect();

        if actual == expected {
            if let Some(ref parent) = oldest_parent {
                run_git(&["reset", "--soft", parent], worktree.path(), &GitRunOptions::default())
                    .map_err(GitErrorPayload::plain)?;
            } else {
                run_git(&["update-ref", "-d", "HEAD"], worktree.path(), &GitRunOptions::default())
                    .map_err(GitErrorPayload::plain)?;
            }
            let clean_desc = description.trim();
            let output = match create_squash_commit(worktree.path(), clean_msg, clean_desc, skip_husky) {
                Ok(output) => output,
                Err(error) => {
                    worktree.disarm();
                    return Err(GitErrorPayload::plain(format!(
                        "{error}\nThe squash did not update the original branch. The recovery workspace was retained at: {}",
                        worktree.path().display()
                    )));
                }
            };
            worktree.disarm();
            return finish_squash_workspace(
                repo_root,
                worktree.path(),
                &head_ref,
                &head_sha,
                &output,
            )
            .map_err(GitErrorPayload::plain);
        }
    }

    // General path: contiguous commits below HEAD on current branch via non-interactive rebase
    let full_message = if description.trim().is_empty() {
        format!("{clean_msg}\n")
    } else {
        format!("{clean_msg}\n\n{}\n", description.trim())
    };
    let msg_guard = TempFileGuard::new("git-studio-squash-msg", &full_message, false)
        .map_err(GitErrorPayload::plain)?;

    let editor_script = "#!/bin/sh\ncp \"$GIT_STUDIO_SQUASH_MSG_FILE\" \"$1\"\n";
    let editor_guard = TempFileGuard::new("git-studio-squash-editor.sh", editor_script, true)
        .map_err(GitErrorPayload::plain)?;

    let mut seq_cases = String::new();
    for sha in &clean_shas[1..] {
        seq_cases.push_str(&format!(
            "      case \"{sha}\" in \"$sha\"*) is_fixup=1 ;; esac\n"
        ));
    }

    let seq_script = format!(
        "#!/bin/sh\n\
FILE=\"$1\"\n\
TMP=\"$FILE.tmp\"\n\
: > \"$TMP\"\n\
while IFS= read -r line; do\n\
  case \"$line\" in\n\
    \"pick \"*)\n\
      rest=\"${{line#pick }}\"\n\
      sha=\"${{rest%% *}}\"\n\
      is_oldest=0\n\
      case \"{oldest}\" in \"$sha\"*) is_oldest=1 ;; esac\n\
      if [ \"$is_oldest\" = \"1\" ]; then\n\
        printf 'reword %s\\n' \"$rest\" >> \"$TMP\"\n\
      else\n\
        is_fixup=0\n\
{seq_cases}\
        if [ \"$is_fixup\" = \"1\" ]; then\n\
          printf 'fixup %s\\n' \"$rest\" >> \"$TMP\"\n\
        else\n\
          printf '%s\\n' \"$line\" >> \"$TMP\"\n\
        fi\n\
      fi\n\
      ;;\n\
    *)\n\
      printf '%s\\n' \"$line\" >> \"$TMP\"\n\
      ;;\n\
  esac\n\
done < \"$FILE\"\n\
mv \"$TMP\" \"$FILE\"\n"
    );
    let seq_guard = TempFileGuard::new("git-studio-squash-seq.sh", &seq_script, true)
        .map_err(GitErrorPayload::plain)?;

    let mut cmd = Command::new("git");
    cmd.current_dir(worktree.path());
    cmd.env("PATH", enhanced_path());
    cmd.env("GIT_TERMINAL_PROMPT", "0");
    cmd.env("GIT_SEQUENCE_EDITOR", &seq_guard.path);
    cmd.env("GIT_EDITOR", &editor_guard.path);
    cmd.env("GIT_STUDIO_SQUASH_MSG_FILE", &msg_guard.path);
    if skip_husky {
        cmd.env("HUSKY", "0");
    }

    cmd.args(["rebase", "-i"]);
    if let Some(ref parent) = oldest_parent {
        cmd.arg(parent);
    } else {
        cmd.arg("--root");
    }

    let output = cmd
        .output()
        .map_err(|e| GitErrorPayload::plain(format!("Failed to execute git rebase: {e}")))?;
    let stdout = bytes_to_string_lossy(output.stdout);
    let stderr = bytes_to_string_lossy(output.stderr);

    if !output.status.success() {
        let msg = if !stderr.trim().is_empty() {
            stderr.trim().to_string()
        } else if !stdout.trim().is_empty() {
            stdout.trim().to_string()
        } else {
            "git rebase failed while squashing commits".to_string()
        };
        worktree.disarm();
        return Err(GitErrorPayload::plain(format!(
            "{msg}\nThe squash did not update the original branch. The recovery workspace was retained at: {}",
            worktree.path().display()
        )));
    }

    worktree.disarm();
    finish_squash_workspace(
        repo_root,
        worktree.path(),
        &head_ref,
        &head_sha,
        stdout.trim(),
    )
    .map_err(GitErrorPayload::plain)
}

