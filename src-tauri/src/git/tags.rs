use super::{run_git, GitRunOptions};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TagInfo {
    pub name: String,
    pub sha: String,
    pub short_sha: String,
    pub date: String,
    pub message: String,
    pub is_annotated: bool,
    pub tagger: String,
}

fn combine_output(stdout: &str, stderr: &str) -> String {
    [stdout.trim(), stderr.trim()]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

pub fn list_tags(repo_path: &str) -> Result<Vec<TagInfo>, String> {
    let repo_root = Path::new(repo_path);
    let format =
        "--format=%(refname:short)%1f%(objectname)%1f%(objecttype)%1f%(creatordate:iso-strict)%1f%(subject)%1f%(taggername)";
    let (stdout, _) = match run_git(
        &["tag", "-l", "--sort=-creatordate", format],
        repo_root,
        &GitRunOptions {
            no_optional_locks: true,
            ..Default::default()
        },
    ) {
        Ok(out) => out,
        Err(err) => {
            let lower = err.to_lowercase();
            if lower.contains("does not have any commits")
                || lower.contains("not a valid object name")
            {
                return Ok(Vec::new());
            }
            return Err(err);
        }
    };

    if stdout.trim().is_empty() {
        return Ok(Vec::new());
    }

    let tags = stdout
        .lines()
        .filter(|line| !line.trim().is_empty())
        .filter_map(|line| {
            let parts: Vec<&str> = line.split('\x1f').collect();
            let name = parts.first().copied().unwrap_or("").trim().to_string();
            if name.is_empty() {
                return None;
            }
            let sha = parts.get(1).copied().unwrap_or("").trim().to_string();
            let short_sha: String = sha.chars().take(7).collect();
            let object_type = parts.get(2).copied().unwrap_or("").trim();
            let date = parts.get(3).copied().unwrap_or("").trim().to_string();
            let message = parts.get(4).copied().unwrap_or("").trim().to_string();
            let tagger = parts.get(5).copied().unwrap_or("").trim().to_string();
            Some(TagInfo {
                name,
                sha,
                short_sha,
                date,
                message,
                is_annotated: object_type == "tag",
                tagger,
            })
        })
        .collect();

    Ok(tags)
}

pub fn delete_tag(
    repo_path: &str,
    name: &str,
    delete_remote: bool,
    account_id: Option<&str>,
) -> Result<(), String> {
    let clean_name = name.trim();
    if clean_name.is_empty() {
        return Err("Tag name is required.".to_string());
    }

    let repo_root = Path::new(repo_path);
    run_git(&["tag", "-d", clean_name], repo_root, &GitRunOptions::default())?;

    if delete_remote {
        let refspec = format!(":refs/tags/{clean_name}");
        run_git(
            &["push", "origin", &refspec],
            repo_root,
            &GitRunOptions {
                account_id: account_id.map(str::to_string),
                ..Default::default()
            },
        )?;
    }

    Ok(())
}

pub fn push_tag(
    repo_path: &str,
    name: Option<&str>,
    account_id: Option<&str>,
) -> Result<String, String> {
    let repo_root = Path::new(repo_path);
    let opts = GitRunOptions {
        account_id: account_id.map(str::to_string),
        ..Default::default()
    };

    let (stdout, stderr) = match name.map(str::trim).filter(|n| !n.is_empty()) {
        Some(tag_name) => {
            let refspec = format!("refs/tags/{tag_name}");
            run_git(&["push", "origin", &refspec], repo_root, &opts)?
        }
        None => run_git(&["push", "origin", "--tags"], repo_root, &opts)?,
    };

    Ok(combine_output(&stdout, &stderr))
}

pub fn checkout_tag(repo_path: &str, name: &str) -> Result<String, String> {
    let clean_name = name.trim();
    if clean_name.is_empty() {
        return Err("Tag name is required.".to_string());
    }

    let repo_root = Path::new(repo_path);
    let target = format!("tags/{clean_name}");
    let (stdout, stderr) = run_git(&["checkout", &target], repo_root, &GitRunOptions::default())?;
    Ok(combine_output(&stdout, &stderr))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use uuid::Uuid;

    struct TempRepo {
        path: PathBuf,
    }

    impl TempRepo {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("git-studio-tags-test-{}", Uuid::new_v4()));
            fs::create_dir_all(&path).expect("create temp dir");
            run_git(&["init", "-b", "main"], &path, &GitRunOptions::default()).expect("git init");
            run_git(
                &["config", "user.name", "Test User"],
                &path,
                &GitRunOptions::default(),
            )
            .expect("config user.name");
            run_git(
                &["config", "user.email", "test@example.com"],
                &path,
                &GitRunOptions::default(),
            )
            .expect("config user.email");
            Self { path }
        }

        fn path_str(&self) -> String {
            self.path.to_string_lossy().to_string()
        }

        fn commit_file(&self, file_name: &str, content: &str, msg: &str) {
            fs::write(self.path.join(file_name), content).expect("write file");
            run_git(&["add", file_name], &self.path, &GitRunOptions::default()).expect("git add");
            run_git(
                &["commit", "-m", msg],
                &self.path,
                &GitRunOptions::default(),
            )
            .expect("git commit");
        }
    }

    impl Drop for TempRepo {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    #[test]
    fn list_tags_empty_repo_returns_empty_vec() {
        let repo = TempRepo::new();
        let tags = list_tags(&repo.path_str()).expect("list_tags on empty repo");
        assert!(tags.is_empty());
    }

    #[test]
    fn list_tags_lightweight_and_annotated() {
        let repo = TempRepo::new();
        repo.commit_file("a.txt", "hello\n", "Initial commit");
        run_git(&["tag", "v0.1.0"], &repo.path, &GitRunOptions::default()).expect("lightweight tag");

        repo.commit_file("b.txt", "world\n", "Second commit");
        run_git(
            &["tag", "-a", "v1.0.0", "-m", "Release 1.0.0"],
            &repo.path,
            &GitRunOptions::default(),
        )
        .expect("annotated tag");

        let tags = list_tags(&repo.path_str()).expect("list_tags");
        assert_eq!(tags.len(), 2);

        let annotated = tags.iter().find(|t| t.name == "v1.0.0").expect("v1.0.0 present");
        assert!(annotated.is_annotated);
        assert_eq!(annotated.message, "Release 1.0.0");
        assert_eq!(annotated.tagger, "Test User");
        assert_eq!(annotated.short_sha.len(), 7);
        assert!(annotated.sha.starts_with(&annotated.short_sha));
        assert!(!annotated.date.is_empty());

        let lightweight = tags.iter().find(|t| t.name == "v0.1.0").expect("v0.1.0 present");
        assert!(!lightweight.is_annotated);
        assert_eq!(lightweight.message, "Initial commit");
        assert_eq!(lightweight.tagger, "");
        assert_eq!(lightweight.short_sha.len(), 7);
    }

    #[test]
    fn checkout_tag_and_delete_tag_work() {
        let repo = TempRepo::new();
        repo.commit_file("a.txt", "v1\n", "Commit 1");
        run_git(&["tag", "v1.0"], &repo.path, &GitRunOptions::default()).expect("tag v1.0");
        repo.commit_file("a.txt", "v2\n", "Commit 2");

        assert!(checkout_tag(&repo.path_str(), "   ").is_err());
        checkout_tag(&repo.path_str(), "v1.0").expect("checkout v1.0");
        let content = fs::read_to_string(repo.path.join("a.txt")).expect("read a.txt");
        assert_eq!(content, "v1\n");

        assert!(delete_tag(&repo.path_str(), "", false, None).is_err());
        delete_tag(&repo.path_str(), "v1.0", false, None).expect("delete v1.0");

        let tags = list_tags(&repo.path_str()).expect("list_tags after delete");
        assert!(tags.is_empty());
    }
}
