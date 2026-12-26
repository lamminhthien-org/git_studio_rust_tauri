use super::config::set_repo_identity;
use super::exec::{get_git_dir, parse_git_config_regexp};
use super::{get_status, resolve_repo_root, run_git, GitRunOptions};
use crate::store::{load_state, now_iso, save_state, GitHubAccount, SavedRepo};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{OnceLock, RwLock};
use std::time::{Duration, Instant, SystemTime};
use uuid::Uuid;

const CREDS_CACHE_TTL: Duration = Duration::from_secs(15);

type CredsCacheKey = (PathBuf, Option<String>);
type CredsCacheValue = (Instant, Option<SystemTime>, GitCredentialsStatus);

static CREDS_STATUS_CACHE: OnceLock<RwLock<HashMap<CredsCacheKey, CredsCacheValue>>> =
    OnceLock::new();

fn git_config_mtime(repo_root: &Path) -> Option<SystemTime> {
    let git_dir = get_git_dir(repo_root).ok()?;
    fs::metadata(git_dir.join("config"))
        .ok()
        .and_then(|m| m.modified().ok())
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

pub(super) fn parse_credentials_config(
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
    let cache = CREDS_STATUS_CACHE.get_or_init(|| RwLock::new(HashMap::new()));
    let key: CredsCacheKey = (repo_root.to_path_buf(), account_id.map(str::to_string));
    let current_mtime = git_config_mtime(repo_root);

    if let Ok(guard) = cache.read() {
        if let Some((ts, cached_mtime, cached_status)) = guard.get(&key) {
            if ts.elapsed() < CREDS_CACHE_TTL && *cached_mtime == current_mtime {
                return Ok(cached_status.clone());
            }
        }
    }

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

    let status = GitCredentialsStatus {
        user_name,
        user_email,
        credential_helper,
        remotes,
        bound_account,
    };

    if let Ok(mut guard) = cache.write() {
        guard.insert(key, (Instant::now(), current_mtime, status.clone()));
    }

    Ok(status)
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


pub fn ensure_no_origin(repo_root: &Path) -> Result<(), String> {
    let (remotes, _) = run_git(&["remote"], repo_root, &GitRunOptions::default())?;
    if remotes.lines().any(|name| name.trim() == "origin") {
        return Err("This repository already has an origin remote. Use Push instead.".to_string());
    }
    Ok(())
}

pub(super) fn initialize_repository(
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

