use std::path::Path;
use std::process::{Command, Stdio};

#[cfg(test)]
type SpawnHook = Box<dyn FnMut(Command) -> Result<(), String>>;

#[cfg(test)]
thread_local! {
    static SPAWN_HOOK: std::cell::RefCell<Option<SpawnHook>> = std::cell::RefCell::new(None);
}

pub fn spawn_and_reap(mut cmd: std::process::Command) -> Result<(), String> {
    #[cfg(test)]
    {
        let mut cmd_opt = Some(cmd);
        let hooked = SPAWN_HOOK.with(|hook| {
            if let Some(f) = hook.borrow_mut().as_mut() {
                Some(f(cmd_opt.take().unwrap()))
            } else {
                None
            }
        });
        if let Some(res) = hooked {
            return res;
        }
        cmd = cmd_opt.unwrap();
    }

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

pub fn open_in_herdr(repo_path: &str) -> Result<(), String> {
    open_in_herdr_with_bin("herdr", repo_path)
}

fn open_in_herdr_with_bin(herdr_bin: &str, repo_path: &str) -> Result<(), String> {
    let mut cmd = Command::new(herdr_bin);
    cmd.env("PATH", crate::git::enhanced_path());
    cmd.args(["workspace", "create", "--cwd", repo_path, "--focus"]);
    let output = cmd.output().map_err(|e| {
        format!("Failed to open Herdr: {e}. Make sure herdr is installed and on your PATH.")
    })?;
    if output.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let detail = if !stderr.is_empty() {
        stderr
    } else if !stdout.is_empty() {
        stdout
    } else {
        "make sure the herdr server is running".to_string()
    };
    Err(format!("Failed to open Herdr: {detail}"))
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

fn open_in_github_subpath_with_git(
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

fn open_log_dir_in_finder(log_dir: &Path) -> Result<(), String> {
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::rc::Rc;

    struct HookGuard;
    impl Drop for HookGuard {
        fn drop(&mut self) {
            SPAWN_HOOK.with(|h| {
                *h.borrow_mut() = None;
            });
        }
    }

    fn with_spawn_hook<F>(f: F) -> HookGuard
    where
        F: FnMut(Command) -> Result<(), String> + 'static,
    {
        SPAWN_HOOK.with(|h| {
            *h.borrow_mut() = Some(Box::new(f));
        });
        HookGuard
    }

    fn cmd_parts(cmd: &Command) -> (String, Vec<String>) {
        let prog = cmd.get_program().to_string_lossy().into_owned();
        let args = cmd
            .get_args()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        (prog, args)
    }

    #[test]
    fn spawn_and_reap_works_outside_and_inside_tokio_and_errors_on_missing_bin() {
        spawn_and_reap(Command::new("true")).expect("spawn outside tokio should succeed");
        std::thread::sleep(std::time::Duration::from_millis(30));

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        rt.block_on(async {
            spawn_and_reap(Command::new("true")).expect("spawn inside tokio should succeed");
            tokio::time::sleep(std::time::Duration::from_millis(30)).await;
        });

        let err = spawn_and_reap(Command::new("/nonexistent/binary/git_studio_test"))
            .expect_err("missing binary should fail");
        assert!(!err.is_empty());
    }

    #[test]
    fn open_in_editor_cli_success_fallback_and_failure() {
        let recorded: Rc<RefCell<Vec<(String, Vec<String>)>>> = Rc::new(RefCell::new(Vec::new()));
        {
            let rec = Rc::clone(&recorded);
            let _g = with_spawn_hook(move |cmd| {
                rec.borrow_mut().push(cmd_parts(&cmd));
                Ok(())
            });
            open_in_editor("/repo", Some("code"), "Visual Studio Code").unwrap();
        }
        assert_eq!(
            recorded.borrow().as_slice(),
            &[("code".to_string(), vec!["/repo".to_string()])]
        );

        // CLI fails, falls back to `open -a`
        recorded.borrow_mut().clear();
        {
            let rec = Rc::clone(&recorded);
            let _g = with_spawn_hook(move |cmd| {
                let parts = cmd_parts(&cmd);
                let is_cli = parts.0 == "code";
                rec.borrow_mut().push(parts);
                if is_cli {
                    Err("cli missing".into())
                } else {
                    Ok(())
                }
            });
            open_in_editor("/repo", Some("code"), "Visual Studio Code").unwrap();
        }
        assert_eq!(recorded.borrow().len(), 2);
        assert_eq!(recorded.borrow()[1].0, "open");
        assert_eq!(
            recorded.borrow()[1].1,
            vec!["-a", "Visual Studio Code", "/repo"]
        );

        // No CLI, `open -a` fails
        {
            let _g = with_spawn_hook(|_| Err("boom".into()));
            let err = open_in_editor("/repo", None, "MyEditor").unwrap_err();
            assert!(err.contains("Failed to open MyEditor: boom"));
        }
    }

    #[test]
    fn open_in_wrappers_construct_expected_commands_and_propagate_errors() {
        let recorded: Rc<RefCell<Vec<(String, Vec<String>)>>> = Rc::new(RefCell::new(Vec::new()));
        {
            let rec = Rc::clone(&recorded);
            let _g = with_spawn_hook(move |cmd| {
                rec.borrow_mut().push(cmd_parts(&cmd));
                Ok(())
            });
            open_in_vscode("/r").unwrap();
            open_in_vsrustium("/r").unwrap();
            open_in_ghostty("/r").unwrap();
            open_in_terminal("/r").unwrap();
            open_in_finder("/r").unwrap();
            reveal_in_finder("/r/file.rs").unwrap();
            open_with_default_program("/r/file.rs").unwrap();
        }

        let cmds = recorded.borrow();
        assert_eq!(cmds[0], ("code".into(), vec!["/r".into()]));
        assert_eq!(cmds[1], ("vsrustium".into(), vec!["/r".into()]));
        assert_eq!(cmds[2], ("open".into(), vec!["-a".into(), "Ghostty".into(), "/r".into()]));
        assert_eq!(cmds[3], ("open".into(), vec!["-a".into(), "Terminal".into(), "/r".into()]));
        assert_eq!(cmds[4], ("open".into(), vec!["/r".into()]));
        assert_eq!(cmds[5], ("open".into(), vec!["-R".into(), "/r/file.rs".into()]));
        assert_eq!(cmds[6], ("open".into(), vec!["/r/file.rs".into()]));

        // Error branches
        {
            let _g = with_spawn_hook(|_| Err("fail".into()));
            assert!(open_in_ghostty("/r").unwrap_err().contains("Ghostty"));
            assert!(open_in_terminal("/r").unwrap_err().contains("Terminal"));
            assert!(open_in_finder("/r").unwrap_err().contains("Finder"));
            assert!(reveal_in_finder("/r").unwrap_err().contains("reveal in Finder"));
            assert!(open_with_default_program("/r")
                .unwrap_err()
                .contains("default program"));
            assert!(open_in_gitk("/r", Some("src/main.rs"))
                .unwrap_err()
                .contains("Failed to open gitk"));
        }
    }

    #[test]
    fn open_in_gitk_passes_follow_for_single_file_and_none_for_repo() {
        let recorded: Rc<RefCell<Vec<(String, Vec<String>)>>> = Rc::new(RefCell::new(Vec::new()));
        {
            let rec = Rc::clone(&recorded);
            let _g = with_spawn_hook(move |cmd| {
                rec.borrow_mut().push(cmd_parts(&cmd));
                Ok(())
            });
            open_in_gitk("/repo", Some("src/main.rs")).unwrap();
            open_in_gitk("/repo", Some("  ")).unwrap();
            open_in_gitk("/repo", None).unwrap();
        }

        let cmds = recorded.borrow();
        assert_eq!(
            cmds[0],
            (
                "gitk".into(),
                vec!["--follow".into(), "--".into(), "src/main.rs".into()]
            )
        );
        assert_eq!(cmds[1], ("gitk".into(), vec![]));
        assert_eq!(cmds[2], ("gitk".into(), vec![]));
    }

    #[test]
    fn open_in_external_editor_handles_app_binary_args_and_fallback() {
        let recorded: Rc<RefCell<Vec<(String, Vec<String>)>>> = Rc::new(RefCell::new(Vec::new()));
        {
            let rec = Rc::clone(&recorded);
            let _g = with_spawn_hook(move |cmd| {
                rec.borrow_mut().push(cmd_parts(&cmd));
                Ok(())
            });
            open_in_external_editor("/p", Some("  /Applications/Zed.app  "), Some("--new -w"))
                .unwrap();
            open_in_external_editor("/p", Some("/usr/local/bin/nvim"), None).unwrap();
            open_in_external_editor("/p", Some("   "), None).unwrap();
            open_in_external_editor("/p", None, None).unwrap();
        }

        let cmds = recorded.borrow();
        assert_eq!(
            cmds[0],
            (
                "open".into(),
                vec![
                    "-a".into(),
                    "/Applications/Zed.app".into(),
                    "--new".into(),
                    "-w".into(),
                    "/p".into()
                ]
            )
        );
        assert_eq!(cmds[1], ("/usr/local/bin/nvim".into(), vec!["/p".into()]));
        assert_eq!(cmds[2], ("code".into(), vec!["/p".into()]));
        assert_eq!(cmds[3], ("code".into(), vec!["/p".into()]));

        {
            let _g = with_spawn_hook(|_| Err("no exec".into()));
            let err = open_in_external_editor("/p", Some("my-ed"), None).unwrap_err();
            assert!(err.contains("Failed to open external editor (my-ed): no exec"));
        }
    }

    #[test]
    fn open_in_github_resolves_remotes_subpaths_and_errors() {
        let dir = std::env::temp_dir().join(format!("git-studio-ext-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let repo = dir.to_string_lossy().to_string();

        // Init empty git repo (no remotes)
        let status = Command::new("git").args(["init", &repo]).status().unwrap();
        assert!(status.success());

        let err = open_in_github(&repo).unwrap_err();
        assert!(err.contains("No GitHub remote found"));

        // Non-GitHub / unparseable remote falls through to Err
        Command::new("git")
            .args(["-C", &repo, "remote", "add", "local", "/tmp/bare.git"])
            .status()
            .unwrap();
        let err = open_in_github(&repo).unwrap_err();
        assert!(err.contains("No GitHub remote found"));

        // Add upstream and origin remotes to test sorting origin first
        Command::new("git")
            .args(["-C", &repo, "remote", "add", "upstream", "https://github.com/up/repo.git"])
            .status()
            .unwrap();
        Command::new("git")
            .args(["-C", &repo, "remote", "add", "origin", "https://github.com/org/proj.git"])
            .status()
            .unwrap();

        let recorded: Rc<RefCell<Vec<(String, Vec<String>)>>> = Rc::new(RefCell::new(Vec::new()));
        {
            let rec = Rc::clone(&recorded);
            let _g = with_spawn_hook(move |cmd| {
                rec.borrow_mut().push(cmd_parts(&cmd));
                Ok(())
            });
            open_in_github(&repo).unwrap();
            open_in_github_path(&repo, "pulls").unwrap();
        }
        assert_eq!(
            recorded.borrow()[0],
            ("open".into(), vec!["https://github.com/org/proj".into()])
        );
        assert_eq!(
            recorded.borrow()[1],
            ("open".into(), vec!["https://github.com/org/proj/pulls".into()])
        );

        // Browser spawn error
        {
            let _g = with_spawn_hook(|_| Err("browser fail".into()));
            let err = open_in_github(&repo).unwrap_err();
            assert!(err.contains("Failed to open browser: browser fail"));
        }

        // Missing git binary error
        let err = open_in_github_subpath_with_git("/nonexistent/git", &repo, None).unwrap_err();
        assert!(err.contains("Failed to run git:"));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn open_log_dir_in_finder_creates_dir_and_handles_errors() {
        let dir =
            std::env::temp_dir().join(format!("git-studio-log-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let log_dir = dir.join("logs");

        let recorded: Rc<RefCell<Vec<(String, Vec<String>)>>> = Rc::new(RefCell::new(Vec::new()));
        {
            let rec = Rc::clone(&recorded);
            let _g = with_spawn_hook(move |cmd| {
                rec.borrow_mut().push(cmd_parts(&cmd));
                Ok(())
            });
            open_log_dir_in_finder(&log_dir).unwrap();
        }
        assert!(log_dir.exists());
        assert_eq!(
            recorded.borrow()[0],
            ("open".into(), vec![log_dir.to_string_lossy().into_owned()])
        );

        // Spawn error
        {
            let _g = with_spawn_hook(|_| Err("finder err".into()));
            let err = open_log_dir_in_finder(&log_dir).unwrap_err();
            assert!(err.contains("Failed to open logs in Finder: finder err"));
        }

        // Create dir error (parent is a regular file)
        let blocker = dir.join("blocker");
        std::fs::write(&blocker, "x").unwrap();
        let bad_dir = blocker.join("sub");
        let err = open_log_dir_in_finder(&bad_dir).unwrap_err();
        assert!(err.contains("Failed to create log directory:"));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn open_in_herdr_with_bin_passes_workspace_create_args_and_reports_errors() {
        let dir =
            std::env::temp_dir().join(format!("git-studio-herdr-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let args_file = dir.join("args.txt");
        let ok_bin = dir.join("herdr-ok");
        let err_bin = dir.join("herdr-err");

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let script_ok = format!("#!/bin/sh\nprintf '%s\\n' \"$@\" > \"{}\"\n", args_file.display());
            std::fs::write(&ok_bin, script_ok).unwrap();
            std::fs::set_permissions(&ok_bin, std::fs::Permissions::from_mode(0o755)).unwrap();

            let script_err = "#!/bin/sh\necho 'server not running' >&2\nexit 1\n";
            std::fs::write(&err_bin, script_err).unwrap();
            std::fs::set_permissions(&err_bin, std::fs::Permissions::from_mode(0o755)).unwrap();

            open_in_herdr_with_bin(ok_bin.to_str().unwrap(), "/my/repo").unwrap();
            let recorded = std::fs::read_to_string(&args_file).unwrap();
            let lines: Vec<&str> = recorded.lines().collect();
            assert_eq!(lines, vec!["workspace", "create", "--cwd", "/my/repo", "--focus"]);

            let err = open_in_herdr_with_bin(err_bin.to_str().unwrap(), "/my/repo").unwrap_err();
            assert!(err.contains("Failed to open Herdr: server not running"));
        }

        let err = open_in_herdr_with_bin("/nonexistent/herdr", "/my/repo").unwrap_err();
        assert!(err.contains("Failed to open Herdr:"));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
