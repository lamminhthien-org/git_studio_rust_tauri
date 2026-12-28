use serde_json::{json, Value};
use std::time::Instant;

use super::client::{
    file_lines_cache, gh_send, resolve_target_async, s, slice_cached_lines, summarize_pr,
    truncate_utf8, FILE_LINES_CACHE_MAX_ENTRIES, FILE_LINES_CACHE_TTL, MAX_PATCH_BYTES,
};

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
