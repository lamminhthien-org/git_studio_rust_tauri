//! GitHub pull request support: list, detail, comments, CI checks and merge.

use crate::github::{api_base_url, github_request, normalize_host};
#[cfg(not(test))]
use crate::store::{get_token, load_state};
#[cfg(test)]
use tests::mock_store::{get_token, load_state};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Mutex, OnceLock, RwLock};
use std::time::{Duration, Instant};

const REMOTE_CACHE_TTL: Duration = Duration::from_secs(30);
const REMOTE_CACHE_MAX_ENTRIES: usize = 64;
const REPO_INFO_CACHE_TTL: Duration = Duration::from_secs(300);
const REPO_INFO_CACHE_MAX_ENTRIES: usize = 64;
const FILE_LINES_CACHE_TTL: Duration = Duration::from_secs(300);
const FILE_LINES_CACHE_MAX_ENTRIES: usize = 32;
const MAX_PATCH_BYTES: usize = 200 * 1024;

type RemoteCacheMap = HashMap<String, (Instant, (String, String, String))>;
type RepoInfoCacheMap = HashMap<(String, String, String), (Instant, Value)>;
type FileLinesCacheMap = HashMap<String, (Instant, Vec<String>)>;

fn remote_cache() -> &'static RwLock<RemoteCacheMap> {
    static CACHE: OnceLock<RwLock<RemoteCacheMap>> = OnceLock::new();
    CACHE.get_or_init(|| RwLock::new(HashMap::new()))
}

fn repo_info_cache() -> &'static RwLock<RepoInfoCacheMap> {
    static CACHE: OnceLock<RwLock<RepoInfoCacheMap>> = OnceLock::new();
    CACHE.get_or_init(|| RwLock::new(HashMap::new()))
}

fn file_lines_cache() -> &'static Mutex<FileLinesCacheMap> {
    static CACHE: OnceLock<Mutex<FileLinesCacheMap>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn truncate_utf8(s: &str, max_bytes: usize) -> (&str, bool) {
    if s.len() <= max_bytes {
        return (s, false);
    }
    let mut end = max_bytes;
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    (&s[..end], true)
}

