use super::client::{gh_send, resolve_target_async, s, summarize_pr, Target};
use serde_json::{json, Value};

pub(super) fn check_state_from_run(run: &Value) -> &'static str {
    if run.get("status").and_then(|x| x.as_str()) != Some("completed") {
        return "pending";
    }
    match run.get("conclusion").and_then(|x| x.as_str()).unwrap_or("") {
        "success" => "success",
        "neutral" | "skipped" => "skipped",
        _ => "failure",
    }
}

pub(super) fn duration_secs(r: &Value) -> Option<i64> {
    let a = chrono::DateTime::parse_from_rfc3339(r["started_at"].as_str()?).ok()?;
    let b = chrono::DateTime::parse_from_rfc3339(r["completed_at"].as_str()?).ok()?;
    Some((b - a).num_seconds().max(0))
}

pub(super) async fn checks_with_target(t: &Target, head_sha: &str) -> Result<Value, String> {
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
