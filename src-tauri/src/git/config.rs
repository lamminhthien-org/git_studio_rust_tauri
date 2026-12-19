use super::exec::{bytes_to_string_lossy, enhanced_path, parse_git_config_regexp};
use super::{run_git, GitRunOptions};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::process::Command;

pub fn set_repo_identity(repo_root: &Path, name: &str, email: &str) -> Result<(), String> {
    if !name.trim().is_empty() {
        run_git(&["config", "user.name", name.trim()], repo_root, &GitRunOptions::default())?;
    }
    if !email.trim().is_empty() {
        run_git(&["config", "user.email", email.trim()], repo_root, &GitRunOptions::default())?;
    }
    Ok(())
}


#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoSettings {
    pub remote_url: String,
    pub gitignore: String,
    pub git_user_name: String,
    pub git_user_email: String,
}

fn write_git_config_local(repo_path: &str, key: &str, value: &str) -> Result<(), String> {
    let trimmed = value.trim();
    let cwd = Path::new(repo_path);
    let opts = GitRunOptions::default();
    if trimmed.is_empty() {
        let _ = run_git(&["config", "--local", "--unset", key], cwd, &opts);
        Ok(())
    } else {
        run_git(&["config", "--local", key, trimmed], cwd, &opts)?;
        Ok(())
    }
}

pub fn get_repo_settings(repo_path: &str) -> Result<RepoSettings, String> {
    let cwd = Path::new(repo_path);
    let opts = GitRunOptions::default();

    let mut remote_url = String::new();
    let mut git_user_name = String::new();
    let mut git_user_email = String::new();

    if let Ok((out, _)) = run_git(
        &[
            "config",
            "--local",
            "--get-regexp",
            "^(user\\.(name|email)|remote\\.origin\\.url)$",
        ],
        cwd,
        &opts,
    ) {
        for (key, val) in parse_git_config_regexp(&out) {
            if key.eq_ignore_ascii_case("remote.origin.url") {
                remote_url = val;
            } else if key.eq_ignore_ascii_case("user.name") {
                git_user_name = val;
            } else if key.eq_ignore_ascii_case("user.email") {
                git_user_email = val;
            }
        }
    }

    let gitignore_path = cwd.join(".gitignore");
    let gitignore = if gitignore_path.exists() {
        fs::read_to_string(&gitignore_path)
            .map_err(|e| format!("Failed to read .gitignore: {}", e))?
    } else {
        String::new()
    };

    Ok(RepoSettings {
        remote_url,
        gitignore,
        git_user_name,
        git_user_email,
    })
}

pub fn save_repo_settings(
    repo_path: &str,
    remote_url: &str,
    gitignore: &str,
    git_user_name: &str,
    git_user_email: &str,
) -> Result<(), String> {
    let cwd = Path::new(repo_path);
    let opts = GitRunOptions::default();
    let trimmed_url = remote_url.trim();
    let has_origin = run_git(&["remote", "get-url", "origin"], cwd, &opts).is_ok();
    if trimmed_url.is_empty() {
        if has_origin {
            run_git(&["remote", "remove", "origin"], cwd, &opts)?;
        }
    } else if has_origin {
        run_git(&["remote", "set-url", "origin", trimmed_url], cwd, &opts)?;
    } else {
        run_git(&["remote", "add", "origin", trimmed_url], cwd, &opts)?;
    }

    let gitignore_path = cwd.join(".gitignore");
    if !gitignore.is_empty() || gitignore_path.exists() {
        fs::write(&gitignore_path, gitignore)
            .map_err(|e| format!("Failed to write .gitignore: {}", e))?;
    }

    write_git_config_local(repo_path, "user.name", git_user_name)?;
    write_git_config_local(repo_path, "user.email", git_user_email)?;

    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalGitConfig {
    pub user_name: String,
    pub user_email: String,
    pub init_default_branch: String,
}

fn write_git_config_global(key: &str, value: &str) -> Result<(), String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        let _ = Command::new("git")
            .env("PATH", enhanced_path())
            .args(["config", "--global", "--unset", key])
            .output();
        return Ok(());
    }
    let out = Command::new("git")
        .env("PATH", enhanced_path())
        .args(["config", "--global", key, trimmed])
        .output()
        .map_err(|e| format!("Failed to write global git config {key}: {e}"))?;
    if !out.status.success() {
        let stderr = bytes_to_string_lossy(out.stderr);
        let stderr = stderr.trim();
        return Err(if stderr.is_empty() {
            format!("Failed to write global git config {key}")
        } else {
            stderr.to_string()
        });
    }
    Ok(())
}

pub fn get_global_git_config() -> GlobalGitConfig {
    let mut user_name = String::new();
    let mut user_email = String::new();
    let mut init_default_branch = String::new();

    let out = Command::new("git")
        .env("PATH", enhanced_path())
        .args([
            "config",
            "--global",
            "--get-regexp",
            "^(user\\.(name|email)|init\\.defaultBranch)$",
        ])
        .output();

    if let Ok(o) = out {
        if o.status.success() {
            let stdout = bytes_to_string_lossy(o.stdout);
            for (key, val) in parse_git_config_regexp(&stdout) {
                if key.eq_ignore_ascii_case("user.name") {
                    user_name = val;
                } else if key.eq_ignore_ascii_case("user.email") {
                    user_email = val;
                } else if key.eq_ignore_ascii_case("init.defaultbranch") {
                    init_default_branch = val;
                }
            }
        }
    }

    GlobalGitConfig {
        user_name,
        user_email,
        init_default_branch,
    }
}

pub fn set_global_git_config(
    user_name: &str,
    user_email: &str,
    init_default_branch: &str,
) -> Result<GlobalGitConfig, String> {
    write_git_config_global("user.name", user_name)?;
    write_git_config_global("user.email", user_email)?;
    write_git_config_global("init.defaultBranch", init_default_branch)?;
    Ok(GlobalGitConfig {
        user_name: user_name.trim().to_string(),
        user_email: user_email.trim().to_string(),
        init_default_branch: init_default_branch.trim().to_string(),
    })
}

