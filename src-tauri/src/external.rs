use std::process::{Command, Stdio};

pub fn spawn_and_reap(mut cmd: std::process::Command) -> Result<(), String> {
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;

    if let Ok(handle) = tokio::runtime::Handle::try_current() {
        handle.spawn_blocking(move || {
            let _ = child.wait();
        });
    } else {
        std::thread::spawn(move || {
            let _ = child.wait();
        });
    }

    Ok(())
}

/// Opens `repo_path` in an editor, trying `cli` first and falling back to `open -a <app_name>`.
pub fn open_in_editor(repo_path: &str, cli: Option<&str>, app_name: &str) -> Result<(), String> {
    if let Some(bin) = cli {
        let mut cmd = Command::new(bin);
        cmd.arg(repo_path);
        if spawn_and_reap(cmd).is_ok() {
            return Ok(());
        }
    }
    let mut open_cmd = Command::new("open");
    open_cmd.args(["-a", app_name, repo_path]);
    spawn_and_reap(open_cmd).map_err(|e| format!("Failed to open {app_name}: {e}"))
}

pub fn open_in_vscode(repo_path: &str) -> Result<(), String> {
    open_in_editor(repo_path, Some("code"), "Visual Studio Code")
}

pub fn open_in_vsrustium(repo_path: &str) -> Result<(), String> {
    open_in_editor(repo_path, Some("vsrustium"), "VSRustium")
}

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
    let out = Command::new("git")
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

pub fn open_in_external_editor(
    path: &str,
    editor_path: Option<&str>,
    args: Option<&str>,
) -> Result<(), String> {
    let custom_editor = editor_path.map(str::trim).filter(|s| !s.is_empty());
    let extra_args: Vec<&str> = args
        .map(|s| s.split_whitespace().collect())
        .unwrap_or_default();

    if let Some(editor) = custom_editor {
        let mut cmd = if editor.ends_with(".app") {
            let mut c = Command::new("open");
            c.args(["-a", editor]);
            c
        } else {
            Command::new(editor)
        };
        for arg in &extra_args {
            cmd.arg(arg);
        }
        cmd.arg(path);
        return spawn_and_reap(cmd)
            .map_err(|e| format!("Failed to open external editor ({editor}): {e}"));
    }

    open_in_vscode(path)
}

pub fn show_logs_in_finder<R: tauri::Runtime>(
    app_handle: &tauri::AppHandle<R>,
) -> Result<(), String> {
    use tauri::Manager;
    let log_dir = app_handle
        .path()
        .app_log_dir()
        .map_err(|e| format!("Failed to resolve log directory: {e}"))?;
    std::fs::create_dir_all(&log_dir)
        .map_err(|e| format!("Failed to create log directory: {e}"))?;
    let mut cmd = Command::new("open");
    cmd.arg(&log_dir);
    spawn_and_reap(cmd).map_err(|e| format!("Failed to open logs in Finder: {e}"))
}
