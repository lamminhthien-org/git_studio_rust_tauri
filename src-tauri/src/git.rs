use crate::store::{get_token, load_state, now_iso, save_state, GitHubAccount, SavedRepo};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Read;
#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use uuid::Uuid;

const DIFF_MAX_BYTES: usize = 2 * 1024 * 1024;
const STATUS_MAX_BYTES: usize = 4 * 1024 * 1024;
const MAX_UNTRACKED_FILES: usize = 1500;
const MAX_MULTI_COMMIT_SHAS: usize = 50;
const STDERR_CAP_BYTES: usize = 64 * 1024;

static ENHANCED_PATH: OnceLock<String> = OnceLock::new();

fn enhanced_path() -> &'static str {
    ENHANCED_PATH.get_or_init(|| {
        let current_path = std::env::var("PATH").unwrap_or_default();
        format!("/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:{current_path}")
    })
}

fn bytes_to_string_lossy(bytes: Vec<u8>) -> String {
    String::from_utf8(bytes)
        .unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitErrorPayload {
    pub message: String,
    pub has_conflicts: bool,
    pub operation: Option<String>,
}

impl GitErrorPayload {
    pub fn plain(msg: impl Into<String>) -> String {
        serde_json::to_string(&Self {
            message: msg.into(),
            has_conflicts: false,
            operation: None,
        })
        .unwrap_or_else(|_| "{\"message\":\"Git error\"}".to_string())
    }

    pub fn conflict(msg: impl Into<String>, op: &str) -> String {
        serde_json::to_string(&Self {
            message: msg.into(),
            has_conflicts: true,
            operation: Some(op.to_string()),
        })
        .unwrap_or_else(|_| "{\"message\":\"Conflict detected\",\"hasConflicts\":true}".to_string())
    }
}

fn set_executable_permissions(path: &Path) -> std::io::Result<()> {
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

struct AskPassGuard {
    script_path: PathBuf,
    username: String,
    token: String,
}

impl AskPassGuard {
    fn new(username: String, token: String) -> Result<Self, String> {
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

#[derive(Default)]
pub struct GitRunOptions {
    pub skip_husky: bool,
    pub git_editor_true: bool,
    pub account_id: Option<String>,
    pub no_optional_locks: bool,
}

pub struct GitCommandOutput {
    pub stdout: String,
    pub truncated: bool,
}

fn resolve_account_auth(account_id: Option<&str>) -> Result<Option<(GitHubAccount, String)>, String> {
    let Some(id) = account_id.filter(|s| !s.trim().is_empty()) else {
        return Ok(None);
    };
    let state = load_state()?;
    let Some(account) = state.accounts.into_iter().find(|a| a.id == id) else {
        return Ok(None);
    };
    let token = get_token(&account.id)?;
    Ok(Some((account, token)))
}

pub fn run_git(
    args: &[&str],
    cwd: &Path,
    opts: &GitRunOptions,
) -> Result<(String, String), String> {
    let mut cmd = Command::new("git");
    cmd.current_dir(cwd);

    // Ensure macOS Homebrew paths are available even when launched from Finder/Dock
    cmd.env("PATH", enhanced_path());

    if opts.skip_husky {
        cmd.env("HUSKY", "0");
    }
    if opts.git_editor_true {
        cmd.env("GIT_EDITOR", "true");
    }
    if opts.no_optional_locks {
        cmd.env("GIT_OPTIONAL_LOCKS", "0");
    }

    let _guard = if let Some((account, token)) = resolve_account_auth(opts.account_id.as_deref())? {
        let guard = AskPassGuard::new(account.login, token)?;
        cmd.arg("-c").arg("credential.helper=");
        cmd.env("GIT_ASKPASS", &guard.script_path);
        cmd.env("GIT_TERMINAL_PROMPT", "0");
        cmd.env("GIT_STUDIO_USERNAME", &guard.username);
        cmd.env("GIT_STUDIO_TOKEN", &guard.token);
        Some(guard)
    } else {
        cmd.env("GIT_TERMINAL_PROMPT", "0");
        None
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
    let mut cmd = Command::new("git");
    cmd.current_dir(repo_root);
    cmd.env("PATH", enhanced_path());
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

fn run_git_diff_bounded(repo_root: &Path, args: &[&str]) -> Result<String, String> {
    let mut output = run_git_bounded(repo_root, args, DIFF_MAX_BYTES)?;
    if output.truncated {
        output
            .stdout
            .push_str("\n... [Output truncated at 2 MiB for performance] ...\n");
    }
    Ok(output.stdout)
}

fn parse_git_config_regexp(output: &str) -> Vec<(String, String)> {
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

fn resolve_safe_path(repo_root: &Path, rel_path: &str) -> Result<PathBuf, String> {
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
    let (stdout, _) = run_git(&["rev-parse", "--show-toplevel"], target, &GitRunOptions::default())
        .map_err(|_| "Selected folder is not inside a Git repository.".to_string())?;
    Ok(stdout.trim().to_string())
}

fn get_git_dir(repo_root: &Path) -> Result<PathBuf, String> {
    let (stdout, _) = run_git(&["rev-parse", "--git-dir"], repo_root, &GitRunOptions::default())?;
    let raw = stdout.trim();
    let p = Path::new(raw);
    if p.is_absolute() {
        Ok(p.to_path_buf())
    } else {
        Ok(repo_root.join(p))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRemoteInfo {
    pub name: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCredentialsStatus {
    pub user_name: String,
    pub user_email: String,
    pub credential_helper: String,
    pub remotes: Vec<GitRemoteInfo>,
    pub bound_account: Option<GitHubAccount>,
}

fn parse_credentials_config(
    entries: &[(String, String)],
) -> (String, String, String, Vec<GitRemoteInfo>) {
    let mut user_name = String::new();
    let mut user_email = String::new();
    let mut credential_helper = String::new();
    let mut remote_order: Vec<String> = Vec::new();
    let mut remote_urls: HashMap<String, Vec<String>> = HashMap::new();
    let mut remote_pushurls: HashMap<String, Vec<String>> = HashMap::new();

    for (key, val) in entries {
        if key.eq_ignore_ascii_case("user.name") {
            user_name = val.clone();
        } else if key.eq_ignore_ascii_case("user.email") {
            user_email = val.clone();
        } else if key.eq_ignore_ascii_case("credential.helper") {
            credential_helper = val.clone();
        } else if key.len() > 7 && key[..7].eq_ignore_ascii_case("remote.") {
            let rest = &key[7..];
            if let Some((name, field)) = rest.rsplit_once('.') {
                if !name.is_empty() && !val.is_empty() {
                    if field.eq_ignore_ascii_case("pushurl") {
                        if !remote_urls.contains_key(name) && !remote_pushurls.contains_key(name) {
                            remote_order.push(name.to_string());
                        }
                        remote_pushurls
                            .entry(name.to_string())
                            .or_default()
                            .push(val.clone());
                    } else if field.eq_ignore_ascii_case("url") {
                        if !remote_urls.contains_key(name) && !remote_pushurls.contains_key(name) {
                            remote_order.push(name.to_string());
                        }
                        remote_urls
                            .entry(name.to_string())
                            .or_default()
                            .push(val.clone());
                    }
                }
            }
        }
    }

    let mut remotes = Vec::new();
    let mut seen = HashSet::new();
    for name in remote_order {
        let urls = remote_pushurls
            .get(&name)
            .filter(|v| !v.is_empty())
            .or_else(|| remote_urls.get(&name));
        if let Some(urls) = urls {
            for url in urls {
                if seen.insert((name.clone(), url.clone())) {
                    remotes.push(GitRemoteInfo {
                        name: name.clone(),
                        url: url.clone(),
                    });
                }
            }
        }
    }

    (user_name, user_email, credential_helper, remotes)
}

pub fn get_credentials_status(
    repo_root: &Path,
    account_id: Option<&str>,
) -> Result<GitCredentialsStatus, String> {
    let entries = run_git(
        &[
            "config",
            "--get-regexp",
            "^(user\\.(name|email)|credential\\.helper|remote\\..*\\.(url|pushurl))$",
        ],
        repo_root,
        &GitRunOptions::default(),
    )
    .map(|(out, _)| parse_git_config_regexp(&out))
    .unwrap_or_default();

    let (user_name, user_email, credential_helper, remotes) = parse_credentials_config(&entries);

    let bound_account = if let Some(id) = account_id {
        load_state()
            .ok()
            .and_then(|s| s.accounts.into_iter().find(|a| a.id == id))
    } else {
        None
    };

    Ok(GitCredentialsStatus {
        user_name,
        user_email,
        credential_helper,
        remotes,
        bound_account,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusFile {
    pub path: String,
    pub orig_path: Option<String>,
    pub status: String,
    pub untracked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct InProgressOps {
    pub rebase: bool,
    pub cherry_pick: bool,
    pub merge: bool,
    pub revert: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    pub repo_root: String,
    pub oid: String,
    pub branch: String,
    pub upstream: String,
    pub ahead: u32,
    pub behind: u32,
    pub staged: Vec<StatusFile>,
    pub unstaged: Vec<StatusFile>,
    pub conflicts: Vec<StatusFile>,
    pub in_progress: InProgressOps,
}

pub fn get_status(repo_root: &Path) -> Result<GitStatus, String> {
    let status_out = run_git_bounded(
        repo_root,
        &["status", "--porcelain=v2", "--branch", "-uall"],
        STATUS_MAX_BYTES,
    )?;
    let stdout = status_out.stdout;

    let mut oid = String::new();
    let mut branch = String::new();
    let mut upstream = String::new();
    let mut ahead: u32 = 0;
    let mut behind: u32 = 0;
    let mut staged = Vec::new();
    let mut unstaged = Vec::new();
    let mut conflicts = Vec::new();
    let mut untracked_count: usize = 0;

    for line in stdout.lines() {
        if line.is_empty() {
            continue;
        }
        if let Some(rest) = line.strip_prefix("# branch.oid ") {
            oid = rest.trim().to_string();
        } else if let Some(rest) = line.strip_prefix("# branch.head ") {
            branch = rest.trim().to_string();
        } else if let Some(rest) = line.strip_prefix("# branch.upstream ") {
            upstream = rest.trim().to_string();
        } else if let Some(rest) = line.strip_prefix("# branch.ab ") {
            let parts: Vec<&str> = rest.split_whitespace().collect();
            if parts.len() >= 2 {
                ahead = parts[0].trim_start_matches('+').parse().unwrap_or(0);
                behind = parts[1].trim_start_matches('-').parse().unwrap_or(0);
            }
        } else if line.starts_with("1 ") {
            let parts: Vec<&str> = line.splitn(9, ' ').collect();
            if parts.len() >= 9 {
                let xy = parts[1].as_bytes();
                let file_path = parts[8].to_string();
                if xy.len() >= 2 {
                    if xy[0] != b'.' {
                        staged.push(StatusFile {
                            path: file_path.clone(),
                            orig_path: None,
                            status: (xy[0] as char).to_string(),
                            untracked: false,
                        });
                    }
                    if xy[1] != b'.' {
                        unstaged.push(StatusFile {
                            path: file_path,
                            orig_path: None,
                            status: (xy[1] as char).to_string(),
                            untracked: false,
                        });
                    }
                }
            }
        } else if line.starts_with("2 ") {
            let mut tab_split = line.splitn(2, '\t');
            let left = tab_split.next().unwrap_or("");
            let orig_path = tab_split.next().map(|s| s.to_string());
            let parts: Vec<&str> = left.splitn(10, ' ').collect();
            if parts.len() >= 10 {
                let xy = parts[1].as_bytes();
                let file_path = parts[9].to_string();
                if xy.len() >= 2 {
                    if xy[0] != b'.' {
                        staged.push(StatusFile {
                            path: file_path.clone(),
                            orig_path: orig_path.clone(),
                            status: (xy[0] as char).to_string(),
                            untracked: false,
                        });
                    }
                    if xy[1] != b'.' {
                        unstaged.push(StatusFile {
                            path: file_path,
                            orig_path,
                            status: (xy[1] as char).to_string(),
                            untracked: false,
                        });
                    }
                }
            }
        } else if line.starts_with("u ") {
            let parts: Vec<&str> = line.splitn(11, ' ').collect();
            if parts.len() >= 11 {
                conflicts.push(StatusFile {
                    path: parts[10].to_string(),
                    orig_path: None,
                    status: parts[1].to_string(),
                    untracked: false,
                });
            }
        } else if let Some(file_path) = line.strip_prefix("? ") {
            if untracked_count < MAX_UNTRACKED_FILES {
                untracked_count += 1;
                unstaged.push(StatusFile {
                    path: file_path.to_string(),
                    orig_path: None,
                    status: "??".to_string(),
                    untracked: true,
                });
            }
        }
    }

    let in_progress = if let Ok(git_dir) = get_git_dir(repo_root) {
        InProgressOps {
            rebase: git_dir.join("rebase-merge").exists() || git_dir.join("rebase-apply").exists(),
            cherry_pick: git_dir.join("CHERRY_PICK_HEAD").exists(),
            merge: git_dir.join("MERGE_HEAD").exists(),
            revert: git_dir.join("REVERT_HEAD").exists(),
        }
    } else {
        InProgressOps::default()
    };

    Ok(GitStatus {
        repo_root: repo_root.to_string_lossy().to_string(),
        oid,
        branch,
        upstream,
        ahead,
        behind,
        staged,
        unstaged,
        conflicts,
        in_progress,
    })
}

pub fn get_diff(
    repo_root: &Path,
    file_path: &str,
    staged: bool,
    untracked: bool,
) -> Result<String, String> {
    if file_path.is_empty() {
        return Err("Missing file path.".to_string());
    }
    let resolved = resolve_safe_path(repo_root, file_path)?;
    if untracked {
        let meta = fs::metadata(&resolved).map_err(|e| format!("Cannot read file: {e}"))?;
        if meta.len() > 256 * 1024 {
            return Ok(format!(
                "--- /dev/null\n+++ b/{file_path}\n@@ -0,0 +1 @@\n+[File too large to preview ({} bytes)]",
                meta.len()
            ));
        }
        let raw = fs::read_to_string(&resolved).unwrap_or_default();
        let normalized = raw.replace("\r\n", "\n");
        let lines: Vec<&str> = normalized.split('\n').collect();
        let body: String = lines
            .iter()
            .map(|l| format!("+{l}"))
            .collect::<Vec<_>>()
            .join("\n");
        return Ok(format!(
            "--- /dev/null\n+++ b/{file_path}\n@@ -0,0 +1,{} @@\n{body}",
            lines.len()
        ));
    }

    let args: Vec<&str> = if staged {
        vec!["diff", "--cached", "--", file_path]
    } else {
        vec!["diff", "--", file_path]
    };
    run_git_diff_bounded(repo_root, &args)
}

pub fn stage_files(repo_root: &Path, files: &[String], stage: bool, all: bool) -> Result<(), String> {
    if all || files.is_empty() {
        if stage {
            run_git(&["add", "-A"], repo_root, &GitRunOptions::default())?;
        } else {
            run_git(&["reset", "HEAD"], repo_root, &GitRunOptions::default())?;
        }
        return Ok(());
    }

    let mut args: Vec<&str> = if stage {
        vec!["add", "--"]
    } else {
        vec!["reset", "HEAD", "--"]
    };
    for f in files {
        args.push(f.as_str());
    }
    run_git(&args, repo_root, &GitRunOptions::default())?;
    Ok(())
}

pub fn discard_changes(repo_root: &Path, file_path: &str, untracked: bool) -> Result<(), String> {
    let resolved = resolve_safe_path(repo_root, file_path)?;
    if untracked {
        fs::remove_file(&resolved).map_err(|e| format!("Failed to delete untracked file: {e}"))?;
    } else {
        run_git(&["checkout", "--", file_path], repo_root, &GitRunOptions::default())?;
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchInfo {
    pub name: String,
    pub current: bool,
    pub upstream: String,
    pub sha: String,
    pub subject: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchesResult {
    pub current: String,
    pub default_branch: String,
    pub local: Vec<BranchInfo>,
    pub remote: Vec<BranchInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteBranchResult {
    pub deleted_branch: String,
    pub current_branch: String,
}

fn local_branch_exists(repo_root: &Path, branch: &str) -> bool {
    let ref_name = format!("refs/heads/{branch}");
    run_git(
        &["show-ref", "--verify", "--quiet", &ref_name],
        repo_root,
        &GitRunOptions::default(),
    )
    .is_ok()
}

fn resolve_default_branch(
    repo_root: &Path,
    exclude_branch: &str,
    known_local: Option<&[BranchInfo]>,
    known_origin_head: Option<&str>,
) -> Result<String, String> {
    let has_local = |candidate: &str| -> bool {
        if let Some(branches) = known_local {
            branches.iter().any(|b| b.name == candidate)
        } else {
            local_branch_exists(repo_root, candidate)
        }
    };

    if known_local.is_some() {
        if let Some(candidate) = known_origin_head {
            let candidate = candidate.trim();
            if !candidate.is_empty() && candidate != exclude_branch && has_local(candidate) {
                return Ok(candidate.to_string());
            }
        }
    } else if let Ok((sym, _)) = run_git(
        &["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"],
        repo_root,
        &GitRunOptions::default(),
    ) {
        let candidate = sym
            .trim()
            .strip_prefix("refs/remotes/origin/")
            .unwrap_or("")
            .trim();
        if !candidate.is_empty() && candidate != exclude_branch && has_local(candidate) {
            return Ok(candidate.to_string());
        }
    }

    if let Ok((cfg, _)) = run_git(
        &["config", "--get", "init.defaultBranch"],
        repo_root,
        &GitRunOptions::default(),
    ) {
        let candidate = cfg.trim();
        if !candidate.is_empty() && candidate != exclude_branch && has_local(candidate) {
            return Ok(candidate.to_string());
        }
    }

    for candidate in ["main", "master", "develop", "trunk"] {
        if candidate != exclude_branch && has_local(candidate) {
            return Ok(candidate.to_string());
        }
    }

    if let Some(branches) = known_local {
        for b in branches {
            let candidate = b.name.trim();
            if !candidate.is_empty() && candidate != exclude_branch {
                return Ok(candidate.to_string());
            }
        }
    } else if let Ok((out, _)) = run_git(
        &["for-each-ref", "--format=%(refname:short)", "refs/heads"],
        repo_root,
        &GitRunOptions::default(),
    ) {
        for line in out.lines() {
            let candidate = line.trim();
            if !candidate.is_empty() && candidate != exclude_branch {
                return Ok(candidate.to_string());
            }
        }
    }

    Err("No other local branch available to switch to.".to_string())
}

pub fn get_branches(repo_root: &Path) -> Result<BranchesResult, String> {
    let format_arg = "--format=%(refname)\x1f%(refname:short)\x1f%(HEAD)\x1f%(upstream:short)\x1f%(objectname:short)\x1f%(subject)\x1f%(symref)";
    let (refs_out, _) = run_git(
        &["for-each-ref", format_arg, "refs/heads", "refs/remotes"],
        repo_root,
        &GitRunOptions::default(),
    )?;

    let mut local = Vec::new();
    let mut remote = Vec::new();
    let mut origin_head_branch: Option<String> = None;

    for line in refs_out.lines().filter(|l| !l.trim().is_empty()) {
        let parts: Vec<&str> = line.split('\x1f').collect();
        let full_ref = parts.first().copied().unwrap_or("");
        let short_ref = parts.get(1).copied().unwrap_or("");
        let current = parts.get(2).copied().unwrap_or("") == "*";
        let upstream = parts.get(3).copied().unwrap_or("").to_string();
        let sha = parts.get(4).copied().unwrap_or("").to_string();
        let subject = parts.get(5).copied().unwrap_or("").to_string();
        let symref = parts.get(6).copied().unwrap_or("");

        if let Some(local_name) = full_ref.strip_prefix("refs/heads/") {
            local.push(BranchInfo {
                name: local_name.to_string(),
                current,
                upstream,
                sha,
                subject,
            });
        } else if let Some(remote_name) = full_ref.strip_prefix("refs/remotes/") {
            if full_ref == "refs/remotes/origin/HEAD" {
                if let Some(target) = symref.trim().strip_prefix("refs/remotes/origin/") {
                    if !target.is_empty() {
                        origin_head_branch = Some(target.to_string());
                    }
                }
            }
            if full_ref.ends_with("/HEAD") || short_ref.ends_with("/HEAD") {
                continue;
            }
            remote.push(BranchInfo {
                name: remote_name.to_string(),
                current,
                upstream,
                sha,
                subject,
            });
        }
    }

    let current = local
        .iter()
        .find(|b| b.current)
        .map(|b| b.name.clone())
        .unwrap_or_default();
    let default_branch = resolve_default_branch(
        repo_root,
        "",
        Some(&local),
        origin_head_branch.as_deref(),
    )
    .unwrap_or_default();

    Ok(BranchesResult {
        current,
        default_branch,
        local,
        remote,
    })
}

pub fn create_branch(
    repo_root: &Path,
    name: &str,
    start_point: &str,
    checkout: bool,
) -> Result<String, String> {
    let clean = name.trim();
    if clean.is_empty()
        || clean.contains("..")
        || clean.chars().any(|c| c.is_whitespace() || "~^:?*[\\".contains(c))
    {
        return Err("Invalid branch name.".to_string());
    }
    let mut args = if checkout {
        vec!["checkout", "-b", clean]
    } else {
        vec!["branch", clean]
    };
    let sp = start_point.trim();
    if !sp.is_empty() {
        args.push(sp);
    }
    run_git(&args, repo_root, &GitRunOptions::default())?;
    Ok(clean.to_string())
}

pub fn switch_branch(repo_root: &Path, name: &str) -> Result<String, String> {
    let clean = name.trim();
    if clean.is_empty() {
        return Err("Missing branch name.".to_string());
    }
    let is_remote = !local_branch_exists(repo_root, clean)
        && run_git(
            &["show-ref", "--verify", "--quiet", &format!("refs/remotes/{clean}")],
            repo_root,
            &GitRunOptions::default(),
        )
        .is_ok();
    if is_remote {
        let local_name = clean.split_once('/').map(|(_, b)| b).unwrap_or(clean);
        if local_branch_exists(repo_root, local_name) {
            run_git(&["checkout", local_name], repo_root, &GitRunOptions::default())?;
        } else {
            run_git(
                &["checkout", "-b", local_name, "--track", clean],
                repo_root,
                &GitRunOptions::default(),
            )?;
        }
        return Ok(local_name.to_string());
    }
    run_git(&["checkout", clean], repo_root, &GitRunOptions::default())?;
    Ok(clean.to_string())
}

pub fn delete_branch(
    repo_root: &Path,
    name: &str,
    force: bool,
) -> Result<DeleteBranchResult, String> {
    let clean = name.trim();
    if clean.is_empty() {
        return Err("Missing branch name.".to_string());
    }
    if !local_branch_exists(repo_root, clean) {
        return Err(format!("Branch \"{clean}\" does not exist locally."));
    }

    let current = run_git(
        &["symbolic-ref", "--quiet", "--short", "HEAD"],
        repo_root,
        &GitRunOptions::default(),
    )
    .map(|(out, _)| out.trim().to_string())
    .unwrap_or_default();

    let mut switched_to: Option<String> = None;
    if current == clean {
        let fallback = resolve_default_branch(repo_root, clean, None, None)?;
        run_git(&["checkout", &fallback], repo_root, &GitRunOptions::default())?;
        switched_to = Some(fallback);
    }

    let delete_flag = if force { "-D" } else { "-d" };
    if let Err(err) = run_git(
        &["branch", delete_flag, clean],
        repo_root,
        &GitRunOptions::default(),
    ) {
        if switched_to.is_some() {
            let _ = run_git(&["checkout", clean], repo_root, &GitRunOptions::default());
        }
        return Err(err);
    }

    let current_branch = switched_to.unwrap_or(current);
    Ok(DeleteBranchResult {
        deleted_branch: clean.to_string(),
        current_branch,
    })
}

pub fn rename_branch(
    repo_root: &Path,
    old_name: &str,
    new_name: &str,
) -> Result<String, String> {
    let old_clean = old_name.trim();
    let new_clean = new_name.trim();
    if old_clean.is_empty() {
        return Err("Missing current branch name.".to_string());
    }
    if new_clean.is_empty() {
        return Err("Missing new branch name.".to_string());
    }
    if old_clean == new_clean {
        return Err("New branch name must be different from the current name.".to_string());
    }
    if !local_branch_exists(repo_root, old_clean) {
        return Err(format!("Branch \"{old_clean}\" does not exist locally."));
    }
    if local_branch_exists(repo_root, new_clean) {
        return Err(format!("Branch \"{new_clean}\" already exists."));
    }

    run_git(
        &["branch", "-m", old_clean, new_clean],
        repo_root,
        &GitRunOptions::default(),
    )?;

    Ok(new_clean.to_string())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitInfo {
    pub sha: String,
    pub short_sha: String,
    pub author: String,
    pub email: String,
    pub relative_date: String,
    pub subject: String,
    pub refs: String,
    pub unpushed: bool,
}

fn get_unpushed_shas(repo_root: &Path, branch: &str, limit: u32) -> HashSet<String> {
    let clean_branch = branch.trim();
    let rev_limit = (limit.clamp(1, 200) * 2).to_string();

    let (target_ref, upstream_spec) = if clean_branch.is_empty() {
        ("HEAD".to_string(), "@{u}".to_string())
    } else {
        let local_ref = format!("refs/heads/{clean_branch}");
        let is_local = run_git(
            &["show-ref", "--verify", "--quiet", &local_ref],
            repo_root,
            &GitRunOptions::default(),
        )
        .is_ok();
        if !is_local {
            return HashSet::new();
        }
        (clean_branch.to_string(), format!("{clean_branch}@{{u}}"))
    };

    let upstream = run_git(
        &["rev-parse", "--symbolic-full-name", &upstream_spec],
        repo_root,
        &GitRunOptions::default(),
    )
    .ok()
    .map(|(out, _)| out.trim().to_string())
    .filter(|s| !s.is_empty());

    let output = if let Some(up) = upstream {
        let range = format!("{up}..{target_ref}");
        run_git(
            &["rev-list", "-n", &rev_limit, &range],
            repo_root,
            &GitRunOptions::default(),
        )
    } else {
        run_git(
            &["rev-list", "-n", &rev_limit, &target_ref, "--not", "--remotes"],
            repo_root,
            &GitRunOptions::default(),
        )
    };

    match output {
        Ok((stdout, _)) => stdout
            .lines()
            .map(|l| l.trim())
            .filter(|l| !l.is_empty())
            .map(|l| l.to_string())
            .collect(),
        Err(_) => HashSet::new(),
    }
}

pub fn get_commits(repo_root: &Path, branch: &str, limit: u32) -> Result<Vec<CommitInfo>, String> {
    let safe_limit = limit.clamp(1, 200).to_string();
    let mut args = vec!["log"];
    let clean_branch = branch.trim();
    if !clean_branch.is_empty() {
        args.push(clean_branch);
    }
    args.push("-n");
    args.push(&safe_limit);
    args.push("--format=%H%x1f%h%x1f%an%x1f%ae%x1f%ar%x1f%s%x1f%D%x1e");
    args.push("--");

    match run_git(&args, repo_root, &GitRunOptions::default()) {
        Ok((stdout, _)) => {
            let unpushed_shas = if stdout.trim().is_empty() {
                HashSet::new()
            } else {
                get_unpushed_shas(repo_root, clean_branch, limit)
            };

            let commits = stdout
                .split('\x1e')
                .map(|r| r.trim())
                .filter(|r| !r.is_empty())
                .map(|rec| {
                    let parts: Vec<&str> = rec.split('\x1f').collect();
                    let sha = parts.first().copied().unwrap_or("").to_string();
                    let unpushed = unpushed_shas.contains(&sha);
                    CommitInfo {
                        sha,
                        short_sha: parts.get(1).copied().unwrap_or("").to_string(),
                        author: parts.get(2).copied().unwrap_or("").to_string(),
                        email: parts.get(3).copied().unwrap_or("").to_string(),
                        relative_date: parts.get(4).copied().unwrap_or("").to_string(),
                        subject: parts.get(5).copied().unwrap_or("").to_string(),
                        refs: parts.get(6).copied().unwrap_or("").to_string(),
                        unpushed,
                    }
                })
                .collect();
            Ok(commits)
        }
        Err(err) => {
            let lower = err.to_lowercase();
            if lower.contains("does not have any commits yet") {
                Ok(vec![])
            } else {
                Err(err)
            }
        }
    }
}

pub fn get_commit_diff(repo_root: &Path, sha: &str) -> Result<String, String> {
    let clean = sha.trim();
    if clean.len() < 4 || clean.len() > 40 || !clean.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Invalid commit SHA.".to_string());
    }
    run_git_diff_bounded(repo_root, &["show", "--stat", "--patch", clean])
}

pub fn get_branch_diff(repo_root: &Path, base: &str, head: &str) -> Result<String, String> {
    let base = base.trim();
    let head = head.trim();
    for ref_name in [base, head] {
        if ref_name.is_empty()
            || ref_name.starts_with('-')
            || ref_name.chars().any(char::is_whitespace)
        {
            return Err("Invalid branch name.".to_string());
        }
        let args = ["rev-parse", "--verify", ref_name];
        run_git(&args, repo_root, &GitRunOptions::default())?;
    }
    if base == head {
        return Ok(String::new());
    }

    let range = format!("{base}...{head}");
    run_git_diff_bounded(repo_root, &["diff", "--stat", "--patch", &range])
}

pub fn get_multi_commit_diff(repo_root: &Path, shas: &[String]) -> Result<String, String> {
    if shas.is_empty() {
        return Ok(String::new());
    }
    if shas.len() > MAX_MULTI_COMMIT_SHAS {
        return Err(format!(
            "Too many commits selected ({}). Please select at most {} commits to view a combined diff.",
            shas.len(),
            MAX_MULTI_COMMIT_SHAS
        ));
    }
    if shas.len() == 1 {
        return get_commit_diff(repo_root, &shas[0]);
    }
    let mut clean_shas = Vec::with_capacity(shas.len());
    for sha in shas {
        let clean = sha.trim();
        if clean.len() < 4 || clean.len() > 40 || !clean.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err("Invalid commit SHA.".to_string());
        }
        clean_shas.push(clean);
    }

    let oldest = clean_shas[0];
    let newest = clean_shas[clean_shas.len() - 1];
    let parent_ref = format!("{oldest}^");
    let has_parent = run_git(&["rev-parse", "--verify", &parent_ref], repo_root, &GitRunOptions::default()).is_ok();

    let is_contiguous = if has_parent {
        let range = format!("{parent_ref}..{newest}");
        run_git(&["rev-list", "--count", &range], repo_root, &GitRunOptions::default())
            .ok()
            .and_then(|(out, _)| out.trim().parse::<usize>().ok())
            .map(|count| count == clean_shas.len())
            .unwrap_or(false)
    } else {
        run_git(&["rev-list", "--count", newest], repo_root, &GitRunOptions::default())
            .ok()
            .and_then(|(out, _)| out.trim().parse::<usize>().ok())
            .map(|count| count == clean_shas.len())
            .unwrap_or(false)
    };

    if is_contiguous {
        let base = if has_parent {
            parent_ref.as_str()
        } else {
            // Git's well-known empty tree SHA for root commit ranges
            "4b825dc642cb6eb9a060e54bf8d69288fbee4904"
        };
        return run_git_diff_bounded(repo_root, &["diff", "--stat", "--patch", base, newest]);
    }

    let mut args = vec!["show", "--format=", "--stat", "--patch"];
    args.extend(clean_shas);
    run_git_diff_bounded(repo_root, &args)
}

pub fn commit_changes(
    repo_root: &Path,
    message: &str,
    description: &str,
    skip_husky: bool,
    stage_all: bool,
    no_verify: bool,
    signoff: bool,
    allow_empty: bool,
    co_authors: &[String],
) -> Result<String, String> {
    let clean_msg = message.trim();
    if clean_msg.is_empty() {
        return Err("Commit message is required.".to_string());
    }
    if stage_all {
        run_git(&["add", "-A"], repo_root, &GitRunOptions::default())?;
    }

    let trailers: Vec<String> = co_authors
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| format!("Co-authored-by: {s}"))
        .collect();

    let mut full_desc = description.trim().to_string();
    if !trailers.is_empty() {
        if !full_desc.is_empty() {
            full_desc.push_str("\n\n");
        }
        full_desc.push_str(&trailers.join("\n"));
    }

    let mut args = vec!["commit", "-m", clean_msg];
    if !full_desc.is_empty() {
        args.push("-m");
        args.push(&full_desc);
    }
    let effective_no_verify = skip_husky || no_verify;
    if effective_no_verify {
        args.push("--no-verify");
    }
    if signoff {
        args.push("--signoff");
    }
    if allow_empty {
        args.push("--allow-empty");
    }
    let (stdout, _) = run_git(
        &args,
        repo_root,
        &GitRunOptions {
            skip_husky: effective_no_verify,
            ..Default::default()
        },
    )?;
    Ok(stdout.trim().to_string())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PushResult {
    pub published: bool,
    pub branch: String,
    pub output: String,
}

pub fn push_or_publish(
    repo_root: &Path,
    publish: bool,
    skip_husky: bool,
    force_with_lease: bool,
    account_id: Option<String>,
) -> Result<PushResult, String> {
    let status = get_status(repo_root)?;
    if status.branch.is_empty() || status.branch == "(detached)" {
        return Err("Cannot push from a detached HEAD. Please switch to a branch first.".to_string());
    }
    let should_publish = publish || status.upstream.is_empty();
    let mut args = vec!["push".to_string()];
    if force_with_lease {
        let (remote_name, remote_branch) = if status.upstream.is_empty() {
            ("origin", status.branch.as_str())
        } else {
            status
                .upstream
                .split_once('/')
                .filter(|(name, branch)| !name.is_empty() && !branch.is_empty())
                .ok_or_else(|| format!("Invalid configured upstream: {}", status.upstream))?
        };
        let remote_ref = format!("refs/heads/{remote_branch}");
        let lease = if status.upstream.is_empty() {
            format!("--force-with-lease={remote_ref}:")
        } else {
            format!("--force-with-lease={remote_ref}")
        };
        let local_ref = format!("refs/heads/{}", status.branch);
        let refspec = format!("{local_ref}:{remote_ref}");
        args.push(lease);
        if should_publish {
            args.push("-u".to_string());
        }
        args.push(remote_name.to_string());
        args.push(refspec);
    } else {
        if should_publish {
            args.push("-u".to_string());
            args.push("origin".to_string());
            args.push(status.branch.clone());
        }
    }
    if skip_husky {
        args.push("--no-verify".to_string());
    }

    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let (stdout, stderr) = run_git(
        &args,
        repo_root,
        &GitRunOptions {
            skip_husky,
            account_id,
            ..Default::default()
        },
    )?;
    let combined = [stdout.trim(), stderr.trim()]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n");

    Ok(PushResult {
        published: should_publish,
        branch: status.branch,
        output: combined,
    })
}

pub fn fetch_or_pull(
    repo_root: &Path,
    action: &str,
    account_id: Option<String>,
) -> Result<String, String> {
    let opts = GitRunOptions {
        account_id,
        ..Default::default()
    };
    let (stdout, stderr) = if action == "pull" {
        run_git(&["pull"], repo_root, &opts)?
    } else {
        run_git(&["fetch", "--all", "--prune"], repo_root, &opts)?
    };
    Ok([stdout.trim(), stderr.trim()]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n"))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StashInfo {
    pub r#ref: String,
    pub message: String,
    pub relative_date: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeInfo {
    pub path: String,
    pub head: String,
    pub branch: Option<String>,
    pub is_bare: bool,
    pub is_detached: bool,
    pub is_locked: bool,
    pub lock_reason: Option<String>,
    pub is_prunable: bool,
    pub prunable_reason: Option<String>,
    pub is_main: bool,
    pub is_current: bool,
}

pub fn parse_worktree_porcelain(stdout: &str, repo_root: &Path) -> Vec<WorktreeInfo> {
    let canonical_repo = std::fs::canonicalize(repo_root).ok();
    let repo_root_str = repo_root.to_string_lossy();
    let mut worktrees = Vec::new();

    for (idx, block) in stdout.split("\n\n").enumerate() {
        let block = block.trim();
        if block.is_empty() {
            continue;
        }
        let mut path = String::new();
        let mut head = String::new();
        let mut branch = None;
        let mut is_bare = false;
        let mut is_detached = false;
        let mut is_locked = false;
        let mut lock_reason = None;
        let mut is_prunable = false;
        let mut prunable_reason = None;

        for line in block.lines() {
            let line = line.trim();
            if let Some(p) = line.strip_prefix("worktree ") {
                path = p.to_string();
            } else if let Some(h) = line.strip_prefix("HEAD ") {
                head = h.to_string();
            } else if let Some(b) = line.strip_prefix("branch ") {
                let short = b.strip_prefix("refs/heads/").unwrap_or(b);
                branch = Some(short.to_string());
            } else if line == "bare" {
                is_bare = true;
            } else if line == "detached" {
                is_detached = true;
            } else if line == "locked" {
                is_locked = true;
            } else if let Some(reason) = line.strip_prefix("locked ") {
                is_locked = true;
                let r = reason.trim();
                if !r.is_empty() {
                    lock_reason = Some(r.to_string());
                }
            } else if line == "prunable" {
                is_prunable = true;
            } else if let Some(reason) = line.strip_prefix("prunable ") {
                is_prunable = true;
                let r = reason.trim();
                if !r.is_empty() {
                    prunable_reason = Some(r.to_string());
                }
            }
        }

        if path.is_empty() {
            continue;
        }

        let is_current = match (&canonical_repo, std::fs::canonicalize(&path).ok()) {
            (Some(a), Some(b)) => a == &b,
            _ => path == repo_root_str.as_ref(),
        };

        worktrees.push(WorktreeInfo {
            path,
            head,
            branch,
            is_bare,
            is_detached,
            is_locked,
            lock_reason,
            is_prunable,
            prunable_reason,
            is_main: idx == 0,
            is_current,
        });
    }

    worktrees
}

pub fn list_worktrees(repo_root: &Path) -> Result<Vec<WorktreeInfo>, String> {
    let (stdout, _) = run_git(
        &["worktree", "list", "--porcelain"],
        repo_root,
        &GitRunOptions::default(),
    )?;
    Ok(parse_worktree_porcelain(&stdout, repo_root))
}

pub fn list_stashes(repo_root: &Path) -> Result<Vec<StashInfo>, String> {
    let (stdout, _) = run_git(
        &["stash", "list", "--format=%gd%x1f%gs%x1f%ar%x1e"],
        repo_root,
        &GitRunOptions::default(),
    )?;
    let stashes = stdout
        .split('\x1e')
        .map(|r| r.trim())
        .filter(|r| !r.is_empty())
        .map(|rec| {
            let parts: Vec<&str> = rec.split('\x1f').collect();
            StashInfo {
                r#ref: parts.first().copied().unwrap_or("").to_string(),
                message: parts.get(1).copied().unwrap_or("").to_string(),
                relative_date: parts.get(2).copied().unwrap_or("").to_string(),
            }
        })
        .collect();
    Ok(stashes)
}

fn validate_stash_ref(stash_ref: &str) -> Result<(), String> {
    if let Some(inner) = stash_ref
        .strip_prefix("stash@{")
        .and_then(|s| s.strip_suffix('}'))
    {
        if !inner.is_empty() && inner.chars().all(|c| c.is_ascii_digit()) {
            return Ok(());
        }
    }
    Err("Invalid stash reference.".to_string())
}

pub fn get_stash_diff(repo_root: &Path, stash_ref: &str) -> Result<String, String> {
    validate_stash_ref(stash_ref)?;
    run_git_diff_bounded(repo_root, &["stash", "show", "-p", stash_ref])
}

pub fn stash_action(
    repo_root: &Path,
    action: &str,
    stash_ref: &str,
    message: &str,
    include_untracked: bool,
    include_all: bool,
) -> Result<String, String> {
    if action == "push" {
        let mut args = vec!["stash", "push"];
        if include_all {
            args.push("-a");
        } else if include_untracked {
            args.push("-u");
        }
        let clean_msg = message.trim();
        if !clean_msg.is_empty() {
            args.push("-m");
            args.push(clean_msg);
        }
        let (stdout, _) = run_git(&args, repo_root, &GitRunOptions::default())?;
        return Ok(stdout.trim().to_string());
    }
    validate_stash_ref(stash_ref)?;
    if action == "rename" {
        let clean_msg = message.trim();
        if clean_msg.is_empty() {
            return Err("Stash name cannot be empty.".to_string());
        }
        let (sha_out, _) = run_git(
            &["rev-parse", "--verify", stash_ref],
            repo_root,
            &GitRunOptions::default(),
        )?;
        let sha = sha_out.trim();
        if sha.is_empty() {
            return Err("Could not resolve stash commit.".to_string());
        }
        run_git(&["stash", "drop", stash_ref], repo_root, &GitRunOptions::default())?;
        let (stdout, _) = run_git(
            &["stash", "store", "-m", clean_msg, sha],
            repo_root,
            &GitRunOptions::default(),
        )?;
        return Ok(stdout.trim().to_string());
    }
    if !matches!(action, "apply" | "pop" | "drop") {
        return Err("Unsupported stash action.".to_string());
    }
    let (stdout, _) = run_git(&["stash", action, stash_ref], repo_root, &GitRunOptions::default())?;
    Ok(stdout.trim().to_string())
}

fn wrap_conflict_err(err: String, repo_root: &Path, operation: &str) -> String {
    if let Ok(status) = get_status(repo_root) {
        let has_conflicts = !status.conflicts.is_empty()
            || status.in_progress.cherry_pick
            || status.in_progress.rebase
            || status.in_progress.merge
            || status.in_progress.revert;
        if has_conflicts {
            return GitErrorPayload::conflict(err, operation);
        }
    }
    GitErrorPayload::plain(err)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CherryPickResult {
    pub count: usize,
    pub target_branch: String,
    pub output: String,
}

pub fn cherry_pick(
    repo_root: &Path,
    shas: &[String],
    target_branch: &str,
    action: &str,
) -> Result<CherryPickResult, String> {
    let opts = GitRunOptions {
        git_editor_true: true,
        ..Default::default()
    };

    if action == "continue" {
        let (stdout, _) = run_git(&["cherry-pick", "--continue"], repo_root, &opts)
            .map_err(|e| wrap_conflict_err(e, repo_root, "cherry-pick"))?;
        return Ok(CherryPickResult {
            count: 0,
            target_branch: String::new(),
            output: stdout.trim().to_string(),
        });
    }
    if action == "skip" {
        let (stdout, _) = run_git(&["cherry-pick", "--skip"], repo_root, &opts)
            .map_err(|e| wrap_conflict_err(e, repo_root, "cherry-pick"))?;
        return Ok(CherryPickResult {
            count: 0,
            target_branch: String::new(),
            output: stdout.trim().to_string(),
        });
    }
    if action == "abort" {
        let (stdout, _) = run_git(&["cherry-pick", "--abort"], repo_root, &GitRunOptions::default())
            .map_err(GitErrorPayload::plain)?;
        return Ok(CherryPickResult {
            count: 0,
            target_branch: String::new(),
            output: stdout.trim().to_string(),
        });
    }

    let clean_shas: Vec<String> = shas
        .iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    if clean_shas.is_empty()
        || clean_shas
            .iter()
            .any(|s| s.len() < 4 || s.len() > 40 || !s.chars().all(|c| c.is_ascii_hexdigit()))
    {
        return Err(GitErrorPayload::plain("Invalid commit SHA for cherry-pick."));
    }

    let clean_target = target_branch.trim();
    if !clean_target.is_empty() {
        let status = get_status(repo_root).map_err(GitErrorPayload::plain)?;
        if status.branch != clean_target {
            run_git(&["checkout", clean_target], repo_root, &GitRunOptions::default())
                .map_err(GitErrorPayload::plain)?;
        }
    }

    let mut args = vec!["cherry-pick"];
    for s in &clean_shas {
        args.push(s.as_str());
    }
    let (stdout, _) = run_git(&args, repo_root, &opts)
        .map_err(|e| wrap_conflict_err(e, repo_root, "cherry-pick"))?;

    Ok(CherryPickResult {
        count: clean_shas.len(),
        target_branch: clean_target.to_string(),
        output: stdout.trim().to_string(),
    })
}

fn count_conflict_markers(text: &str) -> usize {
    text.lines()
        .filter(|line| line.starts_with("<<<<<<<"))
        .count()
}

fn ensure_conflict_markers_cleared(repo_root: &Path, file_path: &str) -> Result<(), String> {
    let resolved = resolve_safe_path(repo_root, file_path)?;
    let metadata = match fs::metadata(&resolved) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(format!("Failed to inspect conflicted file: {error}")),
    };
    if metadata.len() > 512 * 1024 {
        return Err(
            "Marker check is unavailable for files larger than 512 KiB. Review the file and explicitly confirm marking it resolved."
                .to_string(),
        );
    }
    let bytes = fs::read(&resolved).map_err(|e| format!("Failed to inspect conflicted file: {e}"))?;
    if bytes.contains(&0) {
        return Err(
            "Marker check is unavailable for binary files. Choose a side or explicitly confirm marking it resolved."
                .to_string(),
        );
    }
    let text = String::from_utf8(bytes)
        .map_err(|_| "Marker check is unavailable for non-UTF-8 files. Review and explicitly confirm.".to_string())?;
    let marker_count = count_conflict_markers(&text);
    if marker_count > 0 {
        return Err(format!(
            "{marker_count} conflict marker block(s) remain. Resolve them or explicitly confirm marking the file resolved."
        ));
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictFileInfo {
    pub path: String,
    pub status: String,
    pub marker_count: Option<usize>,
    pub binary: bool,
    pub missing: bool,
    pub large: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictsResult {
    pub operation: Option<String>,
    pub branch: String,
    pub in_progress: InProgressOps,
    pub conflicts: Vec<ConflictFileInfo>,
}

pub fn get_conflict_files(repo_root: &Path) -> Result<ConflictsResult, String> {
    let status = get_status(repo_root)?;
    let operation = if status.in_progress.cherry_pick {
        Some("cherry-pick".to_string())
    } else if status.in_progress.rebase {
        Some("rebase".to_string())
    } else if status.in_progress.revert {
        Some("revert".to_string())
    } else if status.in_progress.merge {
        Some("merge".to_string())
    } else {
        None
    };

    let mut files = Vec::new();
    for item in &status.conflicts {
        let mut marker_count = None;
        let mut binary = false;
        let mut missing = false;
        let mut large = false;
        let resolved = resolve_safe_path(repo_root, &item.path)?;
        match fs::metadata(&resolved) {
            Ok(meta) if meta.len() > 512 * 1024 => large = true,
            Ok(_) => {
                let bytes = fs::read(&resolved)
                    .map_err(|e| format!("Failed to inspect conflicted file {}: {e}", item.path))?;
                if bytes.contains(&0) {
                    binary = true;
                } else if let Ok(text) = String::from_utf8(bytes) {
                    marker_count = Some(count_conflict_markers(&text));
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => missing = true,
            Err(error) => {
                return Err(format!(
                    "Failed to inspect conflicted file {}: {error}",
                    item.path
                ))
            }
        }
        files.push(ConflictFileInfo {
            path: item.path.clone(),
            status: item.status.clone(),
            marker_count,
            binary,
            missing,
            large,
        });
    }

    Ok(ConflictsResult {
        operation,
        branch: status.branch,
        in_progress: status.in_progress,
        conflicts: files,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictFileContent {
    pub file_path: String,
    pub content: String,
    pub marker_count: usize,
}

pub fn get_conflict_file_content(repo_root: &Path, file_path: &str) -> Result<ConflictFileContent, String> {
    let resolved = resolve_safe_path(repo_root, file_path)?;
    let meta = fs::metadata(&resolved).map_err(|e| format!("Failed to inspect file: {e}"))?;
    if meta.len() > 1024 * 1024 {
        return Err("Conflicted file is too large to edit inline (> 1 MB). Please open it in VS Code.".to_string());
    }
    let bytes = fs::read(&resolved).map_err(|e| format!("Failed to read file: {e}"))?;
    if bytes.contains(&0) {
        return Err("Binary file cannot be edited inline. Use Current/Incoming or open in VS Code.".to_string());
    }
    let content = String::from_utf8(bytes)
        .map_err(|_| "Conflicted file is not valid UTF-8 and cannot be edited inline.".to_string())?;
    let marker_count = count_conflict_markers(&content);
    Ok(ConflictFileContent {
        file_path: file_path.to_string(),
        content,
        marker_count,
    })
}

pub fn resolve_conflict_file(
    repo_root: &Path,
    file_path: &str,
    strategy: &str,
    content: &str,
) -> Result<(), String> {
    let resolved = resolve_safe_path(repo_root, file_path)?;
    match strategy {
        "ours" => {
            run_git(&["checkout", "--ours", "--", file_path], repo_root, &GitRunOptions::default())?;
            run_git(&["add", "--", file_path], repo_root, &GitRunOptions::default())?;
        }
        "theirs" => {
            run_git(&["checkout", "--theirs", "--", file_path], repo_root, &GitRunOptions::default())?;
            run_git(&["add", "--", file_path], repo_root, &GitRunOptions::default())?;
        }
        "mark-resolved" => {
            ensure_conflict_markers_cleared(repo_root, file_path)?;
            run_git(&["add", "-A", "--", file_path], repo_root, &GitRunOptions::default())?;
        }
        "mark-resolved-allow-markers" => {
            run_git(&["add", "-A", "--", file_path], repo_root, &GitRunOptions::default())?;
        }
        "content" | "content-allow-markers" => {
            let marker_count = count_conflict_markers(content);
            if strategy == "content" && marker_count > 0 {
                return Err(format!(
                    "{marker_count} conflict marker block(s) remain. Review the content or explicitly confirm saving it with markers."
                ));
            }
            fs::write(&resolved, content).map_err(|e| format!("Failed to write file: {e}"))?;
            run_git(&["add", "--", file_path], repo_root, &GitRunOptions::default())?;
        }
        _ => return Err("Unsupported conflict resolution strategy.".to_string()),
    }
    Ok(())
}

pub fn squash_commits(
    repo_root: &Path,
    count: u32,
    message: &str,
    skip_husky: bool,
) -> Result<String, String> {
    if !(2..=100).contains(&count) {
        return Err("Squash count must be between 2 and 100.".to_string());
    }
    let clean_msg = message.trim();
    if clean_msg.is_empty() {
        return Err("New commit message is required for squash.".to_string());
    }
    let (porcelain, _) = run_git(
        &["status", "--porcelain"],
        repo_root,
        &GitRunOptions {
            no_optional_locks: true,
            ..Default::default()
        },
    )?;
    if !porcelain.trim().is_empty() {
        return Err("Working tree has uncommitted changes. Please commit or stash them before squashing.".to_string());
    }

    let (head_out, _) = run_git(&["rev-parse", "HEAD"], repo_root, &GitRunOptions::default())?;
    let original_head = head_out.trim().to_string();
    let (ref_out, _) = run_git(
        &["rev-parse", "--symbolic-full-name", "HEAD"],
        repo_root,
        &GitRunOptions::default(),
    )?;
    let head_ref = ref_out.trim().to_string();
    let workspace = create_squash_workspace(repo_root, &original_head)?;
    let recovery_path = workspace.to_string_lossy().to_string();

    let squash_result = (|| {
        let target = format!("HEAD~{count}");
        run_git(
            &["reset", "--soft", &target],
            &workspace,
            &GitRunOptions::default(),
        )?;
        create_squash_commit(&workspace, clean_msg, "", skip_husky)
    })();

    let output = match squash_result {
        Ok(output) => output,
        Err(error) => {
            return Err(format!(
                "{error}\nThe squash did not update the original branch. The recovery workspace was retained at: {recovery_path}"
            ));
        }
    };

    finish_squash_workspace(repo_root, &workspace, &head_ref, &original_head, &output)
}

fn create_squash_commit(
    repo_root: &Path,
    message: &str,
    description: &str,
    skip_husky: bool,
) -> Result<String, String> {
    let mut args = vec!["commit", "-m", message];
    if !description.trim().is_empty() {
        args.push("-m");
        args.push(description.trim());
    }
    if skip_husky {
        args.push("--no-verify");
    }
    let (stdout, _) = run_git(
        &args,
        repo_root,
        &GitRunOptions {
            skip_husky,
            ..Default::default()
        },
    )?;
    Ok(stdout.trim().to_string())
}

fn create_squash_workspace(repo_root: &Path, head: &str) -> Result<PathBuf, String> {
    let workspace = std::env::temp_dir().join(format!("git-studio-squash-{}", Uuid::new_v4()));
    let workspace_arg = workspace
        .to_str()
        .ok_or_else(|| "Temporary squash workspace path is not valid UTF-8.".to_string())?;
    run_git(
        &["worktree", "add", "--detach", workspace_arg, head],
        repo_root,
        &GitRunOptions::default(),
    )?;
    Ok(workspace)
}

fn finish_squash_workspace(
    repo_root: &Path,
    workspace: &Path,
    head_ref: &str,
    original_head: &str,
    commit_output: &str,
) -> Result<String, String> {
    let (new_head, _) = run_git(&["rev-parse", "HEAD"], workspace, &GitRunOptions::default())
        .map_err(|error| {
            format!(
                "{error}\nThe squash did not update the original branch. The recovery workspace was retained at: {}",
                workspace.display()
            )
        })?;
    let new_head = new_head.trim();
    run_git(
        &["update-ref", head_ref, new_head, original_head],
        repo_root,
        &GitRunOptions::default(),
    )
    .map_err(|error| {
        format!(
            "Squash completed in the recovery workspace, but the original branch changed concurrently and was not updated: {error}\nRecovery workspace retained at: {}",
            workspace.display()
        )
    })?;

    let workspace_arg = workspace.to_string_lossy().to_string();
    match run_git(
        &["worktree", "remove", &workspace_arg],
        repo_root,
        &GitRunOptions::default(),
    ) {
        Ok(_) => Ok(commit_output.to_string()),
        Err(error) => Ok(format!(
            "{commit_output}\nSquash succeeded, but the recovery workspace could not be removed: {error}\nInspect or remove it at: {}",
            workspace.display()
        )),
    }
}

pub fn rebase_branch(
    repo_root: &Path,
    target_branch: &str,
    action: &str,
) -> Result<String, String> {
    let opts = GitRunOptions {
        git_editor_true: true,
        ..Default::default()
    };
    if action == "continue" {
        let (stdout, _) = run_git(&["rebase", "--continue"], repo_root, &opts)
            .map_err(|e| wrap_conflict_err(e, repo_root, "rebase"))?;
        return Ok(stdout.trim().to_string());
    }
    if action == "skip" {
        let (stdout, _) = run_git(&["rebase", "--skip"], repo_root, &opts)
            .map_err(|e| wrap_conflict_err(e, repo_root, "rebase"))?;
        return Ok(stdout.trim().to_string());
    }
    if action == "abort" {
        let (stdout, _) = run_git(&["rebase", "--abort"], repo_root, &GitRunOptions::default())
            .map_err(GitErrorPayload::plain)?;
        return Ok(stdout.trim().to_string());
    }
    let clean_target = target_branch.trim();
    if clean_target.is_empty() {
        return Err(GitErrorPayload::plain("Target branch is required for rebase."));
    }
    let (stdout, _) = run_git(&["rebase", clean_target], repo_root, &opts)
        .map_err(|e| wrap_conflict_err(e, repo_root, "rebase"))?;
    Ok(stdout.trim().to_string())
}

fn validate_sha(sha: &str) -> Result<String, String> {
    let clean = sha.trim();
    if clean.len() < 4 || clean.len() > 40 || !clean.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Invalid commit SHA.".to_string());
    }
    Ok(clean.to_string())
}

pub fn create_tag(
    repo_root: &Path,
    sha: &str,
    name: &str,
    message: &str,
) -> Result<String, String> {
    let clean_sha = validate_sha(sha)?;
    let clean_name = name.trim();
    if clean_name.is_empty()
        || clean_name.contains("..")
        || clean_name
            .chars()
            .any(|c| c.is_whitespace() || "~^:?*[\\".contains(c))
    {
        return Err("Invalid tag name.".to_string());
    }
    let clean_msg = message.trim();
    if clean_msg.is_empty() {
        run_git(
            &["tag", clean_name, &clean_sha],
            repo_root,
            &GitRunOptions::default(),
        )?;
    } else {
        run_git(
            &["tag", "-a", clean_name, "-m", clean_msg, &clean_sha],
            repo_root,
            &GitRunOptions::default(),
        )?;
    }
    Ok(clean_name.to_string())
}

pub fn revert_commits(
    repo_root: &Path,
    shas: &[String],
    action: &str,
) -> Result<String, String> {
    let opts = GitRunOptions {
        git_editor_true: true,
        ..Default::default()
    };

    if action == "continue" {
        let (stdout, _) = run_git(&["revert", "--continue"], repo_root, &opts)
            .map_err(|e| wrap_conflict_err(e, repo_root, "revert"))?;
        return Ok(stdout.trim().to_string());
    }
    if action == "skip" {
        let (stdout, _) = run_git(&["revert", "--skip"], repo_root, &opts)
            .map_err(|e| wrap_conflict_err(e, repo_root, "revert"))?;
        return Ok(stdout.trim().to_string());
    }
    if action == "abort" {
        let (stdout, _) = run_git(&["revert", "--abort"], repo_root, &GitRunOptions::default())
            .map_err(GitErrorPayload::plain)?;
        return Ok(stdout.trim().to_string());
    }

    let mut clean_shas = Vec::with_capacity(shas.len());
    for s in shas {
        clean_shas.push(validate_sha(s).map_err(GitErrorPayload::plain)?);
    }
    if clean_shas.is_empty() {
        return Err(GitErrorPayload::plain("No commits specified to revert."));
    }

    let mut args = vec!["revert", "--no-edit"];
    for s in &clean_shas {
        args.push(s.as_str());
    }
    let (stdout, _) = run_git(&args, repo_root, &opts)
        .map_err(|e| wrap_conflict_err(e, repo_root, "revert"))?;
    Ok(stdout.trim().to_string())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitMessageInfo {
    pub subject: String,
    pub body: String,
}

pub fn get_commit_message(repo_root: &Path, sha: &str) -> Result<CommitMessageInfo, String> {
    let clean_sha = validate_sha(sha)?;
    let (stdout, _) = run_git(
        &["log", "-1", "--format=%s%x1f%b", &clean_sha],
        repo_root,
        &GitRunOptions::default(),
    )?;
    let mut parts = stdout.splitn(2, '\x1f');
    let subject = parts.next().unwrap_or("").trim().to_string();
    let body = parts.next().unwrap_or("").trim().to_string();
    Ok(CommitMessageInfo { subject, body })
}

pub fn amend_commit(
    repo_root: &Path,
    message: &str,
    description: &str,
    skip_husky: bool,
) -> Result<String, String> {
    let clean_msg = message.trim();
    if clean_msg.is_empty() {
        return Err("Commit message is required.".to_string());
    }
    let mut args = vec!["commit", "--amend", "-m", clean_msg];
    let clean_desc = description.trim();
    if !clean_desc.is_empty() {
        args.push("-m");
        args.push(clean_desc);
    }
    if skip_husky {
        args.push("--no-verify");
    }
    let (stdout, _) = run_git(
        &args,
        repo_root,
        &GitRunOptions {
            skip_husky,
            ..Default::default()
        },
    )?;
    Ok(stdout.trim().to_string())
}

pub fn undo_commit(repo_root: &Path) -> Result<CommitMessageInfo, String> {
    let (head_sha, _) = run_git(&["rev-parse", "HEAD"], repo_root, &GitRunOptions::default())
        .map_err(|_| "No commit to undo.".to_string())?;
    let msg = get_commit_message(repo_root, head_sha.trim())?;

    let has_parent = run_git(
        &["rev-parse", "--verify", "HEAD~1"],
        repo_root,
        &GitRunOptions::default(),
    )
    .is_ok();

    if has_parent {
        run_git(&["reset", "--soft", "HEAD~1"], repo_root, &GitRunOptions::default())?;
    } else {
        run_git(&["update-ref", "-d", "HEAD"], repo_root, &GitRunOptions::default())?;
    }

    Ok(msg)
}

pub fn reset_to_commit(repo_root: &Path, sha: &str, mode: &str) -> Result<String, String> {
    let clean_sha = validate_sha(sha)?;
    let flag = match mode.trim() {
        "soft" => "--soft",
        "mixed" => "--mixed",
        "hard" => "--hard",
        _ => return Err("Invalid reset mode. Expected soft, mixed, or hard.".to_string()),
    };
    let (stdout, _) = run_git(
        &["reset", flag, &clean_sha],
        repo_root,
        &GitRunOptions::default(),
    )?;
    Ok(stdout.trim().to_string())
}

pub fn checkout_commit(repo_root: &Path, sha: &str) -> Result<String, String> {
    let clean_sha = validate_sha(sha)?;
    let (stdout, stderr) = run_git(
        &["checkout", &clean_sha],
        repo_root,
        &GitRunOptions::default(),
    )?;
    Ok([stdout.trim(), stderr.trim()]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n"))
}

struct TempFileGuard {
    path: PathBuf,
}

impl TempFileGuard {
    fn new(prefix: &str, content: &str, executable: bool) -> Result<Self, String> {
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

struct WorktreeGuard<'a> {
    repo_root: &'a Path,
    workspace: PathBuf,
    armed: bool,
}

impl<'a> WorktreeGuard<'a> {
    fn new(repo_root: &'a Path, workspace: PathBuf) -> Self {
        Self {
            repo_root,
            workspace,
            armed: true,
        }
    }

    fn path(&self) -> &Path {
        &self.workspace
    }

    fn disarm(&mut self) {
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

/// Squash 2 or more contiguous commits on the current branch.
/// `shas` must be ordered oldest -> newest.
pub fn squash_selected_commits(
    repo_root: &Path,
    shas: &[String],
    message: &str,
    description: &str,
    skip_husky: bool,
) -> Result<String, String> {
    if shas.len() < 2 {
        return Err(GitErrorPayload::plain(
            "Select at least 2 commits to squash.",
        ));
    }
    let clean_msg = message.trim();
    if clean_msg.is_empty() {
        return Err(GitErrorPayload::plain(
            "Commit message is required for squash.",
        ));
    }

    let mut clean_shas = Vec::with_capacity(shas.len());
    for s in shas {
        clean_shas.push(validate_sha(s).map_err(GitErrorPayload::plain)?);
    }

    let (porcelain, _) = run_git(
        &["status", "--porcelain"],
        repo_root,
        &GitRunOptions {
            no_optional_locks: true,
            ..Default::default()
        },
    )
    .map_err(GitErrorPayload::plain)?;
    if !porcelain.trim().is_empty() {
        return Err(GitErrorPayload::plain(
            "Working tree has uncommitted changes. Please commit or stash them before squashing.",
        ));
    }

    let (head_out, _) = run_git(&["rev-parse", "HEAD"], repo_root, &GitRunOptions::default())
        .map_err(GitErrorPayload::plain)?;
    let head_sha = head_out.trim().to_string();
    let (ref_out, _) = run_git(
        &["rev-parse", "--symbolic-full-name", "HEAD"],
        repo_root,
        &GitRunOptions::default(),
    )
    .map_err(GitErrorPayload::plain)?;
    let head_ref = ref_out.trim().to_string();
    let mut worktree = WorktreeGuard::new(
        repo_root,
        create_squash_workspace(repo_root, &head_sha).map_err(GitErrorPayload::plain)?,
    );

    let oldest = &clean_shas[0];
    let newest = &clean_shas[clean_shas.len() - 1];

    // Check if oldest has a parent
    let oldest_parent = run_git(
        &["rev-parse", "--verify", &format!("{oldest}^")],
        worktree.path(),
        &GitRunOptions::default(),
    )
    .ok()
    .map(|(s, _)| s.trim().to_string());

    // Fast path: newest selected commit is HEAD and selected commits are contiguous
    if newest == &head_sha {
        let rev_range = if let Some(ref parent) = oldest_parent {
            format!("{parent}..HEAD")
        } else {
            "HEAD".to_string()
        };
        let (rev_out, _) = run_git(
            &["rev-list", "--reverse", &rev_range],
            worktree.path(),
            &GitRunOptions::default(),
        )
        .map_err(GitErrorPayload::plain)?;
        let actual: Vec<&str> = rev_out.lines().map(|l| l.trim()).filter(|l| !l.is_empty()).collect();
        let expected: Vec<&str> = clean_shas.iter().map(|s| s.as_str()).collect();

        if actual == expected {
            if let Some(ref parent) = oldest_parent {
                run_git(&["reset", "--soft", parent], worktree.path(), &GitRunOptions::default())
                    .map_err(GitErrorPayload::plain)?;
            } else {
                run_git(&["update-ref", "-d", "HEAD"], worktree.path(), &GitRunOptions::default())
                    .map_err(GitErrorPayload::plain)?;
            }
            let clean_desc = description.trim();
            let output = match create_squash_commit(worktree.path(), clean_msg, clean_desc, skip_husky) {
                Ok(output) => output,
                Err(error) => {
                    worktree.disarm();
                    return Err(GitErrorPayload::plain(format!(
                        "{error}\nThe squash did not update the original branch. The recovery workspace was retained at: {}",
                        worktree.path().display()
                    )));
                }
            };
            worktree.disarm();
            return finish_squash_workspace(
                repo_root,
                worktree.path(),
                &head_ref,
                &head_sha,
                &output,
            )
            .map_err(GitErrorPayload::plain);
        }
    }

    // General path: contiguous commits below HEAD on current branch via non-interactive rebase
    let full_message = if description.trim().is_empty() {
        format!("{clean_msg}\n")
    } else {
        format!("{clean_msg}\n\n{}\n", description.trim())
    };
    let msg_guard = TempFileGuard::new("git-studio-squash-msg", &full_message, false)
        .map_err(GitErrorPayload::plain)?;

    let editor_script = "#!/bin/sh\ncp \"$GIT_STUDIO_SQUASH_MSG_FILE\" \"$1\"\n";
    let editor_guard = TempFileGuard::new("git-studio-squash-editor.sh", editor_script, true)
        .map_err(GitErrorPayload::plain)?;

    let mut seq_cases = String::new();
    for sha in &clean_shas[1..] {
        seq_cases.push_str(&format!(
            "      case \"{sha}\" in \"$sha\"*) is_fixup=1 ;; esac\n"
        ));
    }

    let seq_script = format!(
        "#!/bin/sh\n\
FILE=\"$1\"\n\
TMP=\"$FILE.tmp\"\n\
: > \"$TMP\"\n\
while IFS= read -r line; do\n\
  case \"$line\" in\n\
    \"pick \"*)\n\
      rest=\"${{line#pick }}\"\n\
      sha=\"${{rest%% *}}\"\n\
      is_oldest=0\n\
      case \"{oldest}\" in \"$sha\"*) is_oldest=1 ;; esac\n\
      if [ \"$is_oldest\" = \"1\" ]; then\n\
        printf 'reword %s\\n' \"$rest\" >> \"$TMP\"\n\
      else\n\
        is_fixup=0\n\
{seq_cases}\
        if [ \"$is_fixup\" = \"1\" ]; then\n\
          printf 'fixup %s\\n' \"$rest\" >> \"$TMP\"\n\
        else\n\
          printf '%s\\n' \"$line\" >> \"$TMP\"\n\
        fi\n\
      fi\n\
      ;;\n\
    *)\n\
      printf '%s\\n' \"$line\" >> \"$TMP\"\n\
      ;;\n\
  esac\n\
done < \"$FILE\"\n\
mv \"$TMP\" \"$FILE\"\n"
    );
    let seq_guard = TempFileGuard::new("git-studio-squash-seq.sh", &seq_script, true)
        .map_err(GitErrorPayload::plain)?;

    let mut cmd = Command::new("git");
    cmd.current_dir(worktree.path());
    cmd.env("PATH", enhanced_path());
    cmd.env("GIT_TERMINAL_PROMPT", "0");
    cmd.env("GIT_SEQUENCE_EDITOR", &seq_guard.path);
    cmd.env("GIT_EDITOR", &editor_guard.path);
    cmd.env("GIT_STUDIO_SQUASH_MSG_FILE", &msg_guard.path);
    if skip_husky {
        cmd.env("HUSKY", "0");
    }

    cmd.args(["rebase", "-i"]);
    if let Some(ref parent) = oldest_parent {
        cmd.arg(parent);
    } else {
        cmd.arg("--root");
    }

    let output = cmd
        .output()
        .map_err(|e| GitErrorPayload::plain(format!("Failed to execute git rebase: {e}")))?;
    let stdout = bytes_to_string_lossy(output.stdout);
    let stderr = bytes_to_string_lossy(output.stderr);

    if !output.status.success() {
        let msg = if !stderr.trim().is_empty() {
            stderr.trim().to_string()
        } else if !stdout.trim().is_empty() {
            stdout.trim().to_string()
        } else {
            "git rebase failed while squashing commits".to_string()
        };
        worktree.disarm();
        return Err(GitErrorPayload::plain(format!(
            "{msg}\nThe squash did not update the original branch. The recovery workspace was retained at: {}",
            worktree.path().display()
        )));
    }

    worktree.disarm();
    finish_squash_workspace(
        repo_root,
        worktree.path(),
        &head_ref,
        &head_sha,
        stdout.trim(),
    )
    .map_err(GitErrorPayload::plain)
}

pub fn set_repo_identity(repo_root: &Path, name: &str, email: &str) -> Result<(), String> {
    if !name.trim().is_empty() {
        run_git(&["config", "user.name", name.trim()], repo_root, &GitRunOptions::default())?;
    }
    if !email.trim().is_empty() {
        run_git(&["config", "user.email", email.trim()], repo_root, &GitRunOptions::default())?;
    }
    Ok(())
}

pub fn ensure_no_origin(repo_root: &Path) -> Result<(), String> {
    let (remotes, _) = run_git(&["remote"], repo_root, &GitRunOptions::default())?;
    if remotes.lines().any(|name| name.trim() == "origin") {
        return Err("This repository already has an origin remote. Use Push instead.".to_string());
    }
    Ok(())
}

fn initialize_repository(
    parent: &Path,
    name: &str,
    user: &str,
    email: &str,
) -> Result<PathBuf, String> {
    crate::github::validate_repository_name(name)?;
    let target = parent.join(name);
    fs::create_dir(&target).map_err(|e| format!("Cannot create {}: {e}", target.display()))?;
    run_git(&["init", "-b", "main"], &target, &GitRunOptions::default())?;
    set_repo_identity(&target, user, email)?;
    run_git(
        &["commit", "--allow-empty", "-m", "Initial commit"],
        &target,
        &GitRunOptions::default(),
    )?;
    Ok(target)
}

pub fn create_local_repository(
    parent_dir: &str,
    name: &str,
    account_id: &str,
) -> Result<SavedRepo, String> {
    let state = load_state()?;
    let account = state
        .accounts
        .iter()
        .find(|a| a.id == account_id)
        .ok_or("Select a signed-in GitHub account.")?;
    let target = initialize_repository(Path::new(parent_dir), name, &account.name, &account.email)?;
    add_or_update_saved_repo(&target.to_string_lossy(), Some(account_id.to_string()))
}

/// Clone a repository with optional GitHub account authentication, add it to the store,
/// and optionally bind the account & local git identity.
pub fn clone_repository(
    url: &str,
    parent_dir: &str,
    folder_name: &str,
    account_id: Option<String>,
    configure_identity: bool,
) -> Result<SavedRepo, String> {
    let clean_url = url.trim();
    if clean_url.is_empty() {
        return Err("Repository URL is required.".to_string());
    }
    let parent = Path::new(parent_dir.trim());
    if !parent.exists() || !parent.is_dir() {
        return Err(format!("Destination directory does not exist: {parent_dir}"));
    }

    let derived_name = if !folder_name.trim().is_empty() {
        folder_name.trim().to_string()
    } else {
        clean_url
            .trim_end_matches('/')
            .rsplit('/')
            .next()
            .unwrap_or("repository")
            .trim_end_matches(".git")
            .to_string()
    };

    let target_dir = parent.join(&derived_name);
    if target_dir.exists() {
        return Err(format!(
            "Target folder already exists: {}",
            target_dir.to_string_lossy()
        ));
    }

    let target_str = target_dir.to_string_lossy().to_string();
    run_git(
        &["clone", clean_url, &target_str],
        parent,
        &GitRunOptions {
            account_id: account_id.clone(),
            ..Default::default()
        },
    )?;

    let repo_root = resolve_repo_root(&target_str)?;

    if configure_identity {
        if let Some(ref acct_id) = account_id {
            if let Ok(state) = load_state() {
                if let Some(acct) = state.accounts.iter().find(|a| &a.id == acct_id) {
                    let _ = set_repo_identity(Path::new(&repo_root), &acct.name, &acct.email);
                }
            }
        }
    }

    add_or_update_saved_repo(&repo_root, account_id)
}

pub fn add_or_update_saved_repo(
    dir_path: &str,
    account_id: Option<String>,
) -> Result<SavedRepo, String> {
    let repo_root = resolve_repo_root(dir_path)?;
    let repo_name = Path::new(&repo_root)
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| repo_root.clone());

    let mut state = load_state()?;

    if let Some(existing) = state.repositories.iter_mut().find(|r| r.path == repo_root) {
        existing.last_opened_at = now_iso();
        if account_id.is_some() {
            existing.account_id = account_id;
        }
        let cloned = existing.clone();
        state.active_repo_id = Some(cloned.id.clone());
        save_state(&state)?;
        return Ok(cloned);
    }

    // Auto-match account if none explicitly provided
    let resolved_account = account_id.or_else(|| state.default_account_id.clone());

    let saved = SavedRepo {
        id: Uuid::new_v4().to_string(),
        name: repo_name,
        path: repo_root,
        account_id: resolved_account,
        last_opened_at: now_iso(),
    };
    state.active_repo_id = Some(saved.id.clone());
    state.repositories.insert(0, saved.clone());
    save_state(&state)?;
    Ok(saved)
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

const MAX_MEDIA_PREVIEW_BYTES: usize = 25 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaPreview {
    pub media_type: String,
    pub mime_type: String,
    pub data_url: String,
    pub size_bytes: usize,
}

fn media_mime_for_path(file_path: &str) -> Option<(&'static str, &'static str)> {
    let ext = Path::new(file_path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())?;
    match ext.as_str() {
        "png" => Some(("image", "image/png")),
        "jpg" | "jpeg" => Some(("image", "image/jpeg")),
        "gif" => Some(("image", "image/gif")),
        "webp" => Some(("image", "image/webp")),
        "svg" => Some(("image", "image/svg+xml")),
        "bmp" => Some(("image", "image/bmp")),
        "ico" => Some(("image", "image/x-icon")),
        "avif" => Some(("image", "image/avif")),
        "mp4" | "m4v" => Some(("video", "video/mp4")),
        "webm" => Some(("video", "video/webm")),
        "mov" => Some(("video", "video/quicktime")),
        "ogv" => Some(("video", "video/ogg")),
        "mp3" => Some(("audio", "audio/mpeg")),
        "wav" => Some(("audio", "audio/wav")),
        "ogg" | "opus" => Some(("audio", "audio/ogg")),
        "flac" => Some(("audio", "audio/flac")),
        "aac" => Some(("audio", "audio/aac")),
        "m4a" => Some(("audio", "audio/mp4")),
        _ => None,
    }
}

fn encode_base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((bytes.len() + 2) / 3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3f) as usize] as char);
        out.push(if chunk.len() > 1 { TABLE[((n >> 6) & 0x3f) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[(n & 0x3f) as usize] as char } else { '=' });
    }
    out
}

pub fn read_media_preview(
    repo_path: &Path,
    file_path: &str,
    rev: Option<&str>,
) -> Result<MediaPreview, String> {
    let (media_type, mime_type) = media_mime_for_path(file_path)
        .ok_or_else(|| format!("Unsupported media file type: {file_path}"))?;

    let bytes = if let Some(r) = rev {
        let spec = format!("{r}:{file_path}");
        let output = Command::new("git")
            .current_dir(repo_path)
            .args(["show", &spec])
            .output()
            .map_err(|e| format!("Failed to read media from git: {e}"))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(format!("Could not load media at {r}: {}", stderr.trim()));
        }
        output.stdout
    } else {
        let rel = Path::new(file_path);
        if rel.is_absolute()
            || rel
                .components()
                .any(|c| matches!(c, std::path::Component::ParentDir))
        {
            return Err("Invalid file path".to_string());
        }
        let full_path = repo_path.join(rel);
        let meta = std::fs::metadata(&full_path)
            .map_err(|e| format!("Could not access file: {e}"))?;
        if meta.len() as usize > MAX_MEDIA_PREVIEW_BYTES {
            return Err(format!(
                "Media file is too large to preview ({:.1} MB, max 25 MB).",
                meta.len() as f64 / (1024.0 * 1024.0)
            ));
        }
        std::fs::read(&full_path).map_err(|e| format!("Could not read file: {e}"))?
    };

    if bytes.len() > MAX_MEDIA_PREVIEW_BYTES {
        return Err(format!(
            "Media file is too large to preview ({:.1} MB, max 25 MB).",
            bytes.len() as f64 / (1024.0 * 1024.0)
        ));
    }

    let b64 = encode_base64(&bytes);
    Ok(MediaPreview {
        media_type: media_type.to_string(),
        mime_type: mime_type.to_string(),
        data_url: format!("data:{mime_type};base64,{b64}"),
        size_bytes: bytes.len(),
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileSearchEntry {
    pub path: String,
    pub language: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileSearchResponse {
    pub files: Vec<FileSearchEntry>,
    pub total_count: usize,
    pub duration_ms: u64,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeSearchLine {
    pub line_number: usize,
    pub text: String,
    pub is_match: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeSearchMatchBlock {
    pub lines: Vec<CodeSearchLine>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeSearchFileResult {
    pub path: String,
    pub language: String,
    pub match_count: usize,
    pub blocks: Vec<CodeSearchMatchBlock>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeSearchResponse {
    pub files: Vec<CodeSearchFileResult>,
    pub total_files: usize,
    pub total_matches: usize,
    pub duration_ms: u64,
    pub truncated: bool,
}

fn detect_language_from_path(path: &str) -> &'static str {
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase());
    match ext.as_deref() {
        Some("rs") => "Rust",
        Some("ts" | "tsx" | "mts" | "cts") => "TypeScript",
        Some("js" | "jsx" | "mjs" | "cjs") => "JavaScript",
        Some("md" | "markdown" | "mdx") => "Markdown",
        Some("html" | "htm") => "HTML",
        Some("css" | "scss" | "sass" | "less") => "CSS",
        Some("json" | "jsonc") => "JSON",
        Some("py" | "pyi") => "Python",
        Some("go") => "Go",
        Some("yml" | "yaml") => "YAML",
        Some("toml") => "TOML",
        Some("sh" | "bash" | "zsh") => "Shell",
        Some("sql") => "SQL",
        Some("swift") => "Swift",
        Some("kt" | "kts") => "Kotlin",
        Some("java") => "Java",
        Some("c" | "h") => "C",
        Some("cpp" | "cc" | "cxx" | "hpp") => "C++",
        Some("rb") => "Ruby",
        Some("php") => "PHP",
        Some("xml" | "svg") => "XML",
        _ => "Other",
    }
}

pub fn search_repo_files(
    repo_path: &str,
    query: &str,
    max_results: Option<usize>,
) -> Result<FileSearchResponse, String> {
    let start = std::time::Instant::now();
    let repo_root = Path::new(repo_path);
    let output = run_git_bounded(repo_root, &["ls-files"], 4 * 1024 * 1024)?;
    let needle = query.trim().to_ascii_lowercase();
    let limit = max_results.unwrap_or(300).clamp(1, 2000);

    let mut matched = Vec::new();
    let mut total_count = 0usize;

    for line in output.stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if needle.is_empty() || trimmed.to_ascii_lowercase().contains(&needle) {
            total_count += 1;
            if matched.len() < limit {
                matched.push(FileSearchEntry {
                    path: trimmed.to_string(),
                    language: detect_language_from_path(trimmed).to_string(),
                });
            }
        }
    }

    Ok(FileSearchResponse {
        truncated: total_count > matched.len(),
        files: matched,
        total_count,
        duration_ms: start.elapsed().as_millis() as u64,
    })
}

fn parse_grep_line(line: &str) -> Option<(&str, usize, &str, bool)> {
    // Match line: path:line_num:text
    // Context line: path-line_num-text
    // We find the first ':' or '-' followed by digits and the same separator.
    let bytes = line.as_bytes();
    for (idx, &b) in bytes.iter().enumerate() {
        if b == b':' || b == b'-' {
            let rest = &line[idx + 1..];
            if let Some(next_sep) = rest.find(b as char) {
                if next_sep > 0 {
                    if let Ok(line_num) = rest[..next_sep].parse::<usize>() {
                        let path = &line[..idx];
                        let text = &rest[next_sep + 1..];
                        return Some((path, line_num, text, b == b':'));
                    }
                }
            }
        }
    }
    None
}

pub fn search_repo_code(
    repo_path: &str,
    query: &str,
    case_sensitive: bool,
    use_regex: bool,
    max_files: Option<usize>,
) -> Result<CodeSearchResponse, String> {
    let start = std::time::Instant::now();
    let trimmed_query = query.trim();
    if trimmed_query.is_empty() {
        return Ok(CodeSearchResponse {
            files: Vec::new(),
            total_files: 0,
            total_matches: 0,
            duration_ms: 0,
            truncated: false,
        });
    }

    let repo_root = Path::new(repo_path);
    let mut args = vec!["grep", "-n", "-I", "--no-color", "-C", "2"];
    if !case_sensitive {
        args.push("-i");
    }
    if use_regex {
        args.push("-E");
    } else {
        args.push("-F");
    }
    args.push("-e");
    args.push(trimmed_query);

    let mut cmd = std::process::Command::new("git");
    cmd.args(&args).current_dir(repo_root);
    let output = cmd
        .output()
        .map_err(|e| format!("Failed to run git grep: {e}"))?;

    // git grep returns exit code 1 when there are no matches
    if !output.status.success() {
        if output.status.code() == Some(1) && output.stderr.is_empty() {
            return Ok(CodeSearchResponse {
                files: Vec::new(),
                total_files: 0,
                total_matches: 0,
                duration_ms: start.elapsed().as_millis() as u64,
                truncated: false,
            });
        }
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "git grep failed".to_string()
        } else {
            stderr
        });
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let file_limit = max_files.unwrap_or(100).clamp(1, 500);

    let mut files: Vec<CodeSearchFileResult> = Vec::new();
    let mut current_block: Vec<CodeSearchLine> = Vec::new();
    let mut current_path: Option<String> = None;
    let mut total_matches = 0usize;
    let mut seen_paths = std::collections::HashSet::new();
    let mut truncated = false;

    let flush_block = |files: &mut Vec<CodeSearchFileResult>,
                       current_path: &Option<String>,
                       current_block: &mut Vec<CodeSearchLine>| {
        if current_block.is_empty() {
            return;
        }
        if let Some(path) = current_path {
            let block_matches = current_block.iter().filter(|l| l.is_match).count();
            if let Some(existing) = files.iter_mut().find(|f| &f.path == path) {
                existing.match_count += block_matches;
                existing.blocks.push(CodeSearchMatchBlock {
                    lines: std::mem::take(current_block),
                });
            } else {
                files.push(CodeSearchFileResult {
                    path: path.clone(),
                    language: detect_language_from_path(path).to_string(),
                    match_count: block_matches,
                    blocks: vec![CodeSearchMatchBlock {
                        lines: std::mem::take(current_block),
                    }],
                });
            }
        } else {
            current_block.clear();
        }
    };

    for raw_line in stdout.lines() {
        if raw_line == "--" {
            flush_block(&mut files, &current_path, &mut current_block);
            continue;
        }
        if let Some((path, line_num, text, is_match)) = parse_grep_line(raw_line) {
            if is_match {
                total_matches += 1;
            }
            if !seen_paths.contains(path) {
                if seen_paths.len() >= file_limit {
                    truncated = true;
                    continue;
                }
                seen_paths.insert(path.to_string());
            }
            if current_path.as_deref() != Some(path) {
                flush_block(&mut files, &current_path, &mut current_block);
                current_path = Some(path.to_string());
            }
            current_block.push(CodeSearchLine {
                line_number: line_num,
                text: text.to_string(),
                is_match,
            });
        }
    }
    flush_block(&mut files, &current_path, &mut current_block);

    Ok(CodeSearchResponse {
        total_files: seen_paths.len(),
        files,
        total_matches,
        duration_ms: start.elapsed().as_millis() as u64,
        truncated,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn new_repository_has_initial_commit_and_preserves_existing_folders() {
        let parent = std::env::temp_dir().join(format!("git_studio_create_{}", Uuid::new_v4()));
        fs::create_dir(&parent).unwrap();
        let repo = initialize_repository(&parent, "new-repo", "Test", "test@example.com").unwrap();
        let status = get_status(&repo).unwrap();
        assert_eq!(status.branch, "main");
        assert_ne!(status.oid, "(initial)");
        assert!(status.staged.is_empty() && status.unstaged.is_empty());
        fs::write(repo.join("keep.txt"), "keep").unwrap();
        assert!(initialize_repository(&parent, "new-repo", "Other", "other@example.com").is_err());
        assert_eq!(fs::read_to_string(repo.join("keep.txt")).unwrap(), "keep");
        for invalid in ["", "..", "../escape", "/absolute", "two words"] {
            assert!(initialize_repository(&parent, invalid, "Test", "test@example.com").is_err());
        }
        fs::remove_dir_all(parent).unwrap();
    }

    #[test]
    fn publishing_requires_no_origin_and_push_sets_upstream() {
        let repo = init_temp_repo("main");
        let remote = repo.join("remote.git");
        run_git(
            &["init", "--bare", remote.to_str().unwrap()],
            &repo,
            &GitRunOptions::default(),
        )
        .unwrap();
        run_git(
            &["remote", "add", "upstream", remote.to_str().unwrap()],
            &repo,
            &GitRunOptions::default(),
        )
        .unwrap();
        ensure_no_origin(&repo).unwrap();
        run_git(
            &["remote", "add", "origin", remote.to_str().unwrap()],
            &repo,
            &GitRunOptions::default(),
        )
        .unwrap();
        assert!(ensure_no_origin(&repo).is_err());
        push_or_publish(&repo, true, false, false, None).unwrap();
        assert_eq!(get_status(&repo).unwrap().upstream, "origin/main");
        fs::remove_dir_all(repo).unwrap();
    }

    #[test]
    fn force_push_uses_explicit_lease_for_the_configured_remote_and_branch() {
        let repo = init_temp_repo("main");
        let fixture = std::env::temp_dir().join(format!("git_studio_lease_{}", Uuid::new_v4()));
        fs::create_dir_all(&fixture).unwrap();
        let upstream = fixture.join("upstream.git");
        let origin = fixture.join("origin.git");
        let other_clone = fixture.join("other-clone");
        run_git(
            &["init", "--bare", upstream.to_str().unwrap()],
            &fixture,
            &GitRunOptions::default(),
        )
        .unwrap();
        run_git(
            &["init", "--bare", origin.to_str().unwrap()],
            &fixture,
            &GitRunOptions::default(),
        )
        .unwrap();
        run_git(
            &["remote", "add", "upstream", upstream.to_str().unwrap()],
            &repo,
            &GitRunOptions::default(),
        )
        .unwrap();
        run_git(
            &["remote", "add", "origin", origin.to_str().unwrap()],
            &repo,
            &GitRunOptions::default(),
        )
        .unwrap();
        run_git(
            &["push", "-u", "upstream", "main"],
            &repo,
            &GitRunOptions::default(),
        )
        .unwrap();
        run_git(
            &[
                "--git-dir",
                upstream.to_str().unwrap(),
                "symbolic-ref",
                "HEAD",
                "refs/heads/main",
            ],
            &fixture,
            &GitRunOptions::default(),
        )
        .unwrap();
        let original_remote_head = run_git(
            &["--git-dir", upstream.to_str().unwrap(), "rev-parse", "refs/heads/main"],
            &fixture,
            &GitRunOptions::default(),
        )
        .unwrap()
        .0
        .trim()
        .to_string();

        run_git(
            &["clone", upstream.to_str().unwrap(), other_clone.to_str().unwrap()],
            &fixture,
            &GitRunOptions::default(),
        )
        .unwrap();
        run_git(
            &["config", "user.name", "Other"],
            &other_clone,
            &GitRunOptions::default(),
        )
        .unwrap();
        run_git(
            &["config", "user.email", "other@example.com"],
            &other_clone,
            &GitRunOptions::default(),
        )
        .unwrap();
        let other_readme = other_clone.join("README.md");
        fs::write(&other_readme, "advanced remotely\n").unwrap();
        run_git(&["add", "README.md"], &other_clone, &GitRunOptions::default()).unwrap();
        run_git(&["commit", "-m", "remote update"], &other_clone, &GitRunOptions::default())
            .unwrap();
        run_git(&["push", "origin", "main"], &other_clone, &GitRunOptions::default())
            .unwrap();
        let advanced_remote_head = run_git(
                &["--git-dir", upstream.to_str().unwrap(), "rev-parse", "refs/heads/main"],
                &fixture,
            &GitRunOptions::default(),
        )
        .unwrap()
        .0
        .trim()
        .to_string();
        assert_ne!(advanced_remote_head, original_remote_head);

        let error = push_or_publish(&repo, false, false, true, None).unwrap_err();
        assert!(error.contains("stale info"));
        assert_eq!(
            run_git(
                &["--git-dir", upstream.to_str().unwrap(), "rev-parse", "refs/heads/main"],
                &fixture,
                &GitRunOptions::default(),
            )
            .unwrap()
            .0
            .trim(),
            advanced_remote_head
        );

        run_git(
            &["fetch", "upstream"],
            &repo,
            &GitRunOptions::default(),
        )
        .unwrap();
        push_or_publish(&repo, false, false, true, None).unwrap();
        assert_eq!(
            run_git(
                &["--git-dir", upstream.to_str().unwrap(), "rev-parse", "refs/heads/main"],
                &fixture,
                &GitRunOptions::default(),
            )
            .unwrap()
            .0
            .trim(),
            run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default())
                .unwrap()
                .0
                .trim()
        );
        assert!(run_git(
            &["--git-dir", origin.to_str().unwrap(), "show-ref", "--verify", "refs/heads/main"],
            &fixture,
            &GitRunOptions::default(),
        )
        .is_err());

        fs::remove_dir_all(repo).unwrap();
        fs::remove_dir_all(fixture).unwrap();
    }

    #[test]
    fn lease_push_can_publish_only_when_the_remote_branch_does_not_exist() {
        let repo = init_temp_repo("main");
        let remote = repo.join("remote.git");
        run_git(
            &["init", "--bare", remote.to_str().unwrap()],
            &repo,
            &GitRunOptions::default(),
        )
        .unwrap();
        run_git(
            &["remote", "add", "origin", remote.to_str().unwrap()],
            &repo,
            &GitRunOptions::default(),
        )
        .unwrap();

        push_or_publish(&repo, true, false, true, None).unwrap();

        assert_eq!(get_status(&repo).unwrap().upstream, "origin/main");
        let (remote_head, _) = run_git(
            &["--git-dir", remote.to_str().unwrap(), "rev-parse", "refs/heads/main"],
            &repo,
            &GitRunOptions::default(),
        )
        .unwrap();
        let (local_head, _) = run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default())
            .unwrap();
        assert_eq!(remote_head.trim(), local_head.trim());
        fs::remove_dir_all(repo).unwrap();
    }

    fn init_temp_repo(default_branch: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("git_studio_test_{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        run_git(&["init", "-b", default_branch], &dir, &GitRunOptions::default()).unwrap();
        run_git(&["config", "user.name", "Test"], &dir, &GitRunOptions::default()).unwrap();
        run_git(&["config", "user.email", "test@example.com"], &dir, &GitRunOptions::default()).unwrap();
        fs::write(dir.join("README.md"), "hello\n").unwrap();
        run_git(&["add", "README.md"], &dir, &GitRunOptions::default()).unwrap();
        run_git(&["commit", "-m", "initial"], &dir, &GitRunOptions::default()).unwrap();
        dir
    }

    fn add_test_commit(repo: &Path, message: &str) -> String {
        let path = repo.join("README.md");
        let mut content = fs::read_to_string(&path).unwrap();
        content.push_str(message);
        content.push('\n');
        fs::write(path, content).unwrap();
        run_git(&["add", "README.md"], repo, &GitRunOptions::default()).unwrap();
        run_git(&["commit", "-m", message], repo, &GitRunOptions::default()).unwrap();
        run_git(&["rev-parse", "HEAD"], repo, &GitRunOptions::default())
            .unwrap()
            .0
            .trim()
            .to_string()
    }

    fn install_rejecting_commit_hook(repo: &Path) {
        let hook = repo.join(".git").join("hooks").join("pre-commit");
        fs::write(
            &hook,
            "#!/bin/sh\nprintf 'created by hook\\n' > hook-created.txt\nexit 1\n",
        )
        .unwrap();
        set_executable_permissions(&hook).unwrap();
    }

    fn recovery_workspace(error: String) -> (String, PathBuf) {
        let message = serde_json::from_str::<GitErrorPayload>(&error)
            .map(|payload| payload.message)
            .unwrap_or(error);
        let marker = "recovery workspace was retained at: ";
        let path = message
            .lines()
            .find_map(|line| line.split_once(marker).map(|(_, path)| PathBuf::from(path)))
            .unwrap_or_else(|| panic!("error should identify the retained recovery workspace: {message}"));
        (message, path)
    }

    fn remove_recovery_workspace(repo: &Path, workspace: &Path) {
        run_git(
            &["worktree", "remove", "--force", workspace.to_str().unwrap()],
            repo,
            &GitRunOptions::default(),
        )
        .unwrap();
    }

    fn create_merge_conflict(repo: &Path) {
        run_git(&["checkout", "-b", "incoming"], repo, &GitRunOptions::default()).unwrap();
        fs::write(repo.join("README.md"), "incoming\n").unwrap();
        run_git(&["add", "README.md"], repo, &GitRunOptions::default()).unwrap();
        run_git(&["commit", "-m", "incoming"], repo, &GitRunOptions::default()).unwrap();
        run_git(&["checkout", "main"], repo, &GitRunOptions::default()).unwrap();
        fs::write(repo.join("README.md"), "current\n").unwrap();
        run_git(&["add", "README.md"], repo, &GitRunOptions::default()).unwrap();
        run_git(&["commit", "-m", "current"], repo, &GitRunOptions::default()).unwrap();
        assert!(run_git(&["merge", "incoming"], repo, &GitRunOptions::default()).is_err());
    }

    #[test]
    fn conflict_inspection_reports_large_files_as_unchecked_and_requires_marker_override() {
        let repo = init_temp_repo("main");
        create_merge_conflict(&repo);

        let conflicts = get_conflict_files(&repo).unwrap();
        assert_eq!(conflicts.conflicts[0].marker_count, Some(1));
        assert!(!conflicts.conflicts[0].large);
        assert!(resolve_conflict_file(&repo, "README.md", "mark-resolved", "").is_err());

        let large_content = format!("<<<<<<< HEAD\n{}", "x".repeat(512 * 1024));
        fs::write(repo.join("README.md"), &large_content).unwrap();
        let conflicts = get_conflict_files(&repo).unwrap();
        assert_eq!(conflicts.conflicts.len(), 1);
        assert_eq!(conflicts.conflicts[0].marker_count, None);
        assert!(conflicts.conflicts[0].large);
        assert!(resolve_conflict_file(&repo, "README.md", "mark-resolved", "").is_err());

        let intentional_markers = "keep this text\n<<<<<<< example marker\n";
        assert!(resolve_conflict_file(&repo, "README.md", "content", intentional_markers).is_err());
        assert_eq!(fs::read_to_string(repo.join("README.md")).unwrap(), large_content);

        resolve_conflict_file(
            &repo,
            "README.md",
            "content-allow-markers",
            intentional_markers,
        )
        .unwrap();
        assert_eq!(fs::read_to_string(repo.join("README.md")).unwrap(), intentional_markers);
        assert!(get_status(&repo).unwrap().conflicts.is_empty());
        fs::remove_dir_all(repo).unwrap();
    }

    #[test]
    fn squash_commits_keeps_original_head_and_hook_changes_after_rejection() {
        let repo = init_temp_repo("main");
        add_test_commit(&repo, "second");
        add_test_commit(&repo, "third");
        let original_head = run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default())
            .unwrap()
            .0;
        install_rejecting_commit_hook(&repo);

        let error = squash_commits(&repo, 2, "combined", false).unwrap_err();
        let (message, workspace) = recovery_workspace(error);

        assert!(message.contains("squash did not update the original branch"));
        assert_eq!(
            run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default())
                .unwrap()
                .0,
            original_head
        );
        assert!(get_status(&repo).unwrap().staged.is_empty());
        assert_eq!(
            fs::read_to_string(workspace.join("hook-created.txt")).unwrap(),
            "created by hook\n"
        );
        remove_recovery_workspace(&repo, &workspace);
        fs::remove_dir_all(repo).unwrap();
    }

    #[test]
    fn selected_squash_keeps_original_head_and_hook_changes_after_rejection() {
        let repo = init_temp_repo("main");
        let second = add_test_commit(&repo, "second");
        let third = add_test_commit(&repo, "third");
        let original_head = add_test_commit(&repo, "fourth");
        install_rejecting_commit_hook(&repo);

        let error = squash_selected_commits(&repo, &[second, third], "combined", "", false)
            .unwrap_err();
        let (message, workspace) = recovery_workspace(error);

        assert!(message.contains("squash did not update the original branch"));
        assert_eq!(
            run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default())
                .unwrap()
                .0
                .trim(),
            original_head
        );
        assert!(get_status(&repo).unwrap().staged.is_empty());
        assert_eq!(
            fs::read_to_string(workspace.join("hook-created.txt")).unwrap(),
            "created by hook\n"
        );
        remove_recovery_workspace(&repo, &workspace);
        fs::remove_dir_all(repo).unwrap();
    }

    #[test]
    fn squash_commits_succeeds_after_creating_candidate_in_recovery_workspace() {
        let repo = init_temp_repo("main");
        add_test_commit(&repo, "second");
        add_test_commit(&repo, "third");

        squash_commits(&repo, 2, "combined", false).unwrap();

        let (count, _) = run_git(&["rev-list", "--count", "HEAD"], &repo, &GitRunOptions::default())
            .unwrap();
        assert_eq!(count.trim(), "2");
        let (subject, _) = run_git(&["log", "-1", "--format=%s"], &repo, &GitRunOptions::default())
            .unwrap();
        assert_eq!(subject.trim(), "combined");
        assert!(get_status(&repo).unwrap().staged.is_empty());
        fs::remove_dir_all(repo).unwrap();
    }

    #[test]
    fn selected_squash_succeeds_and_preserves_commit_description() {
        let repo = init_temp_repo("main");
        let second = add_test_commit(&repo, "second");
        let third = add_test_commit(&repo, "third");

        squash_selected_commits(
            &repo,
            &[second, third],
            "combined",
            "combined description",
            false,
        )
        .unwrap();

        let (count, _) = run_git(&["rev-list", "--count", "HEAD"], &repo, &GitRunOptions::default())
            .unwrap();
        assert_eq!(count.trim(), "2");
        let (message, _) = run_git(&["log", "-1", "--format=%s%n%b"], &repo, &GitRunOptions::default())
            .unwrap();
        assert_eq!(message.trim(), "combined\ncombined description");
        assert!(get_status(&repo).unwrap().staged.is_empty());
        fs::remove_dir_all(repo).unwrap();
    }

    #[test]
    fn delete_current_branch_switches_to_master() {
        let repo = init_temp_repo("master");
        create_branch(&repo, "feature/test", "", true).unwrap();

        let res = delete_branch(&repo, "feature/test", false).unwrap();
        assert_eq!(res.deleted_branch, "feature/test");
        assert_eq!(res.current_branch, "master");

        let branches = get_branches(&repo).unwrap();
        assert_eq!(branches.current, "master");
        assert!(!branches.local.iter().any(|b| b.name == "feature/test"));

        let _ = fs::remove_dir_all(&repo);
    }

    #[test]
    fn delete_unmerged_branch_restores_on_failure_and_succeeds_with_force() {
        let repo = init_temp_repo("main");
        create_branch(&repo, "feature/unmerged", "", true).unwrap();
        fs::write(repo.join("work.txt"), "wip\n").unwrap();
        run_git(&["add", "work.txt"], &repo, &GitRunOptions::default()).unwrap();
        run_git(&["commit", "-m", "wip"], &repo, &GitRunOptions::default()).unwrap();

        let err = delete_branch(&repo, "feature/unmerged", false).unwrap_err();
        assert!(err.contains("not fully merged") || err.contains("git branch -D"));
        assert_eq!(get_branches(&repo).unwrap().current, "feature/unmerged");

        let res = delete_branch(&repo, "feature/unmerged", true).unwrap();
        assert_eq!(res.deleted_branch, "feature/unmerged");
        assert_eq!(res.current_branch, "main");
        assert_eq!(get_branches(&repo).unwrap().current, "main");

        let _ = fs::remove_dir_all(&repo);
    }

    #[test]
    fn run_git_bounded_truncates_large_output_and_reaps_child() {
        let repo = init_temp_repo("main");
        // Write a tracked file with > 4 KiB of lines so `git diff` easily exceeds a small cap
        let mut big = String::new();
        for i in 0..400 {
            big.push_str(&format!("line-{i:04}-abcdefghijklmnopqrstuvwxyz\n"));
        }
        fs::write(repo.join("README.md"), &big).unwrap();

        let full = run_git_bounded(&repo, &["diff", "--", "README.md"], 1024 * 1024).unwrap();
        assert!(!full.truncated);
        assert!(full.stdout.len() > 10_000);

        let capped = run_git_bounded(&repo, &["diff", "--", "README.md"], 512).unwrap();
        assert!(capped.truncated);
        assert!(capped.stdout.len() <= 512);
        assert!(!capped.stdout.is_empty());

        let _ = fs::remove_dir_all(&repo);
    }

    #[test]
    fn parse_git_config_regexp_and_credentials_handles_overrides_and_pushurl() {
        let raw = "\
user.name Global Name\n\
user.email global@example.com\n\
credential.helper osxkeychain\n\
user.name Repo Name\n\
remote.origin.url https://github.com/org/repo.git\n\
remote.origin.pushurl git@github.com:org/repo.git\n\
remote.my.upstream.url https://github.com/upstream/repo.git\n\
init.defaultbranch main\n";

        let entries = parse_git_config_regexp(raw);
        assert_eq!(entries.len(), 8);
        assert_eq!(entries[7], ("init.defaultbranch".to_string(), "main".to_string()));

        let (name, email, helper, remotes) = parse_credentials_config(&entries);
        assert_eq!(name, "Repo Name");
        assert_eq!(email, "global@example.com");
        assert_eq!(helper, "osxkeychain");
        assert_eq!(remotes.len(), 2);
        assert_eq!(remotes[0].name, "origin");
        assert_eq!(remotes[0].url, "git@github.com:org/repo.git");
        assert_eq!(remotes[1].name, "my.upstream");
        assert_eq!(remotes[1].url, "https://github.com/upstream/repo.git");
    }

    #[test]
    fn multi_commit_diff_rejects_more_than_max_commits() {
        let repo = init_temp_repo("main");
        let shas: Vec<String> = (0..=MAX_MULTI_COMMIT_SHAS)
            .map(|i| format!("{i:040x}"))
            .collect();
        let err = get_multi_commit_diff(&repo, &shas).unwrap_err();
        assert!(err.contains("Too many commits selected"));
        let _ = fs::remove_dir_all(&repo);
    }

    #[test]
    fn parse_worktree_porcelain_handles_main_detached_and_locked() {
        let porcelain = "\
worktree /tmp/repo-main
HEAD 1111111111111111111111111111111111111111
branch refs/heads/main

worktree /tmp/repo-wt
HEAD 2222222222222222222222222222222222222222
detached
locked reason with spaces
prunable gitdir file points to non-existent location
";
        let worktrees = parse_worktree_porcelain(porcelain, Path::new("/tmp/repo-wt"));
        assert_eq!(worktrees.len(), 2);

        assert_eq!(worktrees[0].path, "/tmp/repo-main");
        assert_eq!(worktrees[0].branch.as_deref(), Some("main"));
        assert!(worktrees[0].is_main);
        assert!(!worktrees[0].is_current);
        assert!(!worktrees[0].is_detached);

        assert_eq!(worktrees[1].path, "/tmp/repo-wt");
        assert_eq!(worktrees[1].branch, None);
        assert!(!worktrees[1].is_main);
        assert!(worktrees[1].is_current);
        assert!(worktrees[1].is_detached);
        assert!(worktrees[1].is_locked);
        assert_eq!(worktrees[1].lock_reason.as_deref(), Some("reason with spaces"));
        assert!(worktrees[1].is_prunable);
        assert_eq!(
            worktrees[1].prunable_reason.as_deref(),
            Some("gitdir file points to non-existent location")
        );
    }

    fn commit_file(repo: &Path, rel: &str, content: &str, msg: &str) -> String {
        let full = repo.join(rel);
        if let Some(parent) = full.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(&full, content).unwrap();
        run_git(&["add", rel], repo, &GitRunOptions::default()).unwrap();
        run_git(&["commit", "-m", msg], repo, &GitRunOptions::default()).unwrap();
        run_git(&["rev-parse", "HEAD"], repo, &GitRunOptions::default())
            .unwrap()
            .0
            .trim()
            .to_string()
    }

    #[test]
    fn helpers_payloads_paths_and_askpass_guard() {
        let plain = GitErrorPayload::plain("oops");
        assert!(plain.contains("\"hasConflicts\":false"));
        let conflict = GitErrorPayload::conflict("boom", "rebase");
        assert!(conflict.contains("\"hasConflicts\":true"));
        assert!(conflict.contains("\"operation\":\"rebase\""));

        assert_eq!(bytes_to_string_lossy(b"hello".to_vec()), "hello");
        assert!(bytes_to_string_lossy(vec![0xff, 0xfe]).contains('\u{FFFD}'));

        let guard = AskPassGuard::new("user".to_string(), "tok".to_string()).unwrap();
        let script_path = guard.script_path.clone();
        assert!(script_path.exists());
        drop(guard);
        assert!(!script_path.exists());

        assert!(resolve_account_auth(None).unwrap().is_none());
        assert!(resolve_account_auth(Some("   ")).unwrap().is_none());

        let parsed = parse_git_config_regexp("user.name Alice\r\n\nflag.only\n");
        assert_eq!(
            parsed,
            vec![
                ("user.name".to_string(), "Alice".to_string()),
                ("flag.only".to_string(), String::new()),
            ]
        );

        let repo = init_temp_repo("main");
        assert!(resolve_safe_path(&repo, "/etc/passwd").is_err());
        assert!(resolve_safe_path(&repo, "../escape").is_err());
        assert_eq!(resolve_safe_path(&repo, "a/b.txt").unwrap(), repo.join("a/b.txt"));

        assert!(resolve_repo_root("/nonexistent/path/for/git_studio_test").is_err());
        let non_git = std::env::temp_dir().join(format!("git_studio_nongit_{}", Uuid::new_v4()));
        fs::create_dir_all(&non_git).unwrap();
        assert!(resolve_repo_root(non_git.to_str().unwrap()).is_err());
        let _ = fs::remove_dir_all(&non_git);

        let sub = repo.join("sub");
        fs::create_dir_all(&sub).unwrap();
        let resolved_root = resolve_repo_root(sub.to_str().unwrap()).unwrap();
        assert_eq!(
            fs::canonicalize(&resolved_root).unwrap(),
            fs::canonicalize(&repo).unwrap()
        );

        // run_git with skip_husky and git_editor_true and error
        let (out, _) = run_git(
            &["rev-parse", "--is-inside-work-tree"],
            &repo,
            &GitRunOptions {
                skip_husky: true,
                git_editor_true: true,
                no_optional_locks: true,
                account_id: None,
            },
        )
        .unwrap();
        assert_eq!(out.trim(), "true");
        assert!(run_git(&["not-a-real-subcommand"], &repo, &GitRunOptions::default()).is_err());
        assert!(run_git_bounded(&repo, &["not-a-real-subcommand"], 1024).is_err());

        // credentials status
        let creds = get_credentials_status(&repo, None).unwrap();
        assert_eq!(creds.user_name, "Test");
        assert_eq!(creds.user_email, "test@example.com");
        assert!(creds.bound_account.is_none());

        let _ = fs::remove_dir_all(&repo);
    }

    #[test]
    fn status_diff_stage_and_discard_cover_all_file_states() {
        let repo = init_temp_repo("main");
        commit_file(&repo, "a.txt", "line1\nline2\n", "add a");
        commit_file(&repo, "b.txt", "hello world\n", "add b");

        // Rename b.txt -> b_renamed.txt (staged) and also modify it (unstaged)
        run_git(&["mv", "b.txt", "b_renamed.txt"], &repo, &GitRunOptions::default()).unwrap();
        fs::write(repo.join("b_renamed.txt"), "hello world\nmodified\n").unwrap();

        // Modify a.txt (unstaged)
        fs::write(repo.join("a.txt"), "line1\nchanged\n").unwrap();

        // Untracked normal and large files
        fs::write(repo.join("new.txt"), "one\r\ntwo").unwrap();
        let large_bytes = vec![b'x'; 260 * 1024];
        fs::write(repo.join("large.txt"), &large_bytes).unwrap();

        let status = get_status(&repo).unwrap();
        assert!(status.staged.iter().any(|f| f.path == "b_renamed.txt" && f.orig_path.as_deref() == Some("b.txt")));
        assert!(status.unstaged.iter().any(|f| f.path == "b_renamed.txt"));
        assert!(status.unstaged.iter().any(|f| f.path == "a.txt"));
        assert!(status.unstaged.iter().any(|f| f.path == "new.txt" && f.untracked));

        // get_diff
        assert!(get_diff(&repo, "", false, false).is_err());
        assert!(get_diff(&repo, "../bad", false, false).is_err());
        assert!(get_diff(&repo, "missing.txt", false, true).is_err());

        let untracked_diff = get_diff(&repo, "new.txt", false, true).unwrap();
        assert!(untracked_diff.contains("+one\n+two"));

        let large_diff = get_diff(&repo, "large.txt", false, true).unwrap();
        assert!(large_diff.contains("File too large to preview"));

        let unstaged_diff = get_diff(&repo, "a.txt", false, false).unwrap();
        assert!(unstaged_diff.contains("+changed"));

        let staged_diff = get_diff(&repo, "b_renamed.txt", true, false).unwrap();
        assert!(staged_diff.contains("b_renamed.txt"));

        // stage_files specific, unstage specific, stage all, unstage all
        stage_files(&repo, &["a.txt".to_string()], true, false).unwrap();
        assert!(get_status(&repo).unwrap().staged.iter().any(|f| f.path == "a.txt"));

        stage_files(&repo, &["a.txt".to_string()], false, false).unwrap();
        assert!(!get_status(&repo).unwrap().staged.iter().any(|f| f.path == "a.txt"));

        stage_files(&repo, &[], true, true).unwrap();
        assert!(get_status(&repo).unwrap().unstaged.is_empty());

        stage_files(&repo, &[], false, true).unwrap();
        assert!(get_status(&repo).unwrap().staged.is_empty());

        // discard_changes
        discard_changes(&repo, "new.txt", true).unwrap();
        assert!(!repo.join("new.txt").exists());
        assert!(discard_changes(&repo, "new.txt", true).is_err());

        discard_changes(&repo, "a.txt", false).unwrap();
        assert_eq!(fs::read_to_string(repo.join("a.txt")).unwrap(), "line1\nline2\n");

        let _ = fs::remove_dir_all(&repo);
    }

    #[test]
    fn branch_operations_and_default_branch_resolution() {
        let repo = init_temp_repo("custom-main");
        let remote = repo.join("remote.git");
        run_git(&["init", "--bare", remote.to_str().unwrap()], &repo, &GitRunOptions::default()).unwrap();
        run_git(&["remote", "add", "origin", remote.to_str().unwrap()], &repo, &GitRunOptions::default()).unwrap();
        run_git(&["push", "-u", "origin", "custom-main"], &repo, &GitRunOptions::default()).unwrap();
        run_git(
            &["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/custom-main"],
            &repo,
            &GitRunOptions::default(),
        )
        .unwrap();

        // get_branches with remote & origin/HEAD
        let branches = get_branches(&repo).unwrap();
        assert_eq!(branches.current, "custom-main");
        assert_eq!(branches.default_branch, "custom-main");
        assert!(branches.remote.iter().any(|b| b.name == "origin/custom-main"));

        // resolve_default_branch without known_local (hits symbolic-ref path)
        assert_eq!(
            resolve_default_branch(&repo, "other", None, None).unwrap(),
            "custom-main"
        );
        // resolve_default_branch error when excluding the only branch
        assert!(resolve_default_branch(&repo, "custom-main", None, None).is_err());
        assert!(resolve_default_branch(&repo, "custom-main", Some(&branches.local), None).is_err());

        // create_branch invalid & valid (checkout=false, checkout=true, start_point)
        assert!(create_branch(&repo, "", "", true).is_err());
        assert!(create_branch(&repo, "bad..name", "", true).is_err());
        assert!(create_branch(&repo, "bad name", "", true).is_err());
        assert_eq!(create_branch(&repo, "feat-1", "HEAD", false).unwrap(), "feat-1");
        assert_eq!(create_branch(&repo, "feat-2", "", true).unwrap(), "feat-2");

        // Fallback to first other branch when neither origin/HEAD nor init.defaultBranch nor standard names exist
        run_git(&["symbolic-ref", "-d", "refs/remotes/origin/HEAD"], &repo, &GitRunOptions::default()).unwrap();
        let all_branches = get_branches(&repo).unwrap();
        assert!(!resolve_default_branch(&repo, "custom-main", Some(&all_branches.local), None).unwrap().is_empty());
        assert!(!resolve_default_branch(&repo, "custom-main", None, None).unwrap().is_empty());

        // switch_branch
        assert!(switch_branch(&repo, "   ").is_err());
        assert_eq!(switch_branch(&repo, "feat-1").unwrap(), "feat-1");

        // Push feat-1 to origin, delete local feat-1, then switch to origin/feat-1
        run_git(&["push", "origin", "feat-1"], &repo, &GitRunOptions::default()).unwrap();
        assert_eq!(switch_branch(&repo, "custom-main").unwrap(), "custom-main");
        delete_branch(&repo, "feat-1", false).unwrap();
        assert_eq!(switch_branch(&repo, "origin/feat-1").unwrap(), "feat-1");
        // Switching to origin/feat-1 again when local feat-1 already exists
        assert_eq!(switch_branch(&repo, "custom-main").unwrap(), "custom-main");
        assert_eq!(switch_branch(&repo, "origin/feat-1").unwrap(), "feat-1");

        // delete_branch validation
        assert!(delete_branch(&repo, "", false).is_err());
        assert!(delete_branch(&repo, "no-such-branch", false).is_err());

        // rename_branch validation & success
        assert!(rename_branch(&repo, "", "new").is_err());
        assert!(rename_branch(&repo, "feat-1", "").is_err());
        assert!(rename_branch(&repo, "feat-1", "feat-1").is_err());
        assert!(rename_branch(&repo, "missing", "new").is_err());
        assert!(rename_branch(&repo, "feat-1", "feat-2").is_err());
        assert_eq!(rename_branch(&repo, "feat-1", "feat-renamed").unwrap(), "feat-renamed");

        let _ = fs::remove_dir_all(&repo);
    }

    #[test]
    fn commits_diffs_and_commit_changes() {
        // Empty repo has no commits yet
        let empty = std::env::temp_dir().join(format!("git_studio_empty_{}", Uuid::new_v4()));
        fs::create_dir_all(&empty).unwrap();
        run_git(&["init", "-b", "main"], &empty, &GitRunOptions::default()).unwrap();
        assert!(get_commits(&empty, "", 10).unwrap().is_empty());
        assert!(undo_commit(&empty).is_err());
        let _ = fs::remove_dir_all(&empty);

        let repo = init_temp_repo("main");
        let c1 = run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default())
            .unwrap()
            .0
            .trim()
            .to_string();
        let c2 = commit_file(&repo, "f1.txt", "one\n", "second commit");
        let c3 = commit_file(&repo, "f2.txt", "two\n", "third commit");

        // get_commits (HEAD, specific branch, remote branch -> unpushed empty, invalid branch)
        let commits = get_commits(&repo, "", 10).unwrap();
        assert_eq!(commits.len(), 3);
        assert!(commits.iter().all(|c| c.unpushed));

        let branch_commits = get_commits(&repo, "main", 10).unwrap();
        assert_eq!(branch_commits.len(), 3);
        assert!(get_commits(&repo, "nonexistent-branch", 10).is_err());

        // Push to remote so upstream exists, then add 1 unpushed commit
        let remote = repo.join("remote.git");
        run_git(&["init", "--bare", remote.to_str().unwrap()], &repo, &GitRunOptions::default()).unwrap();
        run_git(&["remote", "add", "origin", remote.to_str().unwrap()], &repo, &GitRunOptions::default()).unwrap();
        run_git(&["push", "-u", "origin", "main"], &repo, &GitRunOptions::default()).unwrap();
        let c4 = commit_file(&repo, "f3.txt", "three\n", "fourth commit");
        let commits_after_push = get_commits(&repo, "main", 10).unwrap();
        assert!(commits_after_push[0].unpushed);
        assert!(!commits_after_push[1].unpushed);
        // Remote branch ref
        let remote_commits = get_commits(&repo, "origin/main", 10).unwrap();
        assert!(remote_commits.iter().all(|c| !c.unpushed));

        // get_commit_diff
        assert!(get_commit_diff(&repo, "bad").is_err());
        assert!(get_commit_diff(&repo, &c2).unwrap().contains("f1.txt"));

        // get_branch_diff
        create_branch(&repo, "feature", "", true).unwrap();
        commit_file(&repo, "feat.txt", "feat\n", "feat commit");
        assert!(get_branch_diff(&repo, "", "feature").is_err());
        assert!(get_branch_diff(&repo, "-bad", "feature").is_err());
        assert!(get_branch_diff(&repo, "main", "has space").is_err());
        assert_eq!(get_branch_diff(&repo, "main", "main").unwrap(), "");
        assert!(get_branch_diff(&repo, "main", "feature").unwrap().contains("feat.txt"));
        switch_branch(&repo, "main").unwrap();

        // get_multi_commit_diff: empty, single, invalid, contiguous with parent, contiguous from root, non-contiguous
        assert_eq!(get_multi_commit_diff(&repo, &[]).unwrap(), "");
        assert!(get_multi_commit_diff(&repo, &[c2.clone()]).unwrap().contains("f1.txt"));
        assert!(get_multi_commit_diff(&repo, &[c2.clone(), "zzz".to_string()]).is_err());
        assert!(get_multi_commit_diff(&repo, &[c2.clone(), c3.clone()]).unwrap().contains("f2.txt"));
        assert!(get_multi_commit_diff(&repo, &[c1.clone(), c2.clone()]).unwrap().contains("README.md"));
        assert!(get_multi_commit_diff(&repo, &[c1.clone(), c4.clone()]).unwrap().contains("f3.txt"));

        // commit_changes
        assert!(commit_changes(&repo, "   ", "", false, false, false, false, false, &[]).is_err());
        fs::write(repo.join("unstaged.txt"), "data\n").unwrap();
        commit_changes(
            &repo,
            "feat: commit all",
            "Body text",
            true,
            true,
            true,
            true,
            false,
            &["Alice <alice@example.com>".to_string(), " ".to_string()],
        )
        .unwrap();
        let head_sha = run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default())
            .unwrap()
            .0
            .trim()
            .to_string();
        let msg = get_commit_message(&repo, &head_sha).unwrap();
        assert_eq!(msg.subject, "feat: commit all");
        assert!(msg.body.contains("Body text"));
        assert!(msg.body.contains("Co-authored-by: Alice <alice@example.com>"));
        assert!(msg.body.contains("Signed-off-by:"));

        // allow_empty without description, with co-author
        commit_changes(
            &repo,
            "empty commit",
            "",
            false,
            false,
            false,
            false,
            true,
            &["Bob <bob@example.com>".to_string()],
        )
        .unwrap();

        let _ = fs::remove_dir_all(&repo);
    }

    #[test]
    fn push_fetch_pull_worktrees_and_stashes() {
        let repo = init_temp_repo("main");
        let remote = repo.join("remote.git");
        run_git(&["init", "--bare", remote.to_str().unwrap()], &repo, &GitRunOptions::default()).unwrap();
        run_git(&["remote", "add", "origin", remote.to_str().unwrap()], &repo, &GitRunOptions::default()).unwrap();

        // Publish + normal push + skip_husky
        let pub_res = push_or_publish(&repo, false, true, false, None).unwrap();
        assert!(pub_res.published);
        commit_file(&repo, "p.txt", "push\n", "push commit");
        let push_res = push_or_publish(&repo, false, false, false, None).unwrap();
        assert!(!push_res.published);

        // fetch & pull
        fetch_or_pull(&repo, "fetch", None).unwrap();
        fetch_or_pull(&repo, "pull", None).unwrap();

        // Detached HEAD cannot push
        let head = run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default())
            .unwrap()
            .0
            .trim()
            .to_string();
        checkout_commit(&repo, &head).unwrap();
        assert!(push_or_publish(&repo, false, false, false, None).is_err());
        switch_branch(&repo, "main").unwrap();

        // list_worktrees & parse_worktree_porcelain edge cases
        let wt_dir = std::env::temp_dir().join(format!("git_studio_wt_{}", Uuid::new_v4()));
        run_git(
            &["worktree", "add", "--detach", wt_dir.to_str().unwrap(), "HEAD"],
            &repo,
            &GitRunOptions::default(),
        )
        .unwrap();
        let wts = list_worktrees(&repo).unwrap();
        assert_eq!(wts.len(), 2);
        // get_git_dir in worktree returns absolute path
        assert!(get_git_dir(&wt_dir).unwrap().is_absolute());
        run_git(
            &["worktree", "remove", "--force", wt_dir.to_str().unwrap()],
            &repo,
            &GitRunOptions::default(),
        )
        .unwrap();

        let extra_porcelain = "\
HEAD 1111111111111111111111111111111111111111

worktree /tmp/bare-repo
bare
locked
prunable

";
        let parsed_wts = parse_worktree_porcelain(extra_porcelain, Path::new("/tmp/other"));
        assert_eq!(parsed_wts.len(), 1);
        assert!(parsed_wts[0].is_bare);
        assert!(parsed_wts[0].is_locked);
        assert!(parsed_wts[0].lock_reason.is_none());
        assert!(parsed_wts[0].is_prunable);
        assert!(parsed_wts[0].prunable_reason.is_none());

        // Stashes
        assert!(validate_stash_ref("stash@{0}").is_ok());
        assert!(validate_stash_ref("stash@{abc}").is_err());
        assert!(validate_stash_ref("HEAD").is_err());

        fs::write(repo.join("README.md"), "modified for stash\n").unwrap();
        fs::write(repo.join("untracked.txt"), "u\n").unwrap();
        stash_action(&repo, "push", "", "my stash", true, false).unwrap();

        let stashes = list_stashes(&repo).unwrap();
        assert_eq!(stashes.len(), 1);
        assert!(stashes[0].message.contains("my stash"));
        assert!(get_stash_diff(&repo, "stash@{0}").unwrap().contains("modified for stash"));
        assert!(get_stash_diff(&repo, "bad").is_err());

        // rename stash
        assert!(stash_action(&repo, "rename", "stash@{0}", "   ", false, false).is_err());
        stash_action(&repo, "rename", "stash@{0}", "renamed stash", false, false).unwrap();
        assert!(list_stashes(&repo).unwrap()[0].message.contains("renamed stash"));

        // apply, pop, drop, unsupported
        assert!(stash_action(&repo, "unknown", "stash@{0}", "", false, false).is_err());
        stash_action(&repo, "apply", "stash@{0}", "", false, false).unwrap();
        stash_action(&repo, "drop", "stash@{0}", "", false, false).unwrap();
        assert!(list_stashes(&repo).unwrap().is_empty());

        // include_all push + pop
        fs::write(repo.join("README.md"), "stash all\n").unwrap();
        stash_action(&repo, "push", "", "", false, true).unwrap();
        stash_action(&repo, "pop", "stash@{0}", "", false, false).unwrap();

        let _ = fs::remove_dir_all(&repo);
    }

    #[test]
    fn cherry_pick_rebase_revert_and_conflict_resolution() {
        let repo = init_temp_repo("main");
        commit_file(&repo, "conflict.txt", "base\n", "base");

        // Create branch with conflicting change + clean change
        create_branch(&repo, "side", "", true).unwrap();
        let side_conflict = commit_file(&repo, "conflict.txt", "side\n", "side conflict");
        let side_clean = commit_file(&repo, "clean.txt", "clean\n", "side clean");

        // Back to main with conflicting change
        switch_branch(&repo, "main").unwrap();
        commit_file(&repo, "conflict.txt", "main\n", "main conflict");

        // cherry_pick validation
        assert!(cherry_pick(&repo, &[], "", "").is_err());
        assert!(cherry_pick(&repo, &["bad".to_string()], "", "").is_err());

        // Clean cherry-pick with target_branch switch
        switch_branch(&repo, "side").unwrap();
        let cp_ok = cherry_pick(&repo, &[side_clean.clone()], "main", "").unwrap();
        assert_eq!(cp_ok.count, 1);
        assert_eq!(cp_ok.target_branch, "main");

        // Conflicting cherry-pick -> inspect -> resolve -> continue
        let cp_err = cherry_pick(&repo, &[side_conflict.clone()], "", "").unwrap_err();
        assert!(cp_err.contains("\"hasConflicts\":true"));
        let conflicts = get_conflict_files(&repo).unwrap();
        assert_eq!(conflicts.operation.as_deref(), Some("cherry-pick"));
        assert_eq!(conflicts.conflicts.len(), 1);
        assert_eq!(conflicts.conflicts[0].marker_count, Some(1));

        let content = get_conflict_file_content(&repo, "conflict.txt").unwrap();
        assert_eq!(content.marker_count, 1);

        // resolve_conflict_file error paths
        assert!(resolve_conflict_file(&repo, "conflict.txt", "invalid", "").is_err());
        assert!(resolve_conflict_file(&repo, "conflict.txt", "mark-resolved", "").is_err());
        assert!(resolve_conflict_file(&repo, "conflict.txt", "content", "<<<<<<<\na\n=======\nb\n>>>>>>>\n").is_err());

        // Test content-allow-markers, ours, theirs, content, mark-resolved
        resolve_conflict_file(&repo, "conflict.txt", "ours", "").unwrap();
        resolve_conflict_file(&repo, "conflict.txt", "content", "resolved\n").unwrap();
        cherry_pick(&repo, &[], "", "continue").unwrap();

        // Conflicting cherry-pick -> skip & abort
        let _ = cherry_pick(&repo, &[side_conflict.clone()], "", "");
        cherry_pick(&repo, &[], "", "abort").unwrap();

        let _ = cherry_pick(&repo, &[side_conflict.clone()], "", "");
        cherry_pick(&repo, &[], "", "skip").unwrap();

        // Conflict file content edge cases: binary, non-UTF8, >1MB, missing
        fs::write(repo.join("bin.dat"), b"\x00\x01\x02").unwrap();
        assert!(get_conflict_file_content(&repo, "bin.dat").is_err());
        assert!(ensure_conflict_markers_cleared(&repo, "bin.dat").is_err());

        fs::write(repo.join("nonutf8.dat"), b"\xff\xfe\xfd").unwrap();
        assert!(get_conflict_file_content(&repo, "nonutf8.dat").is_err());
        assert!(ensure_conflict_markers_cleared(&repo, "nonutf8.dat").is_err());

        fs::write(repo.join("huge.txt"), vec![b'a'; 1025 * 1024]).unwrap();
        assert!(get_conflict_file_content(&repo, "huge.txt").is_err());

        assert!(get_conflict_file_content(&repo, "does_not_exist.txt").is_err());
        assert!(ensure_conflict_markers_cleared(&repo, "does_not_exist.txt").is_ok());
        let _ = fs::remove_file(repo.join("bin.dat"));
        let _ = fs::remove_file(repo.join("nonutf8.dat"));
        let _ = fs::remove_file(repo.join("huge.txt"));

        // Rebase validation + conflict + abort + skip + continue
        assert!(rebase_branch(&repo, "   ", "").is_err());
        switch_branch(&repo, "side").unwrap();
        let rb_err = rebase_branch(&repo, "main", "").unwrap_err();
        assert!(rb_err.contains("\"hasConflicts\":true"));
        assert_eq!(get_conflict_files(&repo).unwrap().operation.as_deref(), Some("rebase"));
        rebase_branch(&repo, "", "abort").unwrap();

        let _ = rebase_branch(&repo, "main", "");
        resolve_conflict_file(&repo, "conflict.txt", "theirs", "").unwrap();
        let _ = rebase_branch(&repo, "", "continue");
        // If another conflict or clean, abort if still in progress
        let _ = rebase_branch(&repo, "", "abort");

        // Revert validation + clean revert + conflict revert (abort & continue & skip)
        switch_branch(&repo, "main").unwrap();
        assert!(revert_commits(&repo, &[], "").is_err());
        assert!(revert_commits(&repo, &["bad".to_string()], "").is_err());
        let clean_c = commit_file(&repo, "rev.txt", "v1\n", "add rev");
        revert_commits(&repo, &[clean_c], "").unwrap();

        let rev_a = commit_file(&repo, "rev2.txt", "v1\n", "rev2 v1");
        commit_file(&repo, "rev2.txt", "v2\n", "rev2 v2");
        let rev_err = revert_commits(&repo, &[rev_a.clone()], "").unwrap_err();
        assert!(rev_err.contains("\"hasConflicts\":true"));
        assert_eq!(get_conflict_files(&repo).unwrap().operation.as_deref(), Some("revert"));
        revert_commits(&repo, &[], "abort").unwrap();

        let _ = revert_commits(&repo, &[rev_a.clone()], "");
        revert_commits(&repo, &[], "skip").unwrap();

        let _ = revert_commits(&repo, &[rev_a], "");
        resolve_conflict_file(&repo, "rev2.txt", "content-allow-markers", "fixed\n").unwrap();
        revert_commits(&repo, &[], "continue").unwrap();

        let _ = fs::remove_dir_all(&repo);
    }

    #[test]
    fn tags_amend_undo_reset_and_squash_edge_cases() {
        let repo = init_temp_repo("main");
        let c1 = run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default())
            .unwrap()
            .0
            .trim()
            .to_string();

        // Tags
        assert!(create_tag(&repo, "bad", "v1", "").is_err());
        assert!(create_tag(&repo, &c1, "", "").is_err());
        assert!(create_tag(&repo, &c1, "bad..tag", "").is_err());
        assert_eq!(create_tag(&repo, &c1, "v0.1.0", "").unwrap(), "v0.1.0");
        assert_eq!(create_tag(&repo, &c1, "v0.2.0", "Release 0.2").unwrap(), "v0.2.0");

        // Amend
        assert!(amend_commit(&repo, "   ", "", false).is_err());
        amend_commit(&repo, "amended subject", "amended body", true).unwrap();
        let amended = get_commit_message(&repo, &run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default()).unwrap().0.trim()).unwrap();
        assert_eq!(amended.subject, "amended subject");
        assert_eq!(amended.body, "amended body");

        // Undo root commit (no parent)
        let undone_root = undo_commit(&repo).unwrap();
        assert_eq!(undone_root.subject, "amended subject");
        // Re-commit
        run_git(&["commit", "-m", "recommit root"], &repo, &GitRunOptions::default()).unwrap();
        let r1 = run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default()).unwrap().0.trim().to_string();
        let r2 = commit_file(&repo, "f2.txt", "2\n", "c2");
        let r3 = commit_file(&repo, "f3.txt", "3\n", "c3");

        // Undo with parent
        let undone = undo_commit(&repo).unwrap();
        assert_eq!(undone.subject, "c3");
        run_git(&["commit", "-m", "c3 again"], &repo, &GitRunOptions::default()).unwrap();

        // Reset modes
        assert!(reset_to_commit(&repo, &r2, "invalid").is_err());
        reset_to_commit(&repo, &r2, "soft").unwrap();
        reset_to_commit(&repo, &r2, "mixed").unwrap();
        reset_to_commit(&repo, &r2, "hard").unwrap();
        let _ = fs::remove_file(repo.join("f3.txt"));
        let _ = (r1, r3);

        // Squash validation
        assert!(squash_commits(&repo, 1, "msg", false).is_err());
        assert!(squash_commits(&repo, 101, "msg", false).is_err());
        assert!(squash_commits(&repo, 2, "   ", false).is_err());
        assert!(squash_selected_commits(&repo, &["abcd".to_string()], "msg", "", false).is_err());
        assert!(squash_selected_commits(&repo, &["abcd".to_string(), "ef01".to_string()], "  ", "", false).is_err());
        assert!(squash_selected_commits(&repo, &["bad".to_string(), "ef01".to_string()], "msg", "", false).is_err());

        fs::write(repo.join("dirty.txt"), "dirty\n").unwrap();
        assert!(squash_commits(&repo, 2, "msg", false).is_err());
        assert!(squash_selected_commits(&repo, &[r2.clone(), r2.clone()], "msg", "", false).is_err());
        fs::remove_file(repo.join("dirty.txt")).unwrap();

        // General path squash_selected_commits (non-HEAD contiguous commits via rebase -i)
        let s1 = run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default()).unwrap().0.trim().to_string();
        let s2 = commit_file(&repo, "s2.txt", "s2\n", "s2");
        let s3 = commit_file(&repo, "s3.txt", "s3\n", "s3");
        let _s4 = commit_file(&repo, "s4.txt", "s4\n", "s4");
        squash_selected_commits(&repo, &[s1, s2], "squashed middle", "with desc", true).unwrap();
        let _ = s3;

        // Root squash via general path (rebase -i --root)
        let repo2 = init_temp_repo("main");
        let a1 = run_git(&["rev-parse", "HEAD"], &repo2, &GitRunOptions::default()).unwrap().0.trim().to_string();
        let a2 = commit_file(&repo2, "a2.txt", "a2\n", "a2");
        let _a3 = commit_file(&repo2, "a3.txt", "a3\n", "a3");
        squash_selected_commits(&repo2, &[a1, a2], "squashed root", "", false).unwrap();
        assert_eq!(get_commits(&repo2, "main", 10).unwrap().len(), 2);

        let _ = fs::remove_dir_all(&repo);
        let _ = fs::remove_dir_all(&repo2);
    }

    #[test]
    fn repo_settings_media_preview_and_search() {
        let repo = init_temp_repo("main");
        let repo_str = repo.to_str().unwrap();

        // Repo settings: add origin, set-url origin, remove origin, gitignore, user.name/email
        save_repo_settings(repo_str, "https://example.com/a.git", "target/\n", "Alice", "alice@example.com").unwrap();
        let settings = get_repo_settings(repo_str).unwrap();
        assert_eq!(settings.remote_url, "https://example.com/a.git");
        assert_eq!(settings.gitignore, "target/\n");
        assert_eq!(settings.git_user_name, "Alice");
        assert_eq!(settings.git_user_email, "alice@example.com");

        save_repo_settings(repo_str, "https://example.com/b.git", "", "", "").unwrap();
        assert_eq!(get_repo_settings(repo_str).unwrap().remote_url, "https://example.com/b.git");
        save_repo_settings(repo_str, "", "", "", "").unwrap();
        assert_eq!(get_repo_settings(repo_str).unwrap().remote_url, "");

        // get_global_git_config (read-only)
        let _ = get_global_git_config();

        // clone_repository validation
        assert!(clone_repository("", repo_str, "", None, false).is_err());
        assert!(clone_repository("https://example.com/r.git", "/nonexistent/dir/xyz", "", None, false).is_err());
        let existing_sub = repo.join("existing");
        fs::create_dir_all(&existing_sub).unwrap();
        assert!(clone_repository("https://example.com/existing.git", repo_str, "", None, false).is_err());

        // media_mime_for_path
        for (ext, expected_type) in [
            ("a.png", "image"), ("a.jpg", "image"), ("a.jpeg", "image"), ("a.gif", "image"),
            ("a.webp", "image"), ("a.svg", "image"), ("a.bmp", "image"), ("a.ico", "image"),
            ("a.avif", "image"), ("a.mp4", "video"), ("a.m4v", "video"), ("a.webm", "video"),
            ("a.mov", "video"), ("a.ogv", "video"), ("a.mp3", "audio"), ("a.wav", "audio"),
            ("a.ogg", "audio"), ("a.opus", "audio"), ("a.flac", "audio"), ("a.aac", "audio"),
            ("a.m4a", "audio"),
        ] {
            assert_eq!(media_mime_for_path(ext).unwrap().0, expected_type);
        }
        assert!(media_mime_for_path("a.txt").is_none());
        assert!(media_mime_for_path("noext").is_none());

        // encode_base64
        assert_eq!(encode_base64(b""), "");
        assert_eq!(encode_base64(b"f"), "Zg==");
        assert_eq!(encode_base64(b"fo"), "Zm8=");
        assert_eq!(encode_base64(b"foo"), "Zm9v");

        // read_media_preview
        commit_file(&repo, "img.png", "PNGDATA", "add png");
        let preview = read_media_preview(&repo, "img.png", None).unwrap();
        assert_eq!(preview.media_type, "image");
        assert!(preview.data_url.starts_with("data:image/png;base64,"));
        let rev_preview = read_media_preview(&repo, "img.png", Some("HEAD")).unwrap();
        assert_eq!(rev_preview.size_bytes, 7);
        assert!(read_media_preview(&repo, "img.png", Some("nonexistent")).is_err());
        assert!(read_media_preview(&repo, "file.txt", None).is_err());
        assert!(read_media_preview(&repo, "/abs/img.png", None).is_err());
        assert!(read_media_preview(&repo, "../img.png", None).is_err());
        assert!(read_media_preview(&repo, "missing.png", None).is_err());

        // detect_language_from_path
        for (p, lang) in [
            ("a.rs", "Rust"), ("a.ts", "TypeScript"), ("a.js", "JavaScript"), ("a.md", "Markdown"),
            ("a.html", "HTML"), ("a.css", "CSS"), ("a.json", "JSON"), ("a.py", "Python"),
            ("a.go", "Go"), ("a.yml", "YAML"), ("a.toml", "TOML"), ("a.sh", "Shell"),
            ("a.sql", "SQL"), ("a.swift", "Swift"), ("a.kt", "Kotlin"), ("a.java", "Java"),
            ("a.c", "C"), ("a.cpp", "C++"), ("a.rb", "Ruby"), ("a.php", "PHP"),
            ("a.xml", "XML"), ("a.unknown", "Other"),
        ] {
            assert_eq!(detect_language_from_path(p), lang);
        }

        // search_repo_files & search_repo_code
        commit_file(&repo, "src/lib.rs", "fn alpha() {}\n// line2\n// line3\n// line4\n// line5\nfn alpha_two() {}\n", "add lib.rs");
        commit_file(&repo, "src/app.ts", "export const Alpha = 1;\n", "add app.ts");

        let files_all = search_repo_files(repo_str, "", Some(1)).unwrap();
        assert_eq!(files_all.files.len(), 1);
        assert!(files_all.truncated);
        let files_rs = search_repo_files(repo_str, "lib.rs", None).unwrap();
        assert_eq!(files_rs.total_count, 1);
        assert_eq!(files_rs.files[0].language, "Rust");

        // parse_grep_line
        assert_eq!(parse_grep_line("a.rs:10:hello"), Some(("a.rs", 10, "hello", true)));
        assert_eq!(parse_grep_line("a.rs-11-world"), Some(("a.rs", 11, "world", false)));
        assert_eq!(parse_grep_line("not a grep line"), None);

        // search_repo_code
        assert_eq!(search_repo_code(repo_str, "   ", false, false, None).unwrap().total_matches, 0);
        assert_eq!(search_repo_code(repo_str, "no_such_symbol_xyz", false, false, None).unwrap().total_matches, 0);
        let code_ci = search_repo_code(repo_str, "alpha", false, false, Some(1)).unwrap();
        assert!(code_ci.truncated);
        assert_eq!(code_ci.total_files, 1);

        let code_cs_regex = search_repo_code(repo_str, "alpha(_two)?", true, true, None).unwrap();
        assert_eq!(code_cs_regex.total_files, 1);
        assert_eq!(code_cs_regex.total_matches, 2);
        assert!(code_cs_regex.files[0].blocks.len() >= 1);

        // Invalid regex error
        assert!(search_repo_code(repo_str, "[invalid", true, true, None).is_err());

        let _ = fs::remove_dir_all(&repo);
    }

    #[test]
    fn extra_edge_cases_for_full_coverage() {
        // parse_credentials_config: pushurl-only remote + duplicate url
        let entries = vec![
            ("remote.pushonly.pushurl".to_string(), "https://example.com/p.git".to_string()),
            ("remote.pushonly.pushurl".to_string(), "https://example.com/p.git".to_string()),
            ("remote.dup.url".to_string(), "https://example.com/d.git".to_string()),
            ("remote.dup.url".to_string(), "https://example.com/d.git".to_string()),
        ];
        let (_, _, _, remotes) = parse_credentials_config(&entries);
        assert_eq!(remotes.len(), 2);

        let repo = init_temp_repo("main");
        let repo_str = repo.to_str().unwrap();

        // get_repo_settings without .gitignore
        assert_eq!(get_repo_settings(repo_str).unwrap().gitignore, "");

        // get_conflict_files when no operation is in progress
        let no_conflicts = get_conflict_files(&repo).unwrap();
        assert!(no_conflicts.operation.is_none());

        // run_git_diff_bounded truncation (> 2 MiB diff)
        let big_content = "0123456789abcdef0123456789abcdef\n".repeat(70_000);
        commit_file(&repo, "big.txt", "small\n", "add big");
        fs::write(repo.join("big.txt"), &big_content).unwrap();
        let truncated_diff = get_diff(&repo, "big.txt", false, false).unwrap();
        assert!(truncated_diff.contains("Output truncated at 2 MiB"));
        discard_changes(&repo, "big.txt", false).unwrap();

        // ensure_conflict_markers_cleared on clean file
        assert!(ensure_conflict_markers_cleared(&repo, "README.md").is_ok());

        // wrap_conflict_err with no conflict (plain error)
        let non_conflict_err = rebase_branch(&repo, "nonexistent-branch", "").unwrap_err();
        assert!(non_conflict_err.contains("\"hasConflicts\":false"));

        // Clean rebase + skip rebase
        create_branch(&repo, "clean-rb", "", true).unwrap();
        commit_file(&repo, "rb_side.txt", "side\n", "rb side");
        switch_branch(&repo, "main").unwrap();
        commit_file(&repo, "rb_main.txt", "main\n", "rb main");
        switch_branch(&repo, "clean-rb").unwrap();
        rebase_branch(&repo, "main", "").unwrap();

        // Rebase conflict -> skip
        commit_file(&repo, "rb_conf.txt", "side\n", "rb conf side");
        switch_branch(&repo, "main").unwrap();
        commit_file(&repo, "rb_conf.txt", "main\n", "rb conf main");
        switch_branch(&repo, "clean-rb").unwrap();
        let _ = rebase_branch(&repo, "main", "");
        rebase_branch(&repo, "", "skip").unwrap();
        switch_branch(&repo, "main").unwrap();

        // Binary conflict + missing conflicted file + mark-resolved / mark-resolved-allow-markers
        create_branch(&repo, "bin-side", "", true).unwrap();
        fs::write(repo.join("bin_conf.dat"), b"\x00\x01\x02side").unwrap();
        run_git(&["add", "bin_conf.dat"], &repo, &GitRunOptions::default()).unwrap();
        run_git(&["commit", "-m", "bin side"], &repo, &GitRunOptions::default()).unwrap();
        let bin_sha = run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default()).unwrap().0.trim().to_string();
        switch_branch(&repo, "main").unwrap();
        fs::write(repo.join("bin_conf.dat"), b"\x00\x01\x02main").unwrap();
        run_git(&["add", "bin_conf.dat"], &repo, &GitRunOptions::default()).unwrap();
        run_git(&["commit", "-m", "bin main"], &repo, &GitRunOptions::default()).unwrap();

        let _ = cherry_pick(&repo, &[bin_sha], "", "");
        let bin_conflicts = get_conflict_files(&repo).unwrap();
        assert!(bin_conflicts.conflicts.iter().any(|c| c.path == "bin_conf.dat" && c.binary));
        // Delete conflicted file to hit `missing = true`
        fs::remove_file(repo.join("bin_conf.dat")).unwrap();
        let missing_conflicts = get_conflict_files(&repo).unwrap();
        assert!(missing_conflicts.conflicts.iter().any(|c| c.path == "bin_conf.dat" && c.missing));
        resolve_conflict_file(&repo, "bin_conf.dat", "mark-resolved-allow-markers", "").unwrap();
        cherry_pick(&repo, &[], "", "abort").unwrap();

        // mark-resolved on clean file
        resolve_conflict_file(&repo, "README.md", "mark-resolved", "").unwrap();

        // squash_commits with skip_husky = true
        commit_file(&repo, "sq1.txt", "1\n", "sq1");
        commit_file(&repo, "sq2.txt", "2\n", "sq2");
        squash_commits(&repo, 2, "squashed with skip_husky", true).unwrap();

        // WorktreeGuard::drop when armed == true
        let head = run_git(&["rev-parse", "HEAD"], &repo, &GitRunOptions::default()).unwrap().0.trim().to_string();
        let wt = create_squash_workspace(&repo, &head).unwrap();
        assert!(wt.exists());
        {
            let _guard = WorktreeGuard::new(&repo, wt.clone());
        }
        assert!(!wt.exists());

        // search_repo_code with 2 separate blocks in the same file (triggers `--` separator and existing file append)
        commit_file(
            &repo,
            "multi.rs",
            "fn needle_one() {}\n// 2\n// 3\n// 4\n// 5\n// 6\n// 7\n// 8\nfn needle_two() {}\n",
            "add multi.rs",
        );
        let multi_res = search_repo_code(repo_str, "needle_", true, false, None).unwrap();
        assert_eq!(multi_res.total_files, 1);
        assert_eq!(multi_res.files[0].blocks.len(), 2);

        let _ = fs::remove_dir_all(&repo);
    }
}
