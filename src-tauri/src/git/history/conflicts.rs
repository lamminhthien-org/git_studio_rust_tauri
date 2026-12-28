use crate::git::exec::resolve_safe_path;
use crate::git::{get_status, run_git, GitRunOptions, InProgressOps};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

pub(super) fn count_conflict_markers(text: &str) -> usize {
    text.lines()
        .filter(|line| line.starts_with("<<<<<<<"))
        .count()
}

pub(in crate::git) fn ensure_conflict_markers_cleared(
    repo_root: &Path,
    file_path: &str,
) -> Result<(), String> {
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
    let bytes =
        fs::read(&resolved).map_err(|e| format!("Failed to inspect conflicted file: {e}"))?;
    if bytes.contains(&0) {
        return Err(
            "Marker check is unavailable for binary files. Choose a side or explicitly confirm marking it resolved."
                .to_string(),
        );
    }
    let text = String::from_utf8(bytes).map_err(|_| {
        "Marker check is unavailable for non-UTF-8 files. Review and explicitly confirm."
            .to_string()
    })?;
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

pub fn get_conflict_file_content(
    repo_root: &Path,
    file_path: &str,
) -> Result<ConflictFileContent, String> {
    let resolved = resolve_safe_path(repo_root, file_path)?;
    let meta = fs::metadata(&resolved).map_err(|e| format!("Failed to inspect file: {e}"))?;
    if meta.len() > 1024 * 1024 {
        return Err(
            "Conflicted file is too large to edit inline (> 1 MB). Please open it in VS Code."
                .to_string(),
        );
    }
    let bytes = fs::read(&resolved).map_err(|e| format!("Failed to read file: {e}"))?;
    if bytes.contains(&0) {
        return Err(
            "Binary file cannot be edited inline. Use Current/Incoming or open in VS Code."
                .to_string(),
        );
    }
    let content = String::from_utf8(bytes).map_err(|_| {
        "Conflicted file is not valid UTF-8 and cannot be edited inline.".to_string()
    })?;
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
            run_git(
                &["checkout", "--ours", "--", file_path],
                repo_root,
                &GitRunOptions::default(),
            )?;
            run_git(&["add", "--", file_path], repo_root, &GitRunOptions::default())?;
        }
        "theirs" => {
            run_git(
                &["checkout", "--theirs", "--", file_path],
                repo_root,
                &GitRunOptions::default(),
            )?;
            run_git(&["add", "--", file_path], repo_root, &GitRunOptions::default())?;
        }
        "mark-resolved" => {
            ensure_conflict_markers_cleared(repo_root, file_path)?;
            run_git(
                &["add", "-A", "--", file_path],
                repo_root,
                &GitRunOptions::default(),
            )?;
        }
        "mark-resolved-allow-markers" => {
            run_git(
                &["add", "-A", "--", file_path],
                repo_root,
                &GitRunOptions::default(),
            )?;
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
