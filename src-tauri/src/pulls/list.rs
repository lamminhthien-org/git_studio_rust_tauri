use super::client::{
    file_lines_cache, gh_send, repo_info_cache, resolve_target_async, s, slice_cached_lines,
    summarize_pr, truncate_utf8, user_of, FILE_LINES_CACHE_MAX_ENTRIES, FILE_LINES_CACHE_TTL,
    MAX_PATCH_BYTES, REPO_INFO_CACHE_MAX_ENTRIES, REPO_INFO_CACHE_TTL,
};
use serde_json::{json, Value};
use std::time::Instant;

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
