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
