use serde_json::{json, Value};
use std::time::Instant;

use super::checks::checks_with_target;
use super::client::{
    gh_send, repo_info_cache, resolve_target_async, s, summarize_pr, user_of,
    REPO_INFO_CACHE_MAX_ENTRIES, REPO_INFO_CACHE_TTL,
};

pub async fn list(
    repo_path: String,
    account_id: Option<String>,
    state: String,
) -> Result<Value, String> {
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

pub async fn detail(
    repo_path: String,
    account_id: Option<String>,
    number: u64,
) -> Result<Value, String> {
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
    obj.insert(
        "mergedBy".into(),
        json!(pr["merged_by"]["login"].as_str().unwrap_or("")),
    );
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

pub async fn comments(
    repo_path: String,
    account_id: Option<String>,
    number: u64,
) -> Result<Value, String> {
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

/// Open PR for a branch of this repository (if any) together with its CI state.
pub async fn branch_status(
    repo_path: String,
    account_id: Option<String>,
    branch: String,
) -> Result<Value, String> {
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
