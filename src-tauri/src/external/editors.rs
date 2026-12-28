use std::process::Command;

use super::spawn_and_reap;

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

pub fn open_in_gitk(repo_path: &str, file_path: Option<&str>) -> Result<(), String> {
    let mut cmd = Command::new("gitk");
    cmd.current_dir(repo_path);
    cmd.env("PATH", crate::git::enhanced_path());
    if let Some(fp) = file_path.map(str::trim).filter(|s| !s.is_empty()) {
        cmd.args(["--follow", "--", fp]);
    }
    spawn_and_reap(cmd).map_err(|e| {
        format!("Failed to open gitk: {e}. Make sure gitk is installed (e.g. brew install git-gui).")
    })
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
