#[cfg(test)]
use super::tests_support::mock_store::{get_token, load_state};
use crate::github::{api_base_url, github_request, normalize_host};
#[cfg(not(test))]
use crate::store::{get_token, load_state};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Mutex, OnceLock, RwLock};
use std::time::{Duration, Instant};

pub(super) const REMOTE_CACHE_TTL: Duration = Duration::from_secs(30);
pub(super) const REMOTE_CACHE_MAX_ENTRIES: usize = 64;
pub(super) const REPO_INFO_CACHE_TTL: Duration = Duration::from_secs(300);
pub(super) const REPO_INFO_CACHE_MAX_ENTRIES: usize = 64;
pub(super) const FILE_LINES_CACHE_TTL: Duration = Duration::from_secs(300);
pub(super) const FILE_LINES_CACHE_MAX_ENTRIES: usize = 32;
pub(super) const MAX_PATCH_BYTES: usize = 200 * 1024;

type RemoteCacheMap = HashMap<String, (Instant, (String, String, String))>;
type RepoInfoCacheMap = HashMap<(String, String, String), (Instant, Value)>;
type FileLinesCacheMap = HashMap<String, (Instant, Vec<String>)>;

fn remote_cache() -> &'static RwLock<RemoteCacheMap> {
    static CACHE: OnceLock<RwLock<RemoteCacheMap>> = OnceLock::new();
    CACHE.get_or_init(|| RwLock::new(HashMap::new()))
}

pub(super) fn repo_info_cache() -> &'static RwLock<RepoInfoCacheMap> {
    static CACHE: OnceLock<RwLock<RepoInfoCacheMap>> = OnceLock::new();
    CACHE.get_or_init(|| RwLock::new(HashMap::new()))
}

pub(super) fn file_lines_cache() -> &'static Mutex<FileLinesCacheMap> {
    static CACHE: OnceLock<Mutex<FileLinesCacheMap>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

pub(super) fn truncate_utf8(s: &str, max_bytes: usize) -> (&str, bool) {
    if s.len() <= max_bytes {
        return (s, false);
    }
    let mut end = max_bytes;
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    (&s[..end], true)
}

pub(super) fn slice_cached_lines(
    all_lines: &[String],
    start_line: usize,
    end_line: usize,
) -> crate::git::FileLinesResponse {
    let total_lines = all_lines.len();
    if total_lines == 0 || start_line > total_lines || end_line < start_line {
        return crate::git::FileLinesResponse {
            lines: Vec::new(),
            start_line,
            end_line: start_line.saturating_sub(1),
            total_lines,
        };
    }
    let s = start_line.max(1);
    let e = end_line.min(total_lines);
    crate::git::FileLinesResponse {
        lines: all_lines[s - 1..e].to_vec(),
        start_line: s,
        end_line: e,
        total_lines,
    }
}

pub(super) struct Target {
    pub(super) base: String,
    pub(super) owner: String,
    pub(super) repo: String,
    pub(super) token: String,
    pub(super) host: String,
}

impl Target {
    pub(super) fn repo_url(&self, suffix: &str) -> String {
        format!("{}/repos/{}/{}{}", self.base, self.owner, self.repo, suffix)
    }
    pub(super) fn web_url(&self, suffix: &str) -> String {
        format!("https://{}/{}/{}{}", self.host, self.owner, self.repo, suffix)
    }
    pub(super) fn request(&self, method: reqwest::Method, suffix: &str) -> reqwest::RequestBuilder {
        github_request(method, &self.repo_url(suffix), Some(&self.token))
    }
    pub(super) fn get(&self, suffix: &str) -> reqwest::RequestBuilder {
        self.request(reqwest::Method::GET, suffix)
    }
    pub(super) fn post(&self, suffix: &str) -> reqwest::RequestBuilder {
        self.request(reqwest::Method::POST, suffix)
    }
    pub(super) fn put(&self, suffix: &str) -> reqwest::RequestBuilder {
        self.request(reqwest::Method::PUT, suffix)
    }
    pub(super) fn patch(&self, suffix: &str) -> reqwest::RequestBuilder {
        self.request(reqwest::Method::PATCH, suffix)
    }
}

/// Parse `https://host/owner/repo(.git)`, `git@host:owner/repo.git`, `ssh://git@host/owner/repo`.
pub(crate) fn parse_remote(url: &str) -> Option<(String, String, String)> {
    let u = url.trim();
    let (host, path) = if let Some(rest) = u.split("://").nth(1) {
        let rest = rest.rsplit_once('@').map(|(_, r)| r).unwrap_or(rest);
        let (h, p) = rest.split_once('/')?;
        (h.split(':').next()?.to_string(), p.to_string())
    } else {
        let rest = u.rsplit_once('@').map(|(_, r)| r).unwrap_or(u);
        let (h, p) = rest.split_once(':')?;
        (h.to_string(), p.to_string())
    };
    let path = path.trim_matches('/').trim_end_matches(".git");
    let (owner, repo) = path.split_once('/')?;
    if owner.is_empty() || repo.is_empty() || repo.contains('/') {
        return None;
    }
    Some((normalize_host(&host), owner.to_string(), repo.to_string()))
}

