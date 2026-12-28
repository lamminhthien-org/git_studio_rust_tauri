use super::auth::set_executable_permissions;
use super::runner::run_git;
use crate::git::GitRunOptions;
use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::{OnceLock, RwLock};
use std::time::{Duration, Instant};
use uuid::Uuid;

const METADATA_CACHE_TTL: Duration = Duration::from_secs(30);

static REPO_ROOT_CACHE: OnceLock<RwLock<HashMap<String, (Instant, String)>>> = OnceLock::new();
static GIT_DIR_CACHE: OnceLock<RwLock<HashMap<PathBuf, (Instant, PathBuf)>>> = OnceLock::new();

pub(in crate::git) fn parse_git_config_regexp(output: &str) -> Vec<(String, String)> {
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

pub(in crate::git) fn resolve_safe_path(repo_root: &Path, rel_path: &str) -> Result<PathBuf, String> {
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

pub(in crate::git) fn get_git_dir(repo_root: &Path) -> Result<PathBuf, String> {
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

pub(in crate::git) fn validate_sha(sha: &str) -> Result<String, String> {
    let clean = sha.trim();
    if clean.len() < 4 || clean.len() > 40 || !clean.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Invalid commit SHA.".to_string());
    }
    Ok(clean.to_string())
}

pub(in crate::git) struct TempFileGuard {
    pub(in crate::git) path: PathBuf,
}

impl TempFileGuard {
    pub(in crate::git) fn new(prefix: &str, content: &str, executable: bool) -> Result<Self, String> {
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

pub(in crate::git) struct WorktreeGuard<'a> {
    repo_root: &'a Path,
    workspace: PathBuf,
    armed: bool,
}

impl<'a> WorktreeGuard<'a> {
    pub(in crate::git) fn new(repo_root: &'a Path, workspace: PathBuf) -> Self {
        Self {
            repo_root,
            workspace,
            armed: true,
        }
    }

    pub(in crate::git) fn path(&self) -> &Path {
        &self.workspace
    }

    pub(in crate::git) fn disarm(&mut self) {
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
