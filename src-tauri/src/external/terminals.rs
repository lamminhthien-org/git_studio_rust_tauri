use std::path::Path;
use std::process::Command;

use super::spawn_and_reap;

pub fn open_in_ghostty(repo_path: &str) -> Result<(), String> {
    let mut cmd = Command::new("open");
    cmd.args(["-a", "Ghostty", repo_path]);
    spawn_and_reap(cmd).map_err(|e| format!("Failed to open Ghostty: {e}"))
}

pub fn open_in_terminal(repo_path: &str) -> Result<(), String> {
    let mut cmd = Command::new("open");
    cmd.args(["-a", "Terminal", repo_path]);
    spawn_and_reap(cmd).map_err(|e| format!("Failed to open Terminal: {e}"))
}

pub fn open_in_finder(repo_path: &str) -> Result<(), String> {
    let mut cmd = Command::new("open");
    cmd.arg(repo_path);
    spawn_and_reap(cmd).map_err(|e| format!("Failed to open Finder: {e}"))
}

pub fn open_in_github(repo_path: &str) -> Result<(), String> {
    open_in_github_subpath(repo_path, None)
}

pub fn open_in_github_path(repo_path: &str, subpath: &str) -> Result<(), String> {
    open_in_github_subpath(repo_path, Some(subpath))
}

fn open_in_github_subpath(repo_path: &str, subpath: Option<&str>) -> Result<(), String> {
    open_in_github_subpath_with_git("git", repo_path, subpath)
}

pub(super) fn open_in_github_subpath_with_git(
    git_bin: &str,
    repo_path: &str,
    subpath: Option<&str>,
) -> Result<(), String> {
    let mut cmd = if git_bin == "git" {
        crate::git::git_command(None)
    } else {
        let mut c = Command::new(git_bin);
        c.env("PATH", crate::git::enhanced_path());
        c
    };
    let out = cmd
        .args(["-C", repo_path, "remote", "-v"])
        .output()
        .map_err(|e| format!("Failed to run git: {e}"))?;
    let text = String::from_utf8_lossy(&out.stdout);
    let mut urls: Vec<(String, String)> = text
        .lines()
        .filter_map(|l| {
            let p: Vec<&str> = l.split_whitespace().collect();
            (p.len() >= 2).then(|| (p[0].to_string(), p[1].to_string()))
        })
        .collect();
    urls.sort_by_key(|(n, _)| n != "origin");
    for (_, url) in urls {
        if let Some((host, owner, repo)) = crate::pulls::parse_remote(&url) {
            let web = match subpath {
                Some(path) => format!("https://{host}/{owner}/{repo}/{path}"),
                None => format!("https://{host}/{owner}/{repo}"),
            };
            let mut cmd = Command::new("open");
            cmd.arg(web);
            return spawn_and_reap(cmd).map_err(|e| format!("Failed to open browser: {e}"));
        }
    }
    Err("No GitHub remote found for this repository".to_string())
}

pub fn reveal_in_finder(path: &str) -> Result<(), String> {
    let mut cmd = Command::new("open");
    cmd.args(["-R", path]);
    spawn_and_reap(cmd).map_err(|e| format!("Failed to reveal in Finder: {e}"))
}

pub fn open_with_default_program(path: &str) -> Result<(), String> {
    let mut cmd = Command::new("open");
    cmd.arg(path);
    spawn_and_reap(cmd).map_err(|e| format!("Failed to open with default program: {e}"))
}

pub(super) fn open_log_dir_in_finder(log_dir: &Path) -> Result<(), String> {
    std::fs::create_dir_all(log_dir)
        .map_err(|e| format!("Failed to create log directory: {e}"))?;
    let mut cmd = Command::new("open");
    cmd.arg(log_dir);
    spawn_and_reap(cmd).map_err(|e| format!("Failed to open logs in Finder: {e}"))
}

pub fn show_logs_in_finder<R: tauri::Runtime>(
    app_handle: &tauri::AppHandle<R>,
) -> Result<(), String> {
    use tauri::Manager;
    let log_dir = app_handle
        .path()
        .app_log_dir()
        .map_err(|e| format!("Failed to resolve log directory: {e}"))?;
    open_log_dir_in_finder(&log_dir)
}
