use super::exec::{resolve_repo_root, resolve_safe_path, run_git_bounded, STATUS_MAX_BYTES};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;

#[cfg(test)]
mod tests;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlameLine {
    pub line_number: usize,
    pub sha: String,
    pub short_sha: String,
    pub author: String,
    pub date: String,
    pub summary: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileHistoryEntry {
    pub sha: String,
    pub short_sha: String,
    pub author: String,
    pub date: String,
    pub subject: String,
}

#[derive(Debug, Clone, Default)]
struct CommitMeta {
    author: String,
    date: String,
    summary: String,
}

/// Convert a Unix timestamp (seconds since 1970-01-01T00:00:00Z) to `YYYY-MM-DD` in UTC
/// using Howard Hinnant's civil-from-days algorithm.
pub(super) fn format_unix_timestamp_utc(secs: i64) -> String {
    let days = secs.div_euclid(86_400);
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    format!("{year:04}-{m:02}-{d:02}")
}

fn parse_blame_porcelain(output: &str) -> Vec<BlameLine> {
    let mut result = Vec::new();
    let mut cache: HashMap<String, CommitMeta> = HashMap::new();

    let mut current_sha = String::new();
    let mut current_line_num: usize = 0;
    let mut current_author: Option<String> = None;
    let mut current_date: Option<String> = None;
    let mut current_summary: Option<String> = None;

    for raw_line in output.lines() {
        if let Some(content) = raw_line.strip_prefix('\t') {
            let meta = cache.entry(current_sha.clone()).or_default();
            if let Some(a) = current_author.take() {
                meta.author = a;
            }
            if let Some(d) = current_date.take() {
                meta.date = d;
            }
            if let Some(s) = current_summary.take() {
                meta.summary = s;
            }

            let short_sha: String = current_sha.chars().take(7).collect();
            result.push(BlameLine {
                line_number: current_line_num,
                sha: current_sha.clone(),
                short_sha,
                author: meta.author.clone(),
                date: meta.date.clone(),
                summary: meta.summary.clone(),
                content: content.to_string(),
            });

            current_sha.clear();
            current_line_num = 0;
            continue;
        }

        if current_sha.is_empty() {
            let mut parts = raw_line.split_whitespace();
            if let (Some(sha), Some(_orig), Some(final_line)) =
                (parts.next(), parts.next(), parts.next())
            {
                if sha.len() >= 7 && sha.chars().all(|c| c.is_ascii_hexdigit()) {
                    current_sha = sha.to_string();
                    current_line_num = final_line.parse::<usize>().unwrap_or(result.len() + 1);
                }
            }
            continue;
        }

        if let Some(val) = raw_line.strip_prefix("author ") {
            current_author = Some(val.to_string());
        } else if let Some(val) = raw_line.strip_prefix("author-time ") {
            let formatted = val
                .trim()
                .parse::<i64>()
                .map(format_unix_timestamp_utc)
                .unwrap_or_else(|_| val.trim().to_string());
            current_date = Some(formatted);
        } else if let Some(val) = raw_line.strip_prefix("summary ") {
            current_summary = Some(val.to_string());
        }
    }

    result
}

pub fn git_blame_file(
    repo_path: &str,
    file_path: &str,
    rev: Option<&str>,
) -> Result<Vec<BlameLine>, String> {
    let trimmed_file = file_path.trim();
    if trimmed_file.is_empty() {
        return Err("File path is required.".to_string());
    }

    let root = resolve_repo_root(repo_path)?;
    let root_path = Path::new(&root);
    let _ = resolve_safe_path(root_path, trimmed_file)?;

    let mut args = vec!["blame", "--line-porcelain"];
    if let Some(r) = rev.map(str::trim).filter(|s| !s.is_empty()) {
        args.push(r);
    }
    args.push("--");
    args.push(trimmed_file);

    let output = run_git_bounded(root_path, &args, STATUS_MAX_BYTES)?;
    Ok(parse_blame_porcelain(&output.stdout))
}

pub fn git_file_history(
    repo_path: &str,
    file_path: &str,
    limit: Option<usize>,
) -> Result<Vec<FileHistoryEntry>, String> {
    let trimmed_file = file_path.trim();
    if trimmed_file.is_empty() {
        return Err("File path is required.".to_string());
    }

    let root = resolve_repo_root(repo_path)?;
    let root_path = Path::new(&root);
    let _ = resolve_safe_path(root_path, trimmed_file)?;

    let max_count = limit.unwrap_or(100).clamp(1, 1000).to_string();
    let args = [
        "log",
        "--follow",
        "-n",
        &max_count,
        "--date=short",
        "--format=%H%x1f%h%x1f%an%x1f%ad%x1f%s",
        "--",
        trimmed_file,
    ];

    let output = run_git_bounded(root_path, &args, STATUS_MAX_BYTES)?;
    let entries = output
        .stdout
        .lines()
        .filter_map(|line| {
            let trimmed = line.trim_end_matches('\r');
            if trimmed.is_empty() {
                return None;
            }
            let parts: Vec<&str> = trimmed.split('\x1f').collect();
            if parts.len() < 5 {
                return None;
            }
            Some(FileHistoryEntry {
                sha: parts[0].to_string(),
                short_sha: parts[1].to_string(),
                author: parts[2].to_string(),
                date: parts[3].to_string(),
                subject: parts[4].to_string(),
            })
        })
        .collect();

    Ok(entries)
}