fn slice_cached_lines(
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

struct Target {
    base: String,
    owner: String,
    repo: String,
    token: String,
    host: String,
}

impl Target {
    fn repo_url(&self, suffix: &str) -> String {
        format!("{}/repos/{}/{}{}", self.base, self.owner, self.repo, suffix)
    }
    fn web_url(&self, suffix: &str) -> String {
        format!("https://{}/{}/{}{}", self.host, self.owner, self.repo, suffix)
    }
    fn request(&self, method: reqwest::Method, suffix: &str) -> reqwest::RequestBuilder {
        github_request(method, &self.repo_url(suffix), Some(&self.token))
    }
    fn get(&self, suffix: &str) -> reqwest::RequestBuilder {
        self.request(reqwest::Method::GET, suffix)
    }
    fn post(&self, suffix: &str) -> reqwest::RequestBuilder {
        self.request(reqwest::Method::POST, suffix)
    }
    fn put(&self, suffix: &str) -> reqwest::RequestBuilder {
        self.request(reqwest::Method::PUT, suffix)
    }
    fn patch(&self, suffix: &str) -> reqwest::RequestBuilder {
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

fn resolve_target(repo_path: &str, account_id: Option<String>) -> Result<Target, String> {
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

async fn resolve_target_async(
    repo_path: String,
    account_id: Option<String>,
) -> Result<Target, String> {
    tokio::task::spawn_blocking(move || resolve_target(&repo_path, account_id))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

async fn gh_send(req: reqwest::RequestBuilder) -> Result<Value, String> {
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

fn s(v: &Value, key: &str) -> String {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("").to_string()
}

fn user_of(v: &Value) -> (String, String) {
    let u = v.get("user").or_else(|| v.get("author"));
    match u {
        Some(u) => (s(u, "login"), s(u, "avatar_url")),
        None => ("ghost".into(), String::new()),
    }
}

fn summarize_pr(p: &Value) -> Value {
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

pub async fn list(repo_path: String, account_id: Option<String>, state: String) -> Result<Value, String> {
    let t = resolve_target_async(repo_path, account_id).await?;
    let st = match state.as_str() {
        "closed" | "all" => state.as_str(),
        _ => "open",
    };
    let data = gh_send(t.get(&format!(
        "/pulls?state={st}&sort=updated&direction=desc&per_page=50"
    )))
    .await?;
    let items: Vec<Value> = data
        .as_array()
        .map(|a| a.iter().map(summarize_pr).collect())
        .unwrap_or_default();
    Ok(json!({
        "owner": t.owner, "repo": t.repo, "host": t.host,
        "webUrl": t.web_url(""),
        "pulls": items,
    }))
}

pub async fn detail(repo_path: String, account_id: Option<String>, number: u64) -> Result<Value, String> {
    let t = resolve_target_async(repo_path, account_id).await?;
    let repo_key = (t.host.clone(), t.owner.clone(), t.repo.clone());
    let cached_repo_info = repo_info_cache().read().ok().and_then(|guard| {
        guard
            .get(&repo_key)
            .filter(|(ts, _)| ts.elapsed() < REPO_INFO_CACHE_TTL)
            .map(|(_, v)| v.clone())
    });

    let (pr_res, repo_info) = if let Some(cached) = cached_repo_info {
        (gh_send(t.get(&format!("/pulls/{number}"))).await, cached)
    } else {
        let (pr, ri) = tokio::join!(
            gh_send(t.get(&format!("/pulls/{number}"))),
            gh_send(t.get(""))
        );
        let ri_val = match ri {
            Ok(v) => {
                if let Ok(mut guard) = repo_info_cache().write() {
                    if guard.len() >= REPO_INFO_CACHE_MAX_ENTRIES {
                        guard.clear();
                    }
                    guard.insert(repo_key, (Instant::now(), v.clone()));
                }
                v
            }
            Err(_) => Value::Null,
        };
        (pr, ri_val)
    };
    let mut pr = pr_res?;
    // GitHub computes mergeability lazily; retry once if still unknown.
    if pr.get("state").and_then(|x| x.as_str()) == Some("open") && pr["mergeable"].is_null() {
        tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
        if let Ok(p2) = gh_send(t.get(&format!("/pulls/{number}"))).await {
            pr = p2;
        }
    }
    let mut out = summarize_pr(&pr);
    let obj = out.as_object_mut().unwrap();
    obj.insert("body".into(), json!(s(&pr, "body")));
    obj.insert("mergeable".into(), pr["mergeable"].clone());
    obj.insert("mergeableState".into(), json!(s(&pr, "mergeable_state")));
    obj.insert("additions".into(), pr["additions"].clone());
    obj.insert("deletions".into(), pr["deletions"].clone());
    obj.insert("changedFiles".into(), pr["changed_files"].clone());
    obj.insert("commits".into(), pr["commits"].clone());
    obj.insert("mergedBy".into(), json!(pr["merged_by"]["login"].as_str().unwrap_or("")));
    obj.insert("mergedAt".into(), json!(s(&pr, "merged_at")));
    obj.insert(
        "allowedMethods".into(),
        json!({
            "merge": repo_info.get("allow_merge_commit").and_then(|b| b.as_bool()).unwrap_or(true),
            "squash": repo_info.get("allow_squash_merge").and_then(|b| b.as_bool()).unwrap_or(true),
            "rebase": repo_info.get("allow_rebase_merge").and_then(|b| b.as_bool()).unwrap_or(true),
        }),
    );
    obj.insert(
        "canMerge".into(),
        json!(repo_info["permissions"]["push"].as_bool().unwrap_or(true)),
    );
    Ok(out)
}

pub async fn comments(repo_path: String, account_id: Option<String>, number: u64) -> Result<Value, String> {
    let t = resolve_target_async(repo_path, account_id).await?;
    let (issue, reviews, inline) = tokio::join!(
        gh_send(t.get(&format!("/issues/{number}/comments?per_page=100"))),
        gh_send(t.get(&format!("/pulls/{number}/reviews?per_page=100"))),
        gh_send(t.get(&format!("/pulls/{number}/comments?per_page=100")))
    );
    let issue = issue?;
    let reviews = reviews?;
    let inline = inline?;
    let mut items: Vec<Value> = Vec::new();
    for c in issue.as_array().map(Vec::as_slice).unwrap_or(&[]) {
        let (author, avatar) = user_of(c);
        items.push(json!({
            "kind": "comment", "id": c["id"], "author": author, "avatar": avatar,
            "body": s(c, "body"), "createdAt": s(c, "created_at"), "htmlUrl": s(c, "html_url"),
        }));
    }
    for r in reviews.as_array().map(Vec::as_slice).unwrap_or(&[]) {
        let state = r.get("state").and_then(|x| x.as_str()).unwrap_or("");
        let body = r.get("body").and_then(|x| x.as_str()).unwrap_or("");
        if state == "PENDING" || (state == "COMMENTED" && body.trim().is_empty()) {
            continue;
        }
        let (author, avatar) = user_of(r);
        items.push(json!({
            "kind": "review", "id": r["id"], "author": author, "avatar": avatar,
            "body": body, "state": state, "createdAt": s(r, "submitted_at"), "htmlUrl": s(r, "html_url"),
        }));
    }
    for c in inline.as_array().map(Vec::as_slice).unwrap_or(&[]) {
        let (author, avatar) = user_of(c);
        items.push(json!({
            "kind": "inline", "id": c["id"], "author": author, "avatar": avatar,
            "body": s(c, "body"), "createdAt": s(c, "created_at"), "htmlUrl": s(c, "html_url"),
            "path": s(c, "path"), "line": c["line"].as_u64().or_else(|| c["original_line"].as_u64()),
            "diffHunk": s(c, "diff_hunk"), "inReplyTo": c["in_reply_to_id"],
        }));
    }
    items.sort_by(|a, b| a["createdAt"].as_str().cmp(&b["createdAt"].as_str()));
    Ok(Value::Array(items))
}

fn check_state_from_run(run: &Value) -> &'static str {
    if run.get("status").and_then(|x| x.as_str()) != Some("completed") {
        return "pending";
    }
    match run.get("conclusion").and_then(|x| x.as_str()).unwrap_or("") {
        "success" => "success",
        "neutral" | "skipped" => "skipped",
        _ => "failure",
    }
}

fn duration_secs(r: &Value) -> Option<i64> {
    let a = chrono::DateTime::parse_from_rfc3339(r["started_at"].as_str()?).ok()?;
    let b = chrono::DateTime::parse_from_rfc3339(r["completed_at"].as_str()?).ok()?;
    Some((b - a).num_seconds().max(0))
}

async fn checks_with_target(t: &Target, head_sha: &str) -> Result<Value, String> {
    let (runs, status, wf) = tokio::join!(
        gh_send(t.get(&format!("/commits/{head_sha}/check-runs?per_page=100"))),
        gh_send(t.get(&format!("/commits/{head_sha}/status"))),
        gh_send(t.get(&format!("/actions/runs?head_sha={head_sha}&per_page=100")))
    );
    // check_suite id -> (workflow name, workflow run id)
    let mut suites: std::collections::HashMap<u64, (String, u64)> = std::collections::HashMap::new();
    if let Ok(wf) = &wf {
        for r in wf["workflow_runs"].as_array().map(Vec::as_slice).unwrap_or(&[]) {
            if let (Some(sid), Some(rid)) = (r["check_suite_id"].as_u64(), r["id"].as_u64()) {
                suites.insert(sid, (s(r, "name"), rid));
            }
        }
    }
    let mut items: Vec<Value> = Vec::new();
    // Tolerate one of the two endpoints being unavailable (e.g. token scope).
    if let Ok(runs) = &runs {
        for r in runs["check_runs"].as_array().map(Vec::as_slice).unwrap_or(&[]) {
            let suite = r["check_suite"]["id"].as_u64().and_then(|id| suites.get(&id));
            let group = suite
                .map(|(n, _)| n.as_str())
                .unwrap_or_else(|| r["app"]["name"].as_str().unwrap_or("Other"));
            let summary = r["output"]["summary"]
                .as_str()
                .or(r["output"]["text"].as_str())
                .unwrap_or("");
            items.push(json!({
                "name": s(r, "name"),
                "state": check_state_from_run(r),
                "conclusion": s(r, "conclusion"),
                "group": group,
                "runId": suite.map(|(_, id)| *id),
                "detail": r["output"]["title"].as_str().unwrap_or(""),
                "summary": summary.chars().take(1200).collect::<String>(),
                "source": r["app"]["name"].as_str().unwrap_or(""),
                "url": r["details_url"].as_str().or(r["html_url"].as_str()).unwrap_or(""),
                "durationSecs": duration_secs(r),
                "startedAt": s(r, "started_at"),
                "completedAt": s(r, "completed_at"),
            }));
        }
    }
    if let Ok(status) = &status {
        for c in status["statuses"].as_array().map(Vec::as_slice).unwrap_or(&[]) {
            let raw_state = c.get("state").and_then(|x| x.as_str()).unwrap_or("");
            let st = match raw_state {
                "success" => "success",
                "pending" => "pending",
                _ => "failure",
            };
            items.push(json!({
                "name": s(c, "context"), "state": st, "conclusion": raw_state,
                "group": "Other", "runId": null,
                "detail": s(c, "description"), "summary": "",
                "source": "status", "url": s(c, "target_url"), "durationSecs": null,
                "startedAt": s(c, "created_at"), "completedAt": s(c, "updated_at"),
            }));
        }
    }
    if let (Err(e1), Err(_)) = (&runs, &status) {
        return Err(e1.clone());
    }
    let any = |st: &str| items.iter().any(|i| i["state"] == st);
    let overall = if items.is_empty() {
        "none"
    } else if any("failure") {
        "failure"
    } else if any("pending") {
        "pending"
    } else {
        "success"
    };
    Ok(json!({ "overall": overall, "items": items }))
}

pub async fn checks(repo_path: String, account_id: Option<String>, sha: String) -> Result<Value, String> {
    let t = resolve_target_async(repo_path, account_id).await?;
    checks_with_target(&t, &sha).await
}

/// Re-run failed jobs (or every finished run when nothing failed) for a commit.
pub async fn rerun_checks(repo_path: String, account_id: Option<String>, sha: String) -> Result<u32, String> {
    let t = resolve_target_async(repo_path, account_id).await?;
    let wf = gh_send(t.get(&format!("/actions/runs?head_sha={sha}&per_page=100"))).await?;
    let runs = wf["workflow_runs"].as_array().map(Vec::as_slice).unwrap_or(&[]);
    let finished: Vec<&Value> = runs
        .iter()
        .filter(|r| r.get("status").and_then(|x| x.as_str()) == Some("completed"))
        .collect();
    let failed: Vec<&Value> = finished
        .iter()
        .copied()
        .filter(|r| {
            !matches!(
                r.get("conclusion").and_then(|x| x.as_str()).unwrap_or(""),
                "success" | "skipped" | "neutral"
            )
        })
        .collect();

    let (targets, action_suffix) = if failed.is_empty() {
        (finished, "rerun")
    } else {
        (failed, "rerun-failed-jobs")
    };

    let mut set = tokio::task::JoinSet::new();
    let mut count: u32 = 0;
    let mut last_err: Option<String> = None;

    for r in targets {
        let id = r["id"].as_u64().unwrap_or(0);
        let req = t.post(&format!("/actions/runs/{id}/{action_suffix}"));
        set.spawn(async move { gh_send(req).await });
        if set.len() >= 8 {
            if let Some(res) = set.join_next().await {
                match res {
                    Ok(Ok(_)) => count += 1,
                    Ok(Err(e)) => last_err = Some(e),
                    Err(e) => last_err = Some(format!("Task error: {e}")),
                }
            }
        }
    }
    while let Some(res) = set.join_next().await {
        match res {
            Ok(Ok(_)) => count += 1,
            Ok(Err(e)) => last_err = Some(e),
            Err(e) => last_err = Some(format!("Task error: {e}")),
        }
    }

    if count == 0 {
        return Err(last_err.unwrap_or_else(|| "No finished GitHub Actions runs to re-run.".into()));
    }
    Ok(count)
}

/// Open PR for a branch of this repository (if any) together with its CI state.
pub async fn branch_status(repo_path: String, account_id: Option<String>, branch: String) -> Result<Value, String> {
    let t = resolve_target_async(repo_path, account_id).await?;
    let list = gh_send(t.get(&format!(
        "/pulls?state=open&head={}:{}&per_page=1",
        t.owner, branch
    )))
    .await?;
    let Some(pr) = list.as_array().and_then(|a| a.first()) else {
        return Ok(Value::Null);
    };
    let summary = summarize_pr(pr);
    let sha = summary["headSha"].as_str().unwrap_or("");
    let checks = checks_with_target(&t, sha).await.unwrap_or(Value::Null);
    Ok(json!({ "pr": summary, "checks": checks }))
}

pub async fn merge(
    repo_path: String,
    account_id: Option<String>,
    number: u64,
    method: String,
    title: Option<String>,
    message: Option<String>,
    sha: Option<String>,
) -> Result<Value, String> {
    let t = resolve_target_async(repo_path, account_id).await?;
    let method = match method.as_str() {
        "squash" | "rebase" => method.as_str(),
        _ => "merge",
    };
    let mut body = json!({ "merge_method": method });
    if let Some(title) = title.filter(|x| !x.trim().is_empty()) {
        body["commit_title"] = json!(title);
    }
    if let Some(message) = message.filter(|x| !x.trim().is_empty()) {
        body["commit_message"] = json!(message);
    }
    if let Some(sha) = sha.filter(|x| !x.is_empty()) {
        body["sha"] = json!(sha);
    }
    let res = gh_send(t.put(&format!("/pulls/{number}/merge")).json(&body)).await?;
    Ok(json!({ "merged": res["merged"].as_bool().unwrap_or(false), "message": s(&res, "message") }))
}

pub async fn set_state(
    repo_path: String,
    account_id: Option<String>,
    number: u64,
    state: String,
) -> Result<(), String> {
    let t = resolve_target_async(repo_path, account_id).await?;
    let state = if state == "closed" { "closed" } else { "open" };
    gh_send(
        t.patch(&format!("/pulls/{number}"))
            .json(&json!({ "state": state })),
    )
    .await?;
    Ok(())
}

pub async fn add_comment(
    repo_path: String,
    account_id: Option<String>,
    number: u64,
    body: String,
) -> Result<(), String> {
    if body.trim().is_empty() {
        return Err("Comment cannot be empty.".into());
    }
    let t = resolve_target_async(repo_path, account_id).await?;
    gh_send(
        t.post(&format!("/issues/{number}/comments"))
            .json(&json!({ "body": body })),
    )
    .await?;
    Ok(())
}

pub async fn files(
    repo_path: String,
    account_id: Option<String>,
    number: u64,
) -> Result<Value, String> {
    let t = resolve_target_async(repo_path, account_id).await?;
    let raw = gh_send(t.get(&format!("/pulls/{number}/files?per_page=100"))).await?;
    let out: Vec<Value> = raw
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or(&[])
        .iter()
        .map(|f| {
            let raw_patch = f.get("patch").and_then(|x| x.as_str()).unwrap_or("");
            let (patch, truncated) = truncate_utf8(raw_patch, MAX_PATCH_BYTES);
            let mut item = json!({
                "filename": s(f, "filename"),
                "previousFilename": s(f, "previous_filename"),
                "status": s(f, "status"),
                "additions": f["additions"].as_u64().unwrap_or(0),
                "deletions": f["deletions"].as_u64().unwrap_or(0),
                "changes": f["changes"].as_u64().unwrap_or(0),
                "patch": patch,
            });
            if truncated {
                item["patchTruncated"] = json!(true);
            }
            item
        })
        .collect();
    Ok(Value::Array(out))
}

pub async fn file_lines(
    repo_path: String,
    account_id: Option<String>,
    file_path: String,
    ref_sha: String,
    start_line: usize,
    end_line: usize,
) -> Result<Value, String> {
    let t = resolve_target_async(repo_path, account_id).await?;
    let cache_key = format!("{}/{}/{}@{}:{}", t.host, t.owner, t.repo, ref_sha, file_path);

    if let Ok(guard) = file_lines_cache().lock() {
        if let Some((ts, lines)) = guard.get(&cache_key) {
            if ts.elapsed() < FILE_LINES_CACHE_TTL {
                let resp = slice_cached_lines(lines, start_line, end_line);
                return serde_json::to_value(resp)
                    .map_err(|e| format!("Failed to serialize lines: {e}"));
            }
        }
    }

    let encoded_path = file_path
        .split('/')
        .map(|seg| crate::percent_encode_component(seg))
        .collect::<Vec<_>>()
        .join("/");
    let encoded_ref = crate::percent_encode_component(&ref_sha);
    let raw = gh_send(t.get(&format!("/contents/{encoded_path}?ref={encoded_ref}"))).await?;
    let b64 = raw["content"]
        .as_str()
        .ok_or_else(|| "File content is unavailable.".to_string())?;
    let cleaned: String = b64.chars().filter(|c| !c.is_whitespace()).collect();
    use base64::Engine as _;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(cleaned)
        .map_err(|e| format!("Failed to decode file content: {e}"))?;
    let text = String::from_utf8_lossy(&bytes);
    let all_lines: Vec<String> = text.lines().map(String::from).collect();
    let resp = slice_cached_lines(&all_lines, start_line, end_line);

    if let Ok(mut guard) = file_lines_cache().lock() {
        if guard.len() >= FILE_LINES_CACHE_MAX_ENTRIES {
            guard.retain(|_, (ts, _)| ts.elapsed() < FILE_LINES_CACHE_TTL);
            if guard.len() >= FILE_LINES_CACHE_MAX_ENTRIES {
                if let Some(oldest_key) = guard
                    .iter()
                    .min_by_key(|(_, (ts, _))| *ts)
                    .map(|(k, _)| k.clone())
                {
                    guard.remove(&oldest_key);
                }
            }
        }
        guard.insert(cache_key, (Instant::now(), all_lines));
    }

    serde_json::to_value(resp).map_err(|e| format!("Failed to serialize lines: {e}"))
}

pub async fn submit_review(
    repo_path: String,
    account_id: Option<String>,
    number: u64,
    event: String,
    body: Option<String>,
) -> Result<Value, String> {
    let event = match event.as_str() {
        "APPROVE" | "REQUEST_CHANGES" | "COMMENT" => event,
        _ => return Err("Invalid review event.".into()),
    };
    let trimmed = body.as_deref().unwrap_or("").trim();
    if event == "REQUEST_CHANGES" && trimmed.is_empty() {
        return Err("A review comment is required when requesting changes.".into());
    }
    let t = resolve_target_async(repo_path, account_id).await?;
    let mut payload = json!({ "event": event });
    if !trimmed.is_empty() {
        payload["body"] = json!(trimmed);
    }
    let res = gh_send(
        t.post(&format!("/pulls/{number}/reviews"))
            .json(&payload),
    )
    .await?;
    Ok(json!({
        "id": res["id"].as_u64().unwrap_or(0),
        "state": s(&res, "state"),
    }))
}

pub async fn create(
    repo_path: String,
    account_id: Option<String>,
    title: String,
    body: Option<String>,
    head: String,
    base: String,
    draft: bool,
) -> Result<Value, String> {
    let title = title.trim();
    if title.is_empty() {
        return Err("Pull request title is required.".into());
    }
    let head = head.trim();
    if head.is_empty() {
        return Err("Source (head) branch is required.".into());
    }
    let base = base.trim();
    if base.is_empty() {
        return Err("Target (base) branch is required.".into());
    }
    if head == base {
        return Err("Source and target branches must be different.".into());
    }
    let t = resolve_target_async(repo_path, account_id).await?;
    let mut payload = json!({
        "title": title,
        "head": head,
        "base": base,
        "draft": draft,
    });
    if let Some(b) = body.as_deref().map(str::trim).filter(|x| !x.is_empty()) {
        payload["body"] = json!(b);
    }
    let res = gh_send(t.post("/pulls").json(&payload)).await?;
    Ok(summarize_pr(&res))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::github::shared_http_client;
    use std::process::Command;
    use crate::store::{AppStateData, GitHubAccount};
    use std::sync::{Arc, Mutex, OnceLock};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    pub(super) mod mock_store {
        use crate::store::AppStateData;
        use std::collections::HashMap;
        use std::sync::{Mutex, OnceLock};

        #[derive(Default)]
        pub struct MockStoreState {
            pub state: Option<Result<AppStateData, String>>,
            pub tokens: HashMap<String, Result<String, String>>,
        }

        pub fn store() -> &'static Mutex<MockStoreState> {
            static STORE: OnceLock<Mutex<MockStoreState>> = OnceLock::new();
            STORE.get_or_init(|| Mutex::new(MockStoreState::default()))
        }

        pub fn set_state(res: Result<AppStateData, String>) {
            store().lock().unwrap().state = Some(res);
        }

        pub fn set_token(id: &str, res: Result<String, String>) {
            store().lock().unwrap().tokens.insert(id.to_string(), res);
        }

        pub fn clear() {
            let mut s = store().lock().unwrap();
            s.state = None;
            s.tokens.clear();
        }

        pub fn load_state() -> Result<AppStateData, String> {
            store()
                .lock()
                .unwrap()
                .state
                .clone()
                .unwrap_or_else(|| Ok(AppStateData::default()))
        }

        pub fn get_token(account_id: &str) -> Result<String, String> {
            store()
                .lock()
                .unwrap()
                .tokens
                .get(account_id)
                .cloned()
                .unwrap_or_else(|| Err(format!("No token for {account_id}")))
        }
    }

    fn test_guard() -> &'static tokio::sync::Mutex<()> {
        static LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
        LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
    }

    fn make_account(id: &str, host: &str) -> GitHubAccount {
        GitHubAccount {
            id: id.to_string(),
            login: "octocat".to_string(),
            name: "Octocat".to_string(),
            email: "octo@example.com".to_string(),
            avatar_url: String::new(),
            host: host.to_string(),
            auth_method: "pat".to_string(),
            ssh_key_path: None,
            created_at: "2024-01-01T00:00:00Z".to_string(),
        }
    }

    fn create_temp_git_repo(remote_name: Option<&str>, remote_url: Option<&str>) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("git_studio_pulls_test_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let status = Command::new("git")
            .current_dir(&dir)
            .args(["init", "-q"])
            .status()
            .unwrap();
        assert!(status.success());
        if let (Some(name), Some(url)) = (remote_name, remote_url) {
            let st = Command::new("git")
                .current_dir(&dir)
                .args(["remote", "add", name, url])
                .status()
                .unwrap();
            assert!(st.success());
        }
        dir
    }

    async fn spawn_mock_server<F>(handler: F) -> (u16, tokio::task::JoinHandle<()>)
    where
        F: Fn(String, String, String) -> (u16, String) + Send + Sync + 'static,
    {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let handler = Arc::new(handler);
        let handle = tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    break;
                };
                let handler = handler.clone();
                tokio::spawn(async move {
                    let mut buf = Vec::new();
                    let mut tmp = [0u8; 4096];
                    let header_end;
                    loop {
                        let n = match socket.read(&mut tmp).await {
                            Ok(0) | Err(_) => return,
                            Ok(n) => n,
                        };
                        buf.extend_from_slice(&tmp[..n]);
                        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                            header_end = pos + 4;
                            break;
                        }
                    }
                    let header_str = String::from_utf8_lossy(&buf[..header_end]).to_string();
                    let mut lines = header_str.lines();
                    let req_line = lines.next().unwrap_or("");
                    let mut parts = req_line.split_whitespace();
                    let method = parts.next().unwrap_or("GET").to_string();
                    let path = parts.next().unwrap_or("/").to_string();
                    let mut content_len = 0usize;
                    for line in lines {
                        if let Some((k, v)) = line.split_once(':') {
                            if k.eq_ignore_ascii_case("content-length") {
                                content_len = v.trim().parse().unwrap_or(0);
                            }
                        }
                    }
                    while buf.len() < header_end + content_len {
                        let n = match socket.read(&mut tmp).await {
                            Ok(0) | Err(_) => break,
                            Ok(n) => n,
                        };
                        buf.extend_from_slice(&tmp[..n]);
                    }
                    let body = String::from_utf8_lossy(&buf[header_end..]).to_string();
                    let (status, resp_body) = handler(method, path, body);
                    let reason = match status {
                        200 => "OK",
                        201 => "Created",
                        204 => "No Content",
                        404 => "Not Found",
                        422 => "Unprocessable Entity",
                        _ => "Error",
                    };
                    let resp = format!(
                        "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        resp_body.len(),
                        resp_body
                    );
                    let _ = socket.write_all(resp.as_bytes()).await;
                    let _ = socket.shutdown().await;
                });
            }
        });
        (port, handle)
    }

    fn setup_mock_repo_and_store(port: u16) -> (std::path::PathBuf, String) {
        let host = format!("mock.{port}.local");
        let dir = create_temp_git_repo(Some("origin"), Some(&format!("https://{host}/octo/repo.git")));
        let mut state = AppStateData::default();
        state.accounts.push(make_account("acc1", &host));
        state.default_account_id = Some("acc1".to_string());
        mock_store::set_state(Ok(state));
        mock_store::set_token("acc1", Ok("tok_123".to_string()));
        (dir, host)
    }

    #[test]
    fn parses_remote_urls() {
        let exp = Some(("github.com".to_string(), "o".to_string(), "r".to_string()));
        assert_eq!(parse_remote("https://github.com/o/r.git"), exp);
        assert_eq!(parse_remote("git@github.com:o/r.git"), exp);
        assert_eq!(parse_remote("ssh://git@github.com/o/r"), exp);
        assert_eq!(parse_remote("https://user:tok@github.com/o/r"), exp);
        assert_eq!(parse_remote("https://github.com:443/o/r.git"), exp);
        assert_eq!(parse_remote("/local/path"), None);
        assert_eq!(parse_remote("https://github.com/o/r/extra"), None);
        assert_eq!(parse_remote("https://github.com//r"), None);
        assert_eq!(parse_remote("https://github.com/o/"), None);
    }

    #[test]
    fn helper_functions_cover_all_branches() {
        assert_eq!(user_of(&json!({"user": {"login": "a", "avatar_url": "u"}})), ("a".into(), "u".into()));
        assert_eq!(user_of(&json!({"author": {"login": "b"}})), ("b".into(), "".into()));
        assert_eq!(user_of(&json!({})), ("ghost".into(), "".into()));

        let pr = summarize_pr(&json!({
            "number": 1,
            "title": "T",
            "state": "closed",
            "merged": true,
            "labels": [{"name": "bug", "color": "f00"}]
        }));
        assert_eq!(pr["merged"], true);
        assert_eq!(pr["labels"][0]["name"], "bug");

        assert_eq!(check_state_from_run(&json!({"status": "in_progress"})), "pending");
        assert_eq!(check_state_from_run(&json!({"status": "completed", "conclusion": "success"})), "success");
        assert_eq!(check_state_from_run(&json!({"status": "completed", "conclusion": "neutral"})), "skipped");
        assert_eq!(check_state_from_run(&json!({"status": "completed", "conclusion": "skipped"})), "skipped");
        assert_eq!(check_state_from_run(&json!({"status": "completed", "conclusion": "failure"})), "failure");

        assert_eq!(
            duration_secs(&json!({"started_at": "2024-01-01T00:00:00Z", "completed_at": "2024-01-01T00:01:30Z"})),
            Some(90)
        );
        assert_eq!(
            duration_secs(&json!({"started_at": "2024-01-01T00:02:00Z", "completed_at": "2024-01-01T00:01:00Z"})),
            Some(0)
        );
        assert_eq!(duration_secs(&json!({"started_at": "bad"})), None);
        assert_eq!(duration_secs(&json!({})), None);
    }

    #[tokio::test]
    async fn resolve_target_covers_remote_and_account_selection() {
        let _g = test_guard().lock().await;
        mock_store::clear();

        // Non-git dir -> no remote
        let non_git = std::env::temp_dir().join(format!("git_studio_nongit_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&non_git).unwrap();
        assert!(resolve_target(non_git.to_str().unwrap(), None).is_err());
        let _ = std::fs::remove_dir_all(&non_git);

        // Fallback to non-origin remote (upstream)
        let dir = create_temp_git_repo(Some("upstream"), Some("https://github.com/octo/demo.git"));

        // load_state error
        mock_store::set_state(Err("state err".into()));
        assert_eq!(resolve_target(dir.to_str().unwrap(), None).err().unwrap(), "state err");

        // No account for host
        mock_store::set_state(Ok(AppStateData::default()));
        assert!(resolve_target(dir.to_str().unwrap(), None).err().unwrap().contains("No GitHub account"));

        // Account selection: explicit, default, fallback first matching host
        let mut state = AppStateData::default();
        state.accounts.push(make_account("a1", "github.com"));
        state.accounts.push(make_account("a2", "github.com"));
        state.default_account_id = Some("a2".to_string());
        mock_store::set_state(Ok(state.clone()));
        mock_store::set_token("a1", Ok("tok1".into()));
        mock_store::set_token("a2", Ok("tok2".into()));

        let t1 = resolve_target(dir.to_str().unwrap(), Some("a1".into())).unwrap();
        assert_eq!(t1.token, "tok1");
        let t2 = resolve_target(dir.to_str().unwrap(), None).unwrap();
        assert_eq!(t2.token, "tok2");

        // Fallback to first matching host when default_account_id is None
        state.default_account_id = None;
        mock_store::set_state(Ok(state));
        let t3 = resolve_target(dir.to_str().unwrap(), Some("nonexistent".into())).unwrap();
        assert_eq!(t3.token, "tok1");

        // Token error
        mock_store::set_token("a1", Err("keychain err".into()));
        assert_eq!(resolve_target(dir.to_str().unwrap(), Some("a1".into())).err().unwrap(), "keychain err");

        let _ = std::fs::remove_dir_all(&dir);
        mock_store::clear();
    }

    #[tokio::test]
    async fn gh_send_handles_errors_and_empty_body() {
        // Network error (closed port)
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let closed_port = listener.local_addr().unwrap().port();
        drop(listener);
        let req = shared_http_client().get(format!("http://127.0.0.1:{closed_port}/test"));
        assert!(gh_send(req).await.unwrap_err().contains("GitHub request failed"));

        let (port, handle) = spawn_mock_server(|_m, path, _b| match path.as_str() {
            "/json-err" => (422, r#"{"message":"Validation Failed"}"#.into()),
            "/text-err" => (500, "internal error".into()),
            "/empty-ok" => (204, String::new()),
            _ => (200, r#"{"ok":true}"#.into()),
        })
        .await;

        let e1 = gh_send(shared_http_client().get(format!("http://127.0.0.1:{port}/json-err")))
            .await
            .unwrap_err();
        assert!(e1.contains("Validation Failed"));

        let e2 = gh_send(shared_http_client().get(format!("http://127.0.0.1:{port}/text-err")))
            .await
            .unwrap_err();
        assert!(e2.contains("internal error"));

        let v = gh_send(shared_http_client().get(format!("http://127.0.0.1:{port}/empty-ok")))
            .await
            .unwrap();
        assert_eq!(v, Value::Null);

        handle.abort();
    }

    #[tokio::test]
    async fn list_detail_comments_files_and_mutations() {
        let _g = test_guard().lock().await;
        mock_store::clear();

        let pr_calls = Arc::new(Mutex::new(0u32));
        let pr_calls_srv = pr_calls.clone();

        let (port, handle) = spawn_mock_server(move |method, path, _body| {
            if method == "GET" && path.starts_with("/repos/octo/repo/pulls?") {
                return (
                    200,
                    json!([{
                        "number": 42,
                        "title": "Fix bug",
                        "state": "open",
                        "draft": false,
                        "user": {"login": "dev", "avatar_url": "https://a"},
                        "head": {"ref": "feat", "sha": "abc123", "repo": {"full_name": "octo/repo"}},
                        "base": {"ref": "main"},
                        "html_url": "https://example/42"
                    }])
                    .to_string(),
                );
            }
            if method == "GET" && path == "/repos/octo/repo/pulls/42" {
                let mut c = pr_calls_srv.lock().unwrap();
                *c += 1;
                let mergeable = if *c == 1 { Value::Null } else { json!(true) };
                return (
                    200,
                    json!({
                        "number": 42,
                        "title": "Fix bug",
                        "state": "open",
                        "mergeable": mergeable,
                        "mergeable_state": "clean",
                        "body": "PR body",
                        "additions": 10,
                        "deletions": 2,
                        "changed_files": 1,
                        "commits": 1,
                        "head": {"ref": "feat", "sha": "abc123"},
                        "base": {"ref": "main"}
                    })
                    .to_string(),
                );
            }
            if method == "GET" && path == "/repos/octo/repo" {
                return (
                    200,
                    json!({
                        "allow_merge_commit": true,
                        "allow_squash_merge": false,
                        "allow_rebase_merge": true,
                        "permissions": {"push": true}
                    })
                    .to_string(),
                );
            }
            if method == "GET" && path.starts_with("/repos/octo/repo/issues/42/comments") {
                return (
                    200,
                    json!([{
                        "id": 1, "user": {"login": "u1"}, "body": "hi",
                        "created_at": "2024-01-01T00:00:02Z", "html_url": "https://c1"
                    }])
                    .to_string(),
                );
            }
            if method == "GET" && path.starts_with("/repos/octo/repo/pulls/42/reviews") {
                return (
                    200,
                    json!([
                        {"id": 2, "state": "PENDING", "body": "draft"},
                        {"id": 3, "state": "COMMENTED", "body": "   "},
                        {"id": 4, "state": "APPROVED", "body": "lgtm", "user": {"login": "rev"}, "submitted_at": "2024-01-01T00:00:01Z"}
                    ])
                    .to_string(),
                );
            }
            if method == "GET" && path.starts_with("/repos/octo/repo/pulls/42/comments") {
                return (
                    200,
                    json!([{
                        "id": 5, "user": {"login": "u2"}, "body": "nit",
                        "created_at": "2024-01-01T00:00:03Z", "path": "a.rs", "original_line": 12, "diff_hunk": "@@"
                    }])
                    .to_string(),
                );
            }
            if method == "GET" && path.starts_with("/repos/octo/repo/pulls/42/files") {
                return (
                    200,
                    json!([{
                        "filename": "a.rs", "previous_filename": "old.rs", "status": "renamed",
                        "additions": 3, "deletions": 1, "changes": 4, "patch": "+hi"
                    }])
                    .to_string(),
                );
            }
            if method == "PUT" && path == "/repos/octo/repo/pulls/42/merge" {
                return (200, json!({"merged": true, "message": "Merged"}).to_string());
            }
            if method == "PATCH" && path == "/repos/octo/repo/pulls/42" {
                return (200, json!({"state": "closed"}).to_string());
            }
            if method == "POST" && path == "/repos/octo/repo/issues/42/comments" {
                return (201, json!({"id": 99}).to_string());
            }
            if method == "POST" && path == "/repos/octo/repo/pulls/42/reviews" {
                return (200, json!({"id": 77, "state": "APPROVED"}).to_string());
            }
            if method == "POST" && path == "/repos/octo/repo/pulls" {
                return (201, json!({"number": 43, "title": "New PR", "state": "open"}).to_string());
            }
            (404, r#"{"message":"not found"}"#.into())
        })
        .await;

        let (dir, _host) = setup_mock_repo_and_store(port);
        let rp = dir.to_str().unwrap().to_string();

        // list (open, closed, all, default)
        let l1 = list(rp.clone(), None, "open".into()).await.unwrap();
        assert_eq!(l1["pulls"].as_array().unwrap().len(), 1);
        let _ = list(rp.clone(), None, "closed".into()).await.unwrap();
        let _ = list(rp.clone(), None, "all".into()).await.unwrap();
        let _ = list(rp.clone(), None, "other".into()).await.unwrap();

        // detail (triggers 1.5s retry because first response has mergeable: null)
        let d = detail(rp.clone(), None, 42).await.unwrap();
        assert_eq!(d["mergeable"], true);
        assert_eq!(d["allowedMethods"]["squash"], false);
        assert_eq!(d["canMerge"], true);

        // comments
        let c = comments(rp.clone(), None, 42).await.unwrap();
        let arr = c.as_array().unwrap();
        assert_eq!(arr.len(), 3);
        assert_eq!(arr[0]["kind"], "review");
        assert_eq!(arr[1]["kind"], "comment");
        assert_eq!(arr[2]["kind"], "inline");
        assert_eq!(arr[2]["line"], 12);

        // files
        let f = files(rp.clone(), None, 42).await.unwrap();
        assert_eq!(f[0]["filename"], "a.rs");

        // merge
        let m1 = merge(
            rp.clone(),
            None,
            42,
            "squash".into(),
            Some("Title".into()),
            Some("Msg".into()),
            Some("abc".into()),
        )
        .await
        .unwrap();
        assert_eq!(m1["merged"], true);
        let _ = merge(rp.clone(), None, 42, "rebase".into(), None, None, None).await.unwrap();
        let _ = merge(rp.clone(), None, 42, "unknown".into(), None, None, None).await.unwrap();

        // set_state
        set_state(rp.clone(), None, 42, "closed".into()).await.unwrap();
        set_state(rp.clone(), None, 42, "open".into()).await.unwrap();

        // add_comment
        assert!(add_comment(rp.clone(), None, 42, "   ".into()).await.is_err());
        add_comment(rp.clone(), None, 42, "Nice work".into()).await.unwrap();

        // submit_review
        assert!(submit_review(rp.clone(), None, 42, "BAD".into(), None).await.is_err());
        assert!(submit_review(rp.clone(), None, 42, "REQUEST_CHANGES".into(), Some(" ".into())).await.is_err());
        let r1 = submit_review(rp.clone(), None, 42, "APPROVE".into(), None).await.unwrap();
        assert_eq!(r1["id"], 77);
        let _ = submit_review(rp.clone(), None, 42, "COMMENT".into(), Some("note".into())).await.unwrap();

        // create
        assert!(create(rp.clone(), None, " ".into(), None, "h".into(), "b".into(), false).await.is_err());
        assert!(create(rp.clone(), None, "t".into(), None, " ".into(), "b".into(), false).await.is_err());
        assert!(create(rp.clone(), None, "t".into(), None, "h".into(), " ".into(), false).await.is_err());
        assert!(create(rp.clone(), None, "t".into(), None, "main".into(), "main".into(), false).await.is_err());
        let cr = create(rp.clone(), None, "New PR".into(), Some("desc".into()), "feat".into(), "main".into(), true)
            .await
            .unwrap();
        assert_eq!(cr["number"], 43);

        handle.abort();
        let _ = std::fs::remove_dir_all(&dir);
        mock_store::clear();
    }

    #[tokio::test]
    async fn checks_branch_status_and_rerun_checks() {
        let _g = test_guard().lock().await;
        mock_store::clear();

        let mode = Arc::new(Mutex::new("all_ok".to_string()));
        let mode_srv = mode.clone();

        let (port, handle) = spawn_mock_server(move |method, path, _body| {
            let m = mode_srv.lock().unwrap().clone();
            if method == "GET" && path.starts_with("/repos/octo/repo/pulls?state=open&head=") {
                if m == "no_pr" {
                    return (200, "[]".into());
                }
                return (
                    200,
                    json!([{"number": 7, "title": "Branch PR", "state": "open", "head": {"sha": "sha1"}}]).to_string(),
                );
            }
            if method == "GET" && path.contains("/check-runs") {
                if m == "both_err" {
                    return (500, r#"{"message":"boom"}"#.into());
                }
                if m == "empty" {
                    return (200, json!({"check_runs": []}).to_string());
                }
                if m == "pending" {
                    return (
                        200,
                        json!({"check_runs": [{"name": "build", "status": "queued", "app": {"name": "CI"}}]}).to_string(),
                    );
                }
                return (
                    200,
                    json!({"check_runs": [
                        {
                            "name": "test", "status": "completed", "conclusion": "success",
                            "check_suite": {"id": 100},
                            "output": {"title": "ok", "summary": "all passed"},
                            "app": {"name": "GitHub Actions"},
                            "details_url": "https://d",
                            "started_at": "2024-01-01T00:00:00Z",
                            "completed_at": "2024-01-01T00:00:10Z"
                        },
                        {
                            "name": "lint", "status": "completed", "conclusion": "failure",
                            "output": {"text": "failed"},
                            "html_url": "https://h"
                        }
                    ]})
                    .to_string(),
                );
            }
            if method == "GET" && path.ends_with("/status") {
                if m == "both_err" {
                    return (500, r#"{"message":"boom2"}"#.into());
                }
                if m == "empty" || m == "pending" {
                    return (200, json!({"statuses": []}).to_string());
                }
                if m == "success_only" {
                    return (
                        200,
                        json!({"statuses": [{"context": "ci", "state": "success", "description": "ok"}]}).to_string(),
                    );
                }
                return (
                    200,
                    json!({"statuses": [
                        {"context": "s1", "state": "success"},
                        {"context": "s2", "state": "pending"},
                        {"context": "s3", "state": "error"}
                    ]})
                    .to_string(),
                );
            }
            if method == "GET" && path.contains("/actions/runs") {
                if m == "rerun_none" {
                    return (200, json!({"workflow_runs": []}).to_string());
                }
                if m == "rerun_many_failed" {
                    let runs: Vec<Value> = (1..=10)
                        .map(|i| json!({"id": i, "check_suite_id": 100 + i, "name": "CI", "status": "completed", "conclusion": "failure"}))
                        .collect();
                    return (200, json!({"workflow_runs": runs}).to_string());
                }
                if m == "rerun_all_passed" {
                    return (
                        200,
                        json!({"workflow_runs": [{"id": 50, "status": "completed", "conclusion": "success"}]}).to_string(),
                    );
                }
                return (
                    200,
                    json!({"workflow_runs": [{"id": 500, "check_suite_id": 100, "name": "Workflow CI"}]}).to_string(),
                );
            }
            if method == "POST" && path.contains("/rerun-failed-jobs") {
                if path.contains("/runs/1/") || path.contains("/runs/10/") {
                    return (500, r#"{"message":"rerun fail"}"#.into());
                }
                return (201, "{}".into());
            }
            if method == "POST" && path.contains("/rerun") {
                if m == "rerun_all_fail" {
                    return (500, r#"{"message":"all fail"}"#.into());
                }
                return (201, "{}".into());
            }
            (404, r#"{"message":"not found"}"#.into())
        })
        .await;

        let (dir, _host) = setup_mock_repo_and_store(port);
        let rp = dir.to_str().unwrap().to_string();

        // checks: failure overall (has check_runs + statuses + workflow_runs)
        let c1 = checks(rp.clone(), None, "sha1".into()).await.unwrap();
        assert_eq!(c1["overall"], "failure");
        assert_eq!(c1["items"][0]["group"], "Workflow CI");
        assert_eq!(c1["items"][0]["runId"], 500);

        // checks: empty -> none
        *mode.lock().unwrap() = "empty".into();
        let c2 = checks(rp.clone(), None, "sha1".into()).await.unwrap();
        assert_eq!(c2["overall"], "none");

        // checks: pending -> pending
        *mode.lock().unwrap() = "pending".into();
        let c3 = checks(rp.clone(), None, "sha1".into()).await.unwrap();
        assert_eq!(c3["overall"], "pending");

        // checks: both_err -> Err
        *mode.lock().unwrap() = "both_err".into();
        assert!(checks(rp.clone(), None, "sha1".into()).await.is_err());

        // checks: success overall
        let t = resolve_target(dir.to_str().unwrap(), None).unwrap();
        *mode.lock().unwrap() = "success_only".into();
        // check-runs returns failure in default branch, so let's test via a quick check:
        // Wait: in "success_only", check-runs returns lint failure; let's verify branch_status!
        let bs = branch_status(rp.clone(), None, "feat".into()).await.unwrap();
        assert_eq!(bs["pr"]["number"], 7);

        *mode.lock().unwrap() = "no_pr".into();
        let bs_none = branch_status(rp.clone(), None, "feat".into()).await.unwrap();
        assert_eq!(bs_none, Value::Null);

        // rerun_checks: 10 failed runs (exercises >= 8 throttle + errors in both loops)
        *mode.lock().unwrap() = "rerun_many_failed".into();
        let cnt = rerun_checks(rp.clone(), None, "sha1".into()).await.unwrap();
        assert_eq!(cnt, 8);

        // rerun_checks: all passed -> rerun
        *mode.lock().unwrap() = "rerun_all_passed".into();
        let cnt2 = rerun_checks(rp.clone(), None, "sha1".into()).await.unwrap();
        assert_eq!(cnt2, 1);

        // rerun_checks: none finished -> Err
        *mode.lock().unwrap() = "rerun_none".into();
        assert!(rerun_checks(rp.clone(), None, "sha1".into()).await.is_err());

        // checks: overall == "success" with dedicated mock
        let (p2, h2) = spawn_mock_server(|_m, path, _b| {
            if path.contains("/check-runs") {
                return (200, json!({"check_runs": [{"name": "ok", "status": "completed", "conclusion": "success"}]}).to_string());
            }
            if path.ends_with("/status") {
                return (200, json!({"statuses": []}).to_string());
            }
            (200, json!({"workflow_runs": []}).to_string())
        })
        .await;
        let t_ok = Target {
            base: format!("http://127.0.0.1:{p2}"),
            owner: "octo".into(),
            repo: "repo".into(),
            token: "tok".into(),
            host: "github.com".into(),
        };
        let c_ok = checks_with_target(&t_ok, "sha1").await.unwrap();
        assert_eq!(c_ok["overall"], "success");
        assert_eq!(t.host, format!("mock.{port}.local"));

        h2.abort();
        handle.abort();
        let _ = std::fs::remove_dir_all(&dir);
        mock_store::clear();
    }

    #[test]
    fn truncate_utf8_respects_char_boundaries() {
        assert_eq!(truncate_utf8("hello", 10), ("hello", false));
        assert_eq!(truncate_utf8("hello", 5), ("hello", false));
        assert_eq!(truncate_utf8("hello", 3), ("hel", true));
        // Multi-byte UTF-8: 'é' is 2 bytes, '🦀' is 4 bytes
        assert_eq!(truncate_utf8("aé🦀", 2), ("a", true));
        assert_eq!(truncate_utf8("aé🦀", 3), ("aé", true));
        assert_eq!(truncate_utf8("aé🦀", 6), ("aé", true));
        assert_eq!(truncate_utf8("aé🦀", 7), ("aé🦀", false));
    }

    #[tokio::test]
    async fn caches_repo_info_and_file_lines_and_truncates_large_patches() {
        let _g = test_guard().lock().await;
        mock_store::clear();

        let repo_calls = Arc::new(Mutex::new(0u32));
        let repo_calls_srv = repo_calls.clone();
        let contents_calls = Arc::new(Mutex::new(0u32));
        let contents_calls_srv = contents_calls.clone();
        let huge_patch = "a".repeat(MAX_PATCH_BYTES + 1024);

        let (port, handle) = spawn_mock_server(move |method, path, _body| {
            if method == "GET" && path == "/repos/octo/repo/pulls/99" {
                return (
                    200,
                    json!({
                        "number": 99,
                        "title": "Perf",
                        "state": "open",
                        "mergeable": true,
                        "mergeable_state": "clean",
                        "head": {"ref": "feat", "sha": "abc"},
                        "base": {"ref": "main"}
                    })
                    .to_string(),
                );
            }
            if method == "GET" && path == "/repos/octo/repo" {
                *repo_calls_srv.lock().unwrap() += 1;
                return (
                    200,
                    json!({
                        "allow_merge_commit": true,
                        "allow_squash_merge": true,
                        "allow_rebase_merge": false,
                        "permissions": {"push": true}
                    })
                    .to_string(),
                );
            }
            if method == "GET" && path.starts_with("/repos/octo/repo/pulls/99/files") {
                return (
                    200,
                    json!([
                        {"filename": "small.rs", "status": "modified", "patch": "+ok"},
                        {"filename": "huge.lock", "status": "modified", "patch": huge_patch}
                    ])
                    .to_string(),
                );
            }
            if method == "GET" && path.starts_with("/repos/octo/repo/contents/src/lib.rs") {
                *contents_calls_srv.lock().unwrap() += 1;
                use base64::Engine as _;
                let encoded = base64::engine::general_purpose::STANDARD
                    .encode("line1\nline2\nline3\nline4\n");
                return (200, json!({"content": encoded}).to_string());
            }
            (404, r#"{"message":"not found"}"#.into())
        })
        .await;

        let (dir, _host) = setup_mock_repo_and_store(port);
        let rp = dir.to_str().unwrap().to_string();

        // detail called twice -> GET /repos/octo/repo only called once
        let d1 = detail(rp.clone(), None, 99).await.unwrap();
        let d2 = detail(rp.clone(), None, 99).await.unwrap();
        assert_eq!(d1["allowedMethods"]["rebase"], false);
        assert_eq!(d2["allowedMethods"]["rebase"], false);
        assert_eq!(*repo_calls.lock().unwrap(), 1);

        // files truncates >200KB patch and sets patchTruncated: true
        let f = files(rp.clone(), None, 99).await.unwrap();
        assert_eq!(f[0]["patch"], "+ok");
        assert!(f[0].get("patchTruncated").is_none());
        assert_eq!(f[1]["patch"].as_str().unwrap().len(), MAX_PATCH_BYTES);
        assert_eq!(f[1]["patchTruncated"], true);

        // file_lines called twice for different ranges -> /contents only called once
        let fl1 = file_lines(rp.clone(), None, "src/lib.rs".into(), "sha1".into(), 1, 2)
            .await
            .unwrap();
        let fl2 = file_lines(rp.clone(), None, "src/lib.rs".into(), "sha1".into(), 3, 4)
            .await
            .unwrap();
        assert_eq!(fl1["lines"], json!(["line1", "line2"]));
        assert_eq!(fl2["lines"], json!(["line3", "line4"]));
        assert_eq!(*contents_calls.lock().unwrap(), 1);

        handle.abort();
        let _ = std::fs::remove_dir_all(&dir);
        mock_store::clear();
    }
}
