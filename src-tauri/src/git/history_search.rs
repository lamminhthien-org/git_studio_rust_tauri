use crate::git::exec::run_git;
use crate::git::{CommitInfo, GitRunOptions};
use std::path::Path;

const LOG_FORMAT: &str = "--format=%H%x1f%h%x1f%an%x1f%ae%x1f%ar%x1f%s%x1f%D%x1e";

fn parse_commits(stdout: &str) -> Vec<CommitInfo> {
    stdout
        .split('\x1e')
        .map(|r| r.trim())
        .filter(|r| !r.is_empty())
        .map(|rec| {
            let parts: Vec<&str> = rec.split('\x1f').collect();
            CommitInfo {
                sha: parts.first().copied().unwrap_or("").to_string(),
                short_sha: parts.get(1).copied().unwrap_or("").to_string(),
                author: parts.get(2).copied().unwrap_or("").to_string(),
                email: parts.get(3).copied().unwrap_or("").to_string(),
                relative_date: parts.get(4).copied().unwrap_or("").to_string(),
                subject: parts.get(5).copied().unwrap_or("").to_string(),
                refs: parts.get(6).copied().unwrap_or("").to_string(),
                unpushed: false,
            }
        })
        .collect()
}

fn looks_like_sha_prefix(s: &str) -> bool {
    (4..=40).contains(&s.len()) && s.chars().all(|c| c.is_ascii_hexdigit())
}

