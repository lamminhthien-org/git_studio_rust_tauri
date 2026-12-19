use super::exec::{
    get_git_dir, resolve_safe_path, run_git_diff_bounded, MAX_UNTRACKED_FILES, STATUS_MAX_BYTES,
};
use super::{run_git, run_git_bounded, GitRunOptions};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusFile {
    pub path: String,
    pub orig_path: Option<String>,
    pub status: String,
    pub untracked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct InProgressOps {
    pub rebase: bool,
    pub cherry_pick: bool,
    pub merge: bool,
    pub revert: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    pub repo_root: String,
    pub oid: String,
    pub branch: String,
    pub upstream: String,
    pub ahead: u32,
    pub behind: u32,
    pub staged: Vec<StatusFile>,
    pub unstaged: Vec<StatusFile>,
    pub conflicts: Vec<StatusFile>,
    pub in_progress: InProgressOps,
}

pub fn get_status(repo_root: &Path) -> Result<GitStatus, String> {
    let status_out = run_git_bounded(
        repo_root,
        &["status", "--porcelain=v2", "--branch", "-uall"],
        STATUS_MAX_BYTES,
    )?;
    let stdout = status_out.stdout;

    let mut oid = String::new();
    let mut branch = String::new();
    let mut upstream = String::new();
    let mut ahead: u32 = 0;
    let mut behind: u32 = 0;
    let mut staged = Vec::new();
    let mut unstaged = Vec::new();
    let mut conflicts = Vec::new();
    let mut untracked_count: usize = 0;

    for line in stdout.lines() {
        if line.is_empty() {
            continue;
        }
        if let Some(rest) = line.strip_prefix("# branch.oid ") {
            oid = rest.trim().to_string();
        } else if let Some(rest) = line.strip_prefix("# branch.head ") {
            branch = rest.trim().to_string();
        } else if let Some(rest) = line.strip_prefix("# branch.upstream ") {
            upstream = rest.trim().to_string();
        } else if let Some(rest) = line.strip_prefix("# branch.ab ") {
            let parts: Vec<&str> = rest.split_whitespace().collect();
            if parts.len() >= 2 {
                ahead = parts[0].trim_start_matches('+').parse().unwrap_or(0);
                behind = parts[1].trim_start_matches('-').parse().unwrap_or(0);
            }
        } else if line.starts_with("1 ") {
            let parts: Vec<&str> = line.splitn(9, ' ').collect();
            if parts.len() >= 9 {
                let xy = parts[1].as_bytes();
                let file_path = parts[8].to_string();
                if xy.len() >= 2 {
                    if xy[0] != b'.' {
                        staged.push(StatusFile {
                            path: file_path.clone(),
                            orig_path: None,
                            status: (xy[0] as char).to_string(),
                            untracked: false,
                        });
                    }
                    if xy[1] != b'.' {
                        unstaged.push(StatusFile {
                            path: file_path,
                            orig_path: None,
                            status: (xy[1] as char).to_string(),
                            untracked: false,
                        });
                    }
                }
            }
        } else if line.starts_with("2 ") {
            let mut tab_split = line.splitn(2, '\t');
            let left = tab_split.next().unwrap_or("");
            let orig_path = tab_split.next().map(|s| s.to_string());
            let parts: Vec<&str> = left.splitn(10, ' ').collect();
            if parts.len() >= 10 {
                let xy = parts[1].as_bytes();
                let file_path = parts[9].to_string();
                if xy.len() >= 2 {
                    if xy[0] != b'.' {
                        staged.push(StatusFile {
                            path: file_path.clone(),
                            orig_path: orig_path.clone(),
                            status: (xy[0] as char).to_string(),
                            untracked: false,
                        });
                    }
                    if xy[1] != b'.' {
                        unstaged.push(StatusFile {
                            path: file_path,
                            orig_path,
                            status: (xy[1] as char).to_string(),
                            untracked: false,
                        });
                    }
                }
            }
        } else if line.starts_with("u ") {
            let parts: Vec<&str> = line.splitn(11, ' ').collect();
            if parts.len() >= 11 {
                conflicts.push(StatusFile {
                    path: parts[10].to_string(),
                    orig_path: None,
                    status: parts[1].to_string(),
                    untracked: false,
                });
            }
        } else if let Some(file_path) = line.strip_prefix("? ") {
            if untracked_count < MAX_UNTRACKED_FILES {
                untracked_count += 1;
                unstaged.push(StatusFile {
                    path: file_path.to_string(),
                    orig_path: None,
                    status: "??".to_string(),
                    untracked: true,
                });
            }
        }
    }

    let in_progress = if let Ok(git_dir) = get_git_dir(repo_root) {
        InProgressOps {
            rebase: git_dir.join("rebase-merge").exists() || git_dir.join("rebase-apply").exists(),
            cherry_pick: git_dir.join("CHERRY_PICK_HEAD").exists(),
            merge: git_dir.join("MERGE_HEAD").exists(),
            revert: git_dir.join("REVERT_HEAD").exists(),
        }
    } else {
        InProgressOps::default()
    };

    Ok(GitStatus {
        repo_root: repo_root.to_string_lossy().to_string(),
        oid,
        branch,
        upstream,
        ahead,
        behind,
        staged,
        unstaged,
        conflicts,
        in_progress,
    })
}

pub fn get_diff(
    repo_root: &Path,
    file_path: &str,
    staged: bool,
    untracked: bool,
) -> Result<String, String> {
    if file_path.is_empty() {
        return Err("Missing file path.".to_string());
    }
    let resolved = resolve_safe_path(repo_root, file_path)?;
    if untracked {
        let meta = fs::metadata(&resolved).map_err(|e| format!("Cannot read file: {e}"))?;
        if meta.len() > 256 * 1024 {
            return Ok(format!(
                "--- /dev/null\n+++ b/{file_path}\n@@ -0,0 +1 @@\n+[File too large to preview ({} bytes)]",
                meta.len()
            ));
        }
        let raw = fs::read_to_string(&resolved).unwrap_or_default();
        let normalized = raw.replace("\r\n", "\n");
        let lines: Vec<&str> = normalized.split('\n').collect();
        let body: String = lines
            .iter()
            .map(|l| format!("+{l}"))
            .collect::<Vec<_>>()
            .join("\n");
        return Ok(format!(
            "--- /dev/null\n+++ b/{file_path}\n@@ -0,0 +1,{} @@\n{body}",
            lines.len()
        ));
    }

    let args: Vec<&str> = if staged {
        vec!["diff", "--cached", "--", file_path]
    } else {
        vec!["diff", "--", file_path]
    };
    run_git_diff_bounded(repo_root, &args)
}

pub fn stage_files(repo_root: &Path, files: &[String], stage: bool, all: bool) -> Result<(), String> {
    if all || files.is_empty() {
        if stage {
            run_git(&["add", "-A"], repo_root, &GitRunOptions::default())?;
        } else {
            run_git(&["reset", "HEAD"], repo_root, &GitRunOptions::default())?;
        }
        return Ok(());
    }

    let mut args: Vec<&str> = if stage {
        vec!["add", "--"]
    } else {
        vec!["reset", "HEAD", "--"]
    };
    for f in files {
        args.push(f.as_str());
    }
    run_git(&args, repo_root, &GitRunOptions::default())?;
    Ok(())
}

pub fn discard_changes(repo_root: &Path, file_path: &str, untracked: bool) -> Result<(), String> {
    let resolved = resolve_safe_path(repo_root, file_path)?;
    if untracked {
        fs::remove_file(&resolved).map_err(|e| format!("Failed to delete untracked file: {e}"))?;
    } else {
        run_git(&["checkout", "--", file_path], repo_root, &GitRunOptions::default())?;
    }
    Ok(())
}

