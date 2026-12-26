use super::{GitCommandOutput, GitRunOptions};
use crate::store::{get_token, load_state};
use std::collections::HashMap;
use std::fs;
use std::io::Read;
#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{OnceLock, RwLock};
use std::time::{Duration, Instant};
use uuid::Uuid;

pub(super) const DIFF_MAX_BYTES: usize = 2 * 1024 * 1024;
pub(super) const STATUS_MAX_BYTES: usize = 4 * 1024 * 1024;
pub(super) const MAX_UNTRACKED_FILES: usize = 1500;
pub(super) const MAX_MULTI_COMMIT_SHAS: usize = 50;
const STDERR_CAP_BYTES: usize = 64 * 1024;
const METADATA_CACHE_TTL: Duration = Duration::from_secs(30);
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

static ENHANCED_PATH: OnceLock<String> = OnceLock::new();
static REPO_ROOT_CACHE: OnceLock<RwLock<HashMap<String, (Instant, String)>>> = OnceLock::new();
static GIT_DIR_CACHE: OnceLock<RwLock<HashMap<PathBuf, (Instant, PathBuf)>>> = OnceLock::new();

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

pub(super) fn bytes_to_string_lossy(bytes: Vec<u8>) -> String {
    String::from_utf8(bytes)
        .unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned())
}

pub(super) fn set_executable_permissions(path: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        fs::set_permissions(path, fs::Permissions::from_mode(0o700))?;
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
    Ok(())
}

pub(super) struct AskPassGuard {
    pub(super) script_path: PathBuf,
    pub(super) username: String,
    pub(super) token: String,
}

impl AskPassGuard {
    pub(super) fn new(username: String, token: String) -> Result<Self, String> {
        let script_path = std::env::temp_dir().join(format!("git-studio-askpass-{}.sh", Uuid::new_v4()));
        let script = "#!/bin/sh\ncase \"$1\" in\n  *Username*|*username*) printf '%s\\n' \"$GIT_STUDIO_USERNAME\" ;;\n  *Password*|*password*) printf '%s\\n' \"$GIT_STUDIO_TOKEN\" ;;\n  *) printf '\\n' ;;\nesac\n";
        fs::write(&script_path, script)
            .map_err(|e| format!("Failed to create temporary credential helper: {e}"))?;
        if let Err(e) = set_executable_permissions(&script_path) {
            let _ = fs::remove_file(&script_path);
            return Err(format!("Failed to set permissions on credential helper: {e}"));
        }
        Ok(Self {
            script_path,
            username,
            token,
        })
    }
}

impl Drop for AskPassGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.script_path);
    }
}

pub(super) enum ResolvedAccountAuth {
    Token { username: String, token: String },
    SshKey { key_path: String },
}

pub(super) fn build_git_ssh_command(key_path: &str) -> String {
    let escaped = key_path.replace('\'', "'\\''");
    format!("ssh -i '{escaped}' -o IdentitiesOnly=yes -o BatchMode=yes")
}