pub fn search_commits(
    repo_path: &str,
    branch: Option<&str>,
    query: Option<&str>,
    author: Option<&str>,
    path_filter: Option<&str>,
    limit: Option<usize>,
) -> Result<Vec<CommitInfo>, String> {
    let repo_root = Path::new(repo_path);
    let safe_limit = limit.unwrap_or(100).clamp(1, 500);
    let limit_str = safe_limit.to_string();

    let target_ref = branch
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("HEAD");
    let clean_query = query.map(str::trim).filter(|s| !s.is_empty());
    let clean_author = author.map(str::trim).filter(|s| !s.is_empty());
    let clean_path = path_filter.map(str::trim).filter(|s| !s.is_empty());

    let grep_arg = clean_query.map(|q| format!("--grep={q}"));
    let author_arg = clean_author.map(|a| format!("--author={a}"));

    let mut args: Vec<&str> = vec!["log", target_ref, "-n", &limit_str, LOG_FORMAT];
    if let Some(ref g) = grep_arg {
        args.push(g.as_str());
        args.push("--regexp-ignore-case");
        args.push("--fixed-strings");
    }
    if let Some(ref a) = author_arg {
        args.push(a.as_str());
        if grep_arg.is_none() {
            args.push("--regexp-ignore-case");
        }
    }
    args.push("--");
    if let Some(p) = clean_path {
        args.push(p);
    }

    let mut commits = match run_git(&args, repo_root, &GitRunOptions::default()) {
        Ok((stdout, _)) => parse_commits(&stdout),
        Err(err) => {
            if err.to_lowercase().contains("does not have any commits yet") {
                return Ok(vec![]);
            }
            return Err(err);
        }
    };

    // If query looks like a hex SHA prefix (4..=40 hex chars), check if git log -n 1 matches it
    // and include it if not already present in results.
    if let Some(q) = clean_query {
        if looks_like_sha_prefix(q) {
            let mut sha_args: Vec<&str> = vec!["log", "-n", "1", LOG_FORMAT];
            if let Some(ref a) = author_arg {
                sha_args.push(a.as_str());
                sha_args.push("--regexp-ignore-case");
            }
            sha_args.push(q);
            sha_args.push("--");
            if let Some(p) = clean_path {
                sha_args.push(p);
            }

            if let Ok((sha_out, _)) = run_git(&sha_args, repo_root, &GitRunOptions::default()) {
                for commit in parse_commits(&sha_out) {
                    if !commits.iter().any(|c| c.sha == commit.sha) {
                        commits.insert(0, commit);
                        if commits.len() > safe_limit {
                            commits.truncate(safe_limit);
                        }
                    }
                }
            }
        }
    }

    Ok(commits)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use std::process::Command;
    use uuid::Uuid;

    struct TempRepo {
        path: PathBuf,
    }

    impl TempRepo {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("git-studio-history-search-{}", Uuid::new_v4()));
            fs::create_dir_all(&path).expect("create temp repo dir");
            let repo = Self { path };
            repo.git(&["init", "-b", "main"]);
            repo.git(&["config", "user.name", "Alice Developer"]);
            repo.git(&["config", "user.email", "alice@example.com"]);
            repo
        }

        fn git(&self, args: &[&str]) -> String {
            let output = Command::new("git")
                .args(args)
                .current_dir(&self.path)
                .output()
                .expect("run git command");
            assert!(
                output.status.success(),
                "git {:?} failed: {}",
                args,
                String::from_utf8_lossy(&output.stderr)
            );
            String::from_utf8_lossy(&output.stdout).trim().to_string()
        }

        fn commit_file(&self, rel_path: &str, content: &str, message: &str, author: Option<(&str, &str)>) -> String {
            let full = self.path.join(rel_path);
            if let Some(parent) = full.parent() {
                fs::create_dir_all(parent).expect("create parent dir");
            }
            fs::write(&full, content).expect("write file");
            self.git(&["add", rel_path]);
            let mut cmd = Command::new("git");
            cmd.args(["commit", "-m", message]).current_dir(&self.path);
            if let Some((name, email)) = author {
                cmd.env("GIT_AUTHOR_NAME", name)
                    .env("GIT_AUTHOR_EMAIL", email)
                    .env("GIT_COMMITTER_NAME", name)
                    .env("GIT_COMMITTER_EMAIL", email);
            }
            let output = cmd.output().expect("git commit");
            assert!(
                output.status.success(),
                "git commit failed: {}",
                String::from_utf8_lossy(&output.stderr)
            );
            self.git(&["rev-parse", "HEAD"])
        }

        fn path_str(&self) -> &str {
            self.path.to_str().expect("utf-8 temp path")
        }
    }

    impl Drop for TempRepo {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    #[test]
    fn search_by_message_case_insensitive() {
        let repo = TempRepo::new();
        repo.commit_file("a.txt", "1", "Initial setup", None);
        repo.commit_file("b.txt", "2", "Fix authentication bug", None);
        repo.commit_file("c.txt", "3", "Add README", None);

        let results = search_commits(repo.path_str(), None, Some("AUTH"), None, None, None)
            .expect("search by message");
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].subject, "Fix authentication bug");
    }

    #[test]
    fn search_by_author() {
        let repo = TempRepo::new();
        repo.commit_file("a.txt", "1", "Alice commit", Some(("Alice Developer", "alice@example.com")));
        repo.commit_file("b.txt", "2", "Bob commit", Some(("Bob Builder", "bob@example.com")));

        let results = search_commits(repo.path_str(), None, None, Some("bob"), None, None)
            .expect("search by author");
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].author, "Bob Builder");
        assert_eq!(results[0].subject, "Bob commit");
    }

    #[test]
    fn search_by_file_path() {
        let repo = TempRepo::new();
        repo.commit_file("src/main.rs", "fn main() {}", "Add main", None);
        repo.commit_file("docs/guide.md", "# Guide", "Add guide", None);
        repo.commit_file("src/main.rs", "fn main() { println!(); }", "Update main", None);

        let results = search_commits(repo.path_str(), None, None, None, Some("src/main.rs"), None)
            .expect("search by path");
        assert_eq!(results.len(), 2);
        assert_eq!(results[0].subject, "Update main");
        assert_eq!(results[1].subject, "Add main");
    }

    #[test]
    fn search_by_sha_prefix() {
        let repo = TempRepo::new();
        let sha1 = repo.commit_file("a.txt", "1", "First commit", None);
        repo.commit_file("b.txt", "2", "Second commit", None);

        let prefix = &sha1[..7];
        let results = search_commits(repo.path_str(), None, Some(prefix), None, None, None)
            .expect("search by sha prefix");
        assert!(
            results.iter().any(|c| c.sha == sha1),
            "expected commit {} in results {:?}",
            sha1,
            results
        );
    }
}
