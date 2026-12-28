use super::auth::{build_git_ssh_command, resolve_account_auth, AskPassGuard, ResolvedAccountAuth};
use super::DIFF_MAX_BYTES;
use crate::git::{GitCommandOutput, GitRunOptions};
use std::io::Read;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::OnceLock;

const STDERR_CAP_BYTES: usize = 64 * 1024;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

static ENHANCED_PATH: OnceLock<String> = OnceLock::new();

pub(crate) fn enhanced_path() -> &'static str {
    ENHANCED_PATH.get_or_init(|| {
        let current_path = std::env::var("PATH").unwrap_or_default();
        #[cfg(windows)]
        {
            current_path
        }
        #[cfg(not(windows))]
        {
            format!("/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:{current_path}")
        }
    })
}

pub(crate) fn git_command(repo_root: Option<&Path>) -> Command {
    let mut cmd = Command::new("git");
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    if let Some(root) = repo_root {
        cmd.current_dir(root);
    }
    cmd.env("PATH", enhanced_path());
    cmd
}

pub(in crate::git) fn bytes_to_string_lossy(bytes: Vec<u8>) -> String {
    String::from_utf8(bytes)
        .unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned())
}

pub fn run_git(
    args: &[&str],
    cwd: &Path,
    opts: &GitRunOptions,
) -> Result<(String, String), String> {
    let mut cmd = git_command(Some(cwd));

    if opts.skip_husky {
        cmd.env("HUSKY", "0");
    }
    if opts.git_editor_true {
        cmd.env("GIT_EDITOR", "true");
    }
    if opts.no_optional_locks {
        cmd.env("GIT_OPTIONAL_LOCKS", "0");
    }

    let _guard = match resolve_account_auth(opts.account_id.as_deref())? {
        Some(ResolvedAccountAuth::Token { username, token }) => {
            let guard = AskPassGuard::new(username, token)?;
            cmd.arg("-c").arg("credential.helper=");
            cmd.env("GIT_ASKPASS", &guard.script_path);
            cmd.env("GIT_TERMINAL_PROMPT", "0");
            cmd.env("GIT_STUDIO_USERNAME", &guard.username);
            cmd.env("GIT_STUDIO_TOKEN", &guard.token);
            Some(guard)
        }
        Some(ResolvedAccountAuth::SshKey { key_path }) => {
            cmd.env("GIT_SSH_COMMAND", build_git_ssh_command(&key_path));
            cmd.env("GIT_TERMINAL_PROMPT", "0");
            None
        }
        None => {
            cmd.env("GIT_TERMINAL_PROMPT", "0");
            None
        }
    };

    cmd.args(args);

    let output = cmd
        .output()
        .map_err(|e| format!("Failed to execute git: {e}"))?;

    let stdout = bytes_to_string_lossy(output.stdout);
    let stderr = bytes_to_string_lossy(output.stderr);

    if !output.status.success() {
        let msg = if !stderr.trim().is_empty() {
            stderr.trim().to_string()
        } else if !stdout.trim().is_empty() {
            stdout.trim().to_string()
        } else {
            format!("git {} failed", args.first().copied().unwrap_or(""))
        };
        return Err(msg);
    }

    Ok((stdout, stderr))
}

pub fn run_git_bounded(
    repo_root: &Path,
    args: &[&str],
    max_bytes: usize,
) -> Result<GitCommandOutput, String> {
    let mut cmd = git_command(Some(repo_root));
    cmd.env("GIT_TERMINAL_PROMPT", "0");
    cmd.env("GIT_OPTIONAL_LOCKS", "0");
    cmd.args(args);
    cmd.stdin(Stdio::null());
    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to execute git: {e}"))?;

    let mut stdout_pipe = child
        .stdout
        .take()
        .ok_or_else(|| "Failed to capture git stdout".to_string())?;
    let mut stderr_pipe = child
        .stderr
        .take()
        .ok_or_else(|| "Failed to capture git stderr".to_string())?;

    // Drain stderr concurrently on a small thread so git never deadlocks on a full pipe.
    let stderr_handle = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stderr_pipe
            .by_ref()
            .take(STDERR_CAP_BYTES as u64)
            .read_to_end(&mut buf);
        let _ = std::io::copy(&mut stderr_pipe, &mut std::io::sink());
        buf
    });

    let mut stdout_bytes = Vec::new();
    let limit = max_bytes.saturating_add(1) as u64;
    let read_res = stdout_pipe
        .by_ref()
        .take(limit)
        .read_to_end(&mut stdout_bytes);

    let truncated = stdout_bytes.len() > max_bytes;
    if truncated {
        stdout_bytes.truncate(max_bytes);
        drop(stdout_pipe);
        let _ = child.kill();
        let _ = child.wait();
        let _ = stderr_handle.join();
        if let Some(last_nl) = stdout_bytes.iter().rposition(|&b| b == b'\n') {
            stdout_bytes.truncate(last_nl + 1);
        }
        return Ok(GitCommandOutput {
            stdout: bytes_to_string_lossy(stdout_bytes),
            truncated: true,
        });
    }

    drop(stdout_pipe);
    let status = child
        .wait()
        .map_err(|e| format!("Failed to wait for git: {e}"))?;
    let stderr_bytes = stderr_handle.join().unwrap_or_default();
    read_res.map_err(|e| format!("Failed to read git stdout: {e}"))?;

    let stdout = bytes_to_string_lossy(stdout_bytes);
    let stderr = bytes_to_string_lossy(stderr_bytes);

    if !status.success() {
        let msg = if !stderr.trim().is_empty() {
            stderr.trim().to_string()
        } else if !stdout.trim().is_empty() {
            stdout.trim().to_string()
        } else {
            format!("git {} failed", args.first().copied().unwrap_or(""))
        };
        return Err(msg);
    }

    Ok(GitCommandOutput {
        stdout,
        truncated: false,
    })
}

pub(in crate::git) fn run_git_diff_bounded(repo_root: &Path, args: &[&str]) -> Result<String, String> {
    let mut output = run_git_bounded(repo_root, args, DIFF_MAX_BYTES)?;
    if output.truncated {
        output
            .stdout
            .push_str("\n... [Output truncated at 2 MiB for performance] ...\n");
    }
    Ok(output.stdout)
}
