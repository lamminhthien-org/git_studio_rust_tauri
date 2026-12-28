use super::exec::{resolve_repo_root, resolve_safe_path, run_git_bounded, STATUS_MAX_BYTES};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;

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
fn format_unix_timestamp_utc(secs: i64) -> String {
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::exec::run_git;
    use crate::git::GitRunOptions;
    use std::fs;
    use std::path::PathBuf;
    use uuid::Uuid;

    struct TempRepo {
        path: PathBuf,
    }

    impl TempRepo {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("git-studio-blame-test-{}", Uuid::new_v4()));
            fs::create_dir_all(&path).expect("create temp dir");
            let opts = GitRunOptions::default();
            run_git(&["init"], &path, &opts).expect("git init");
            run_git(&["config", "user.name", "Alice Tester"], &path, &opts).expect("config name");
            run_git(&["config", "user.email", "alice@example.com"], &path, &opts)
                .expect("config email");
            Self { path }
        }

        fn path_str(&self) -> &str {
            self.path.to_str().expect("utf8 path")
        }

        fn commit_file(&self, rel: &str, content: &str, msg: &str) -> String {
            let full = self.path.join(rel);
            if let Some(parent) = full.parent() {
                fs::create_dir_all(parent).expect("create parent");
            }
            fs::write(&full, content).expect("write file");
            let opts = GitRunOptions::default();
            run_git(&["add", rel], &self.path, &opts).expect("git add");
            run_git(&["commit", "-m", msg], &self.path, &opts).expect("git commit");
            let (sha, _) = run_git(&["rev-parse", "HEAD"], &self.path, &opts).expect("rev-parse");
            sha.trim().to_string()
        }
    }

    impl Drop for TempRepo {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    #[test]
    fn test_format_unix_timestamp_utc() {
        assert_eq!(format_unix_timestamp_utc(0), "1970-01-01");
        assert_eq!(format_unix_timestamp_utc(1_700_000_000), "2023-11-14");
    }

    #[test]
    fn test_git_blame_file_multiple_commits() {
        let repo = TempRepo::new();
        let sha1 = repo.commit_file("hello.txt", "line one\nline two\n", "Initial commit");
        let sha2 = repo.commit_file(
            "hello.txt",
            "line one\nline two edited\nline three\n",
            "Second commit",
        );

        let lines = git_blame_file(repo.path_str(), "hello.txt", None).expect("blame failed");
        assert_eq!(lines.len(), 3);

        assert_eq!(lines[0].line_number, 1);
        assert_eq!(lines[0].sha, sha1);
        assert_eq!(lines[0].short_sha, &sha1[..7]);
        assert_eq!(lines[0].author, "Alice Tester");
        assert_eq!(lines[0].summary, "Initial commit");
        assert_eq!(lines[0].content, "line one");
        assert_eq!(lines[0].date.len(), 10);

        assert_eq!(lines[1].line_number, 2);
        assert_eq!(lines[1].sha, sha2);
        assert_eq!(lines[1].summary, "Second commit");
        assert_eq!(lines[1].content, "line two edited");

        assert_eq!(lines[2].line_number, 3);
        assert_eq!(lines[2].sha, sha2);
        assert_eq!(lines[2].summary, "Second commit");
        assert_eq!(lines[2].content, "line three");

        // Blame at first revision should only have 2 lines from sha1
        let rev_lines =
            git_blame_file(repo.path_str(), "hello.txt", Some(&sha1)).expect("blame rev failed");
        assert_eq!(rev_lines.len(), 2);
        assert_eq!(rev_lines[1].content, "line two");
    }

    #[test]
    fn test_git_file_history_multiple_commits_and_limit() {
        let repo = TempRepo::new();
        let sha1 = repo.commit_file("app.rs", "fn main() {}\n", "feat: initial");
        let sha2 = repo.commit_file("app.rs", "fn main() { println!(\"hi\"); }\n", "feat: greet");
        let sha3 = repo.commit_file("app.rs", "fn main() { println!(\"bye\"); }\n", "fix: bye");

        let history =
            git_file_history(repo.path_str(), "app.rs", None).expect("file history failed");
        assert_eq!(history.len(), 3);
        assert_eq!(history[0].sha, sha3);
        assert_eq!(history[0].subject, "fix: bye");
        assert_eq!(history[0].author, "Alice Tester");
        assert_eq!(history[0].date.len(), 10);
        assert_eq!(history[1].sha, sha2);
        assert_eq!(history[2].sha, sha1);

        let limited =
            git_file_history(repo.path_str(), "app.rs", Some(2)).expect("limited history failed");
        assert_eq!(limited.len(), 2);
        assert_eq!(limited[0].sha, sha3);
        assert_eq!(limited[1].sha, sha2);
    }
}