fn git_out(root: &Path, args: &[&str]) -> Option<String> {
    let out = crate::git::git_command(Some(root)).args(args).output().ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

fn resolve_remote_cached(repo_path: &str) -> Result<(String, String, String), String> {
    if let Ok(guard) = remote_cache().read() {
        if let Some((ts, remote)) = guard.get(repo_path) {
            if ts.elapsed() < REMOTE_CACHE_TTL {
                return Ok(remote.clone());
            }
        }
    }

    let root = Path::new(repo_path);
    // Prefer origin; only spawn `git remote -v` if `origin` failed to parse.
    let remote = git_out(root, &["remote", "get-url", "origin"])
        .and_then(|u| parse_remote(&u))
        .or_else(|| {
            git_out(root, &["remote", "-v"]).and_then(|list| {
                list.lines()
                    .filter_map(|line| line.split_whitespace().nth(1))
                    .find_map(parse_remote)
            })
        })
        .ok_or("This repository has no GitHub remote (origin).")?;

    if let Ok(mut guard) = remote_cache().write() {
        if guard.len() >= REMOTE_CACHE_MAX_ENTRIES {
            guard.clear();
        }
        guard.insert(repo_path.to_string(), (Instant::now(), remote.clone()));
    }
    Ok(remote)
}

pub(super) fn resolve_target(repo_path: &str, account_id: Option<String>) -> Result<Target, String> {
    let (host, owner, repo) = resolve_remote_cached(repo_path)?;

    let state = load_state()?;
    let account = account_id
        .as_deref()
        .and_then(|id| state.accounts.iter().find(|a| a.id == id))
        .filter(|a| normalize_host(&a.host) == host)
        .or_else(|| {
            state
                .default_account_id
                .as_deref()
                .and_then(|id| state.accounts.iter().find(|a| a.id == id))
                .filter(|a| normalize_host(&a.host) == host)
        })
        .or_else(|| state.accounts.iter().find(|a| normalize_host(&a.host) == host))
        .ok_or_else(|| {
            format!("No GitHub account signed in for {host}. Add one under GitHub Accounts.")
        })?;
    let token = get_token(&account.id)?;
    Ok(Target {
        base: api_base_url(&host),
        owner,
        repo,
        token,
        host,
    })
}

pub(super) async fn resolve_target_async(
    repo_path: String,
    account_id: Option<String>,
) -> Result<Target, String> {
    tokio::task::spawn_blocking(move || resolve_target(&repo_path, account_id))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

pub(super) async fn gh_send(req: reqwest::RequestBuilder) -> Result<Value, String> {
    let resp = req
        .send()
        .await
        .map_err(|e| format!("GitHub request failed: {e}"))?;
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        let msg = serde_json::from_str::<Value>(&text)
            .ok()
            .and_then(|v| v.get("message").and_then(|m| m.as_str().map(String::from)))
            .unwrap_or(text);
        return Err(format!("GitHub API error ({status}): {msg}"));
    }
    Ok(serde_json::from_str(&text).unwrap_or(Value::Null))
}

pub(super) fn s(v: &Value, key: &str) -> String {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("").to_string()
}

pub(super) fn user_of(v: &Value) -> (String, String) {
    let u = v.get("user").or_else(|| v.get("author"));
    match u {
        Some(u) => (s(u, "login"), s(u, "avatar_url")),
        None => ("ghost".into(), String::new()),
    }
}

pub(super) fn summarize_pr(p: &Value) -> Value {
    let (author, avatar) = user_of(p);
    let merged = p.get("merged_at").map(|m| !m.is_null()).unwrap_or(false)
        || p.get("merged").and_then(|m| m.as_bool()).unwrap_or(false);
    json!({
        "number": p["number"],
        "title": s(p, "title"),
        "state": s(p, "state"),
        "draft": p.get("draft").and_then(|d| d.as_bool()).unwrap_or(false),
        "merged": merged,
        "author": author,
        "authorAvatar": avatar,
        "createdAt": s(p, "created_at"),
        "updatedAt": s(p, "updated_at"),
        "headRef": p["head"]["ref"].as_str().unwrap_or(""),
        "headSha": p["head"]["sha"].as_str().unwrap_or(""),
        "headRepo": p["head"]["repo"]["full_name"].as_str().unwrap_or(""),
        "baseRef": p["base"]["ref"].as_str().unwrap_or(""),
        "htmlUrl": s(p, "html_url"),
        "labels": p.get("labels").and_then(|l| l.as_array()).map(|a| a.iter().map(|l| json!({"name": s(l, "name"), "color": s(l, "color")})).collect::<Vec<_>>()).unwrap_or_default(),
    })
}
