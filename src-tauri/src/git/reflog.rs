use super::exec::{resolve_repo_root, run_git};
use super::GitRunOptions;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReflogEntry {
    pub selector: String,
    pub sha: String,
    pub short_sha: String,
    pub action: String,
    pub message: String,
    pub date: String,
    pub author: String,
}

fn parse_reflog_subject(subject: &str) -> (String, String) {
    let trimmed = subject.trim();
    if let Some((action, msg)) = trimmed.split_once(':') {
        (action.trim().to_string(), msg.trim().to_string())
    } else {
        (trimmed.to_string(), String::new())
    }
}

pub fn list_reflog(repo_path: &str, limit: Option<usize>) -> Result<Vec<ReflogEntry>, String> {
    let root = resolve_repo_root(repo_path)?;
    let root_path = Path::new(&root);
    let max_count = limit.unwrap_or(200).clamp(1, 2000);
    let max_str = max_count.to_string();

    let opts = GitRunOptions {
        no_optional_locks: true,
        ..Default::default()
    };

    let output = match run_git(
        &[
            "reflog",
            "-n",
            &max_str,
            "--format=%gd%x1f%H%x1f%h%x1f%gs%x1f%cI%x1f%an",
        ],
        root_path,
        &opts,
    ) {
        Ok((stdout, _)) => stdout,
        Err(err) => {
            let lower = err.to_lowercase();
            if lower.contains("does not have any commits yet")
                || lower.contains("bad default revision")
                || lower.contains("ambiguous argument 'head'")
                || lower.contains("unknown revision")
            {
                return Ok(Vec::new());
            }
            return Err(err);
        }
    };

    if output.trim().is_empty() {
        return Ok(Vec::new());
    }

    let mut entries = Vec::new();
    for line in output.lines() {
        let trimmed = line.trim_end_matches('\r');
        if trimmed.is_empty() {
            continue;
        }
        let parts: Vec<&str> = trimmed.split('\x1f').collect();
        if parts.len() < 6 {
            continue;
        }
        let (action, message) = parse_reflog_subject(parts[3]);
        entries.push(ReflogEntry {
            selector: parts[0].to_string(),
            sha: parts[1].to_string(),
            short_sha: parts[2].to_string(),
            action,
            message,
            date: parts[4].to_string(),
            author: parts[5].to_string(),
        });
    }

    Ok(entries)
}

pub fn recover_reflog_branch(
    repo_path: &str,
    branch_name: &str,
    target_sha: &str,
) -> Result<String, String> {
    let clean_branch = branch_name.trim();
    if clean_branch.is_empty() {
        return Err("Branch name cannot be empty.".to_string());
    }
    if clean_branch.starts_with('-') {
        return Err("Branch name cannot start with '-'.".to_string());
    }

    let clean_target = target_sha.trim();
    if clean_target.is_empty() {
        return Err("Target commit SHA cannot be empty.".to_string());
    }
    if clean_target.starts_with('-') {
        return Err("Target commit SHA cannot start with '-'.".to_string());
    }

    let root = resolve_repo_root(repo_path)?;
    let root_path = Path::new(&root);

    run_git(
        &["checkout", "-b", clean_branch, clean_target],
        root_path,
        &GitRunOptions::default(),
    )?;

    Ok(format!(
        "Created and checked out branch '{clean_branch}' at {clean_target}."
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use uuid::Uuid;

    struct TempRepo {
        dir: PathBuf,
    }

    impl TempRepo {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("git-studio-reflog-test-{}", Uuid::new_v4()));
            fs::create_dir_all(&dir).expect("create temp repo dir");
            run_git(&["init"], &dir, &GitRunOptions::default()).expect("git init");
            run_git(
                &["config", "user.name", "Test User"],
                &dir,
                &GitRunOptions::default(),
            )
            .expect("config user.name");
            run_git(
                &["config", "user.email", "test@example.com"],
                &dir,
                &GitRunOptions::default(),
            )
            .expect("config user.email");
            Self { dir }
        }

        fn path_str(&self) -> &str {
            self.dir.to_str().expect("valid utf8 path")
        }

        fn commit_file(&self, name: &str, content: &str, message: &str) {
            fs::write(self.dir.join(name), content).expect("write file");
            run_git(&["add", name], &self.dir, &GitRunOptions::default()).expect("git add");
            run_git(
                &["commit", "-m", message],
                &self.dir,
                &GitRunOptions::default(),
            )
            .expect("git commit");
        }
    }

    impl Drop for TempRepo {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.dir);
        }
    }

    #[test]
    fn test_list_reflog_empty_repo() {
        let repo = TempRepo::new();
        let entries = list_reflog(repo.path_str(), Some(20)).expect("empty reflog should succeed");
        assert!(entries.is_empty());
    }

    #[test]
    fn test_list_reflog_and_recover_branch() {
        let repo = TempRepo::new();
        repo.commit_file("a.txt", "first\n", "Initial commit");
        repo.commit_file("b.txt", "second\n", "Second commit");

        let entries = list_reflog(repo.path_str(), Some(10)).expect("list reflog");
        assert!(entries.len() >= 2);
        assert_eq!(entries[0].selector, "HEAD@{0}");
        assert_eq!(entries[0].action, "commit");
        assert_eq!(entries[0].message, "Second commit");
        assert_eq!(entries[0].author, "Test User");
        assert!(!entries[0].sha.is_empty());
        assert!(!entries[0].short_sha.is_empty());
        assert!(!entries[0].date.is_empty());

        let first_sha = entries[1].sha.clone();
        let msg = recover_reflog_branch(repo.path_str(), "recovered-branch", &first_sha)
            .expect("recover branch");
        assert!(msg.contains("recovered-branch"));

        let (branch_out, _) = run_git(
            &["rev-parse", "--abbrev-ref", "HEAD"],
            &repo.dir,
            &GitRunOptions::default(),
        )
        .expect("check branch");
        assert_eq!(branch_out.trim(), "recovered-branch");

        let (head_sha, _) = run_git(
            &["rev-parse", "HEAD"],
            &repo.dir,
            &GitRunOptions::default(),
        )
        .expect("check head sha");
        assert_eq!(head_sha.trim(), first_sha);
    }

    #[test]
    fn test_recover_reflog_branch_validation() {
        let repo = TempRepo::new();
        assert!(recover_reflog_branch(repo.path_str(), "", "abc1234").is_err());
        assert!(recover_reflog_branch(repo.path_str(), "   ", "abc1234").is_err());
        assert!(recover_reflog_branch(repo.path_str(), "-bad", "abc1234").is_err());
        assert!(recover_reflog_branch(repo.path_str(), "good-branch", "").is_err());
        assert!(recover_reflog_branch(repo.path_str(), "good-branch", "-bad").is_err());
    }
}
