use super::squash::{create_squash_commit, create_squash_workspace, finish_squash_workspace};
use crate::git::exec::{
    bytes_to_string_lossy, enhanced_path, validate_sha, TempFileGuard, WorktreeGuard,
};
use crate::git::{run_git, GitErrorPayload, GitRunOptions};
use std::path::Path;
use std::process::Command;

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
        let actual: Vec<&str> = rev_out
            .lines()
            .map(|l| l.trim())
            .filter(|l| !l.is_empty())
            .collect();
        let expected: Vec<&str> = clean_shas.iter().map(|s| s.as_str()).collect();

        if actual == expected {
            if let Some(ref parent) = oldest_parent {
                run_git(
                    &["reset", "--soft", parent],
                    worktree.path(),
                    &GitRunOptions::default(),
                )
                .map_err(GitErrorPayload::plain)?;
            } else {
                run_git(
                    &["update-ref", "-d", "HEAD"],
                    worktree.path(),
                    &GitRunOptions::default(),
                )
                .map_err(GitErrorPayload::plain)?;
            }
            let clean_desc = description.trim();
            let output =
                match create_squash_commit(worktree.path(), clean_msg, clean_desc, skip_husky) {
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
