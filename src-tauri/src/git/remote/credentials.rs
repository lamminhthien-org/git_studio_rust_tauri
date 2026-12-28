use crate::git::exec::{get_git_dir, parse_git_config_regexp};
use crate::git::{run_git, GitRunOptions};
use crate::store::{load_state, GitHubAccount};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{OnceLock, RwLock};
use std::time::{Duration, Instant, SystemTime};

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

pub(in crate::git) fn parse_credentials_config(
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
