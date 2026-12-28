use super::client::{gh_send, resolve_target_async, s, summarize_pr};
use serde_json::{json, Value};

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
