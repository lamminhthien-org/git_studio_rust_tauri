use crate::pulls;

#[tauri::command]
pub async fn pr_list(
    repo_path: String,
    account_id: Option<String>,
    state: String,
) -> Result<serde_json::Value, String> {
    pulls::list(repo_path, account_id, state).await
}

#[tauri::command]
pub async fn pr_detail(
    repo_path: String,
    account_id: Option<String>,
    number: u64,
) -> Result<serde_json::Value, String> {
    pulls::detail(repo_path, account_id, number).await
}

#[tauri::command]
pub async fn pr_comments(
    repo_path: String,
    account_id: Option<String>,
    number: u64,
) -> Result<serde_json::Value, String> {
    pulls::comments(repo_path, account_id, number).await
}

#[tauri::command]
pub async fn pr_checks(
    repo_path: String,
    account_id: Option<String>,
    sha: String,
) -> Result<serde_json::Value, String> {
    pulls::checks(repo_path, account_id, sha).await
}

#[tauri::command]
pub async fn pr_rerun_checks(
    repo_path: String,
    account_id: Option<String>,
    sha: String,
) -> Result<u32, String> {
    pulls::rerun_checks(repo_path, account_id, sha).await
}

#[tauri::command]
pub async fn pr_branch_status(
    repo_path: String,
    account_id: Option<String>,
    branch: String,
) -> Result<serde_json::Value, String> {
    pulls::branch_status(repo_path, account_id, branch).await
}

#[tauri::command]
pub async fn pr_merge(
    repo_path: String,
    account_id: Option<String>,
    number: u64,
    method: String,
    title: Option<String>,
    message: Option<String>,
    sha: Option<String>,
) -> Result<serde_json::Value, String> {
    pulls::merge(repo_path, account_id, number, method, title, message, sha).await
}

#[tauri::command]
pub async fn pr_set_state(
    repo_path: String,
    account_id: Option<String>,
    number: u64,
    state: String,
) -> Result<(), String> {
    pulls::set_state(repo_path, account_id, number, state).await
}

#[tauri::command]
pub async fn pr_add_comment(
    repo_path: String,
    account_id: Option<String>,
    number: u64,
    body: String,
) -> Result<(), String> {
    pulls::add_comment(repo_path, account_id, number, body).await
}

#[tauri::command]
pub async fn pr_files(
    repo_path: String,
    account_id: Option<String>,
    number: u64,
) -> Result<serde_json::Value, String> {
    pulls::files(repo_path, account_id, number).await
}

#[tauri::command]
pub async fn pr_file_lines(
    repo_path: String,
    account_id: Option<String>,
    file_path: String,
    ref_sha: String,
    start_line: usize,
    end_line: usize,
) -> Result<serde_json::Value, String> {
    pulls::file_lines(repo_path, account_id, file_path, ref_sha, start_line, end_line).await
}

#[tauri::command]
pub async fn pr_submit_review(
    repo_path: String,
    account_id: Option<String>,
    number: u64,
    event: String,
    body: Option<String>,
) -> Result<serde_json::Value, String> {
    pulls::submit_review(repo_path, account_id, number, event, body).await
}

#[tauri::command]
pub async fn pr_create(
    repo_path: String,
    account_id: Option<String>,
    title: String,
    body: Option<String>,
    head: String,
    base: String,
    draft: bool,
) -> Result<serde_json::Value, String> {
    pulls::create(repo_path, account_id, title, body, head, base, draft).await
}