pub(super) fn resolve_account_auth(
    account_id: Option<&str>,
) -> Result<Option<ResolvedAccountAuth>, String> {
    let Some(id) = account_id.filter(|s| !s.trim().is_empty()) else {
        return Ok(None);
    };
    let state = load_state()?;
    let Some(account) = state.accounts.into_iter().find(|a| a.id == id) else {
        return Ok(None);
    };
    if account.auth_method == "ssh" {
        if let Some(key_path) = account.ssh_key_path.filter(|p| !p.trim().is_empty()) {
            return Ok(Some(ResolvedAccountAuth::SshKey { key_path }));
        }
        return Err("SSH account is missing an SSH key path.".to_string());
    }
    let token = get_token(&account.id)?;
    Ok(Some(ResolvedAccountAuth::Token {
        username: account.login,
        token,
    }))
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

pub(super) fn run_git_diff_bounded(repo_root: &Path, args: &[&str]) -> Result<String, String> {
    let mut output = run_git_bounded(repo_root, args, DIFF_MAX_BYTES)?;
    if output.truncated {
        output
            .stdout
            .push_str("\n... [Output truncated at 2 MiB for performance] ...\n");
    }
    Ok(output.stdout)
}

pub(super) fn parse_git_config_regexp(output: &str) -> Vec<(String, String)> {
    output
        .lines()
        .filter_map(|line| {
            let trimmed = line.trim_end_matches('\r');
            if trimmed.is_empty() {
                return None;
            }
            match trimmed.split_once(' ') {
                Some((k, v)) => Some((k.to_string(), v.trim().to_string())),
                None => Some((trimmed.to_string(), String::new())),
            }
        })
        .collect()
}

pub(super) fn resolve_safe_path(repo_root: &Path, rel_path: &str) -> Result<PathBuf, String> {
    let p = Path::new(rel_path);
    if p.is_absolute() {
        return Err("File path must be relative to repository root.".to_string());
    }
    for comp in p.components() {
        if matches!(comp, Component::ParentDir) {
            return Err("Path traversal is not allowed.".to_string());
        }
    }
    Ok(repo_root.join(p))
}

pub fn resolve_repo_root(dir_path: &str) -> Result<String, String> {
    let target = Path::new(dir_path);
    if !target.exists() || !target.is_dir() {
        return Err(format!("Directory not found: {dir_path}"));
    }

    let cache = REPO_ROOT_CACHE.get_or_init(|| RwLock::new(HashMap::new()));
    if let Ok(guard) = cache.read() {
        if let Some((ts, cached)) = guard.get(dir_path) {
            if ts.elapsed() < METADATA_CACHE_TTL && Path::new(cached).exists() {
                return Ok(cached.clone());
            }
        }
    }

    let (stdout, _) = run_git(&["rev-parse", "--show-toplevel"], target, &GitRunOptions::default())
        .map_err(|_| "Selected folder is not inside a Git repository.".to_string())?;
    let root = stdout.trim().to_string();

    if let Ok(mut guard) = cache.write() {
        guard.insert(dir_path.to_string(), (Instant::now(), root.clone()));
    }

    Ok(root)
}

pub(super) fn get_git_dir(repo_root: &Path) -> Result<PathBuf, String> {
    let cache = GIT_DIR_CACHE.get_or_init(|| RwLock::new(HashMap::new()));
    if let Ok(guard) = cache.read() {
        if let Some((ts, cached)) = guard.get(repo_root) {
            if ts.elapsed() < METADATA_CACHE_TTL && cached.exists() {
                return Ok(cached.clone());
            }
        }
    }

    let (stdout, _) = run_git(&["rev-parse", "--git-dir"], repo_root, &GitRunOptions::default())?;
    let raw = stdout.trim();
    let p = Path::new(raw);
    let resolved = if p.is_absolute() {
        p.to_path_buf()
    } else {
        repo_root.join(p)
    };

    if let Ok(mut guard) = cache.write() {
        guard.insert(repo_root.to_path_buf(), (Instant::now(), resolved.clone()));
    }

    Ok(resolved)
}


pub(super) fn validate_sha(sha: &str) -> Result<String, String> {
    let clean = sha.trim();
    if clean.len() < 4 || clean.len() > 40 || !clean.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Invalid commit SHA.".to_string());
    }
    Ok(clean.to_string())
}


pub(super) struct TempFileGuard {
    pub(super) path: PathBuf,
}

impl TempFileGuard {
    pub(super) fn new(prefix: &str, content: &str, executable: bool) -> Result<Self, String> {
        let path = std::env::temp_dir().join(format!("{prefix}-{}", Uuid::new_v4()));
        fs::write(&path, content).map_err(|e| format!("Failed to create temporary file: {e}"))?;
        if executable {
            if let Err(e) = set_executable_permissions(&path) {
                let _ = fs::remove_file(&path);
                return Err(format!("Failed to set permissions on temporary script: {e}"));
            }
        }
        Ok(Self { path })
    }
}

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

pub(super) struct WorktreeGuard<'a> {
    repo_root: &'a Path,
    workspace: PathBuf,
    armed: bool,
}

impl<'a> WorktreeGuard<'a> {
    pub(super) fn new(repo_root: &'a Path, workspace: PathBuf) -> Self {
        Self {
            repo_root,
            workspace,
            armed: true,
        }
    }

    pub(super) fn path(&self) -> &Path {
        &self.workspace
    }

    pub(super) fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for WorktreeGuard<'_> {
    fn drop(&mut self) {
        if self.armed {
            let workspace_arg = self.workspace.to_string_lossy().to_string();
            let _ = run_git(
                &["worktree", "remove", "--force", &workspace_arg],
                self.repo_root,
                &GitRunOptions::default(),
            );
        }
    }
}

