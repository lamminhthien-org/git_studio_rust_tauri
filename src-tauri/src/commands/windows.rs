use crate::external;
use tauri::Manager;

pub(crate) fn percent_encode_component(input: &str) -> String {
    url::form_urlencoded::byte_serialize(input.as_bytes())
        .map(|chunk| match chunk {
            "+" => "%20",
            "%7E" => "~",
            other => other,
        })
        .collect()
}

pub(crate) fn build_pr_window_spec(
    repo_path: &str,
    repo_name: Option<String>,
    pr_number: Option<u64>,
) -> (String, String) {
    let encoded_repo = percent_encode_component(repo_path);
    let mut query = format!("index.html?window=pr&repoPath={}", encoded_repo);
    let subject = match pr_number {
        Some(num) => {
            query.push_str(&format!("&prNumber={}", num));
            format!("Pull Request #{}", num)
        }
        None => "Pull Requests".to_string(),
    };
    let title = repo_name
        .filter(|s| !s.trim().is_empty())
        .map(|s| format!("{} — {}", s, subject))
        .unwrap_or(subject);
    (query, title)
}

fn open_webview_window(
    app: &tauri::AppHandle,
    label_prefix: &str,
    query: String,
    title: String,
    inner_size: (f64, f64),
    min_inner_size: (f64, f64),
) -> Result<(), String> {
    let ts = chrono::Utc::now().timestamp_millis();
    let label = format!("{label_prefix}-{ts}");

    tauri::WebviewWindowBuilder::new(app, label, tauri::WebviewUrl::App(query.into()))
        .title(title)
        .inner_size(inner_size.0, inner_size.1)
        .min_inner_size(min_inner_size.0, min_inner_size.1)
        .resizable(true)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn open_pr_window(
    app: tauri::AppHandle,
    repo_path: String,
    repo_name: Option<String>,
    pr_number: Option<u64>,
) -> Result<(), String> {
    let (query, title) = build_pr_window_spec(&repo_path, repo_name, pr_number);
    open_webview_window(&app, "pr", query, title, (980.0, 760.0), (640.0, 480.0))
}

pub(crate) fn build_repo_window_spec(repo_id: &str, repo_name: Option<String>) -> (String, String) {
    let encoded_repo_id = percent_encode_component(repo_id);
    let query = format!("index.html?window=repo&repoId={}", encoded_repo_id);
    let title = repo_name
        .filter(|s| !s.trim().is_empty())
        .map(|s| format!("{} — Git Studio", s))
        .unwrap_or_else(|| "Git Studio".to_string());
    (query, title)
}

#[tauri::command]
pub async fn open_repo_window(
    app: tauri::AppHandle,
    repo_id: String,
    repo_name: Option<String>,
) -> Result<(), String> {
    let (query, title) = build_repo_window_spec(&repo_id, repo_name);
    open_webview_window(&app, "repo", query, title, (1200.0, 800.0), (800.0, 560.0))
}

#[tauri::command]
pub async fn open_explore_window(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("explore") {
        let _ = win.set_focus();
        return Ok(());
    }
    tauri::WebviewWindowBuilder::new(
        &app,
        "explore",
        tauri::WebviewUrl::App("index.html?window=explore".into()),
    )
    .title("Explore GitHub Repositories")
    .inner_size(1100.0, 760.0)
    .min_inner_size(720.0, 520.0)
    .resizable(true)
    .build()
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn open_external(app: String, repo_path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || match app.as_str() {
        "vscode" => external::open_in_vscode(&repo_path),
        "vsrustium" => external::open_in_vsrustium(&repo_path),
        "rscode" => external::open_in_editor(&repo_path, Some("rscode"), "RSCode"),
        "cursor" => external::open_in_editor(&repo_path, Some("cursor"), "Cursor"),
        "antigravity" => external::open_in_editor(&repo_path, Some("antigravity"), "Antigravity"),
        "zed" => external::open_in_editor(&repo_path, Some("zed"), "Zed"),
        "windsurf" => external::open_in_editor(&repo_path, Some("windsurf"), "Windsurf"),
        "sublime" => external::open_in_editor(&repo_path, Some("subl"), "Sublime Text"),
        "xcode" => external::open_in_editor(&repo_path, Some("xed"), "Xcode"),
        "orca" => external::open_in_editor(&repo_path, Some("orca"), "Orca"),
        "ghostty" => external::open_in_ghostty(&repo_path),
        "terminal" => external::open_in_terminal(&repo_path),
        "iterm2" => external::open_in_editor(&repo_path, None, "iTerm"),
        "warp" => external::open_in_editor(&repo_path, None, "Warp"),
        "alacritty" => external::open_in_editor(&repo_path, None, "Alacritty"),
        "kitty" => external::open_in_editor(&repo_path, None, "kitty"),
        "finder" => external::open_in_finder(&repo_path),
        "github" => external::open_in_github(&repo_path),
        "github-actions" => external::open_in_github_path(&repo_path, "actions"),
        "github-deployments" => external::open_in_github_path(&repo_path, "deployments"),
        "github-issues" => external::open_in_github_path(&repo_path, "issues"),
        "github-pulls" => external::open_in_github_path(&repo_path, "pulls"),
        "github-releases" => external::open_in_github_path(&repo_path, "releases"),
        "github-packages" => external::open_in_github_path(&repo_path, "packages"),
        _ => Err(format!("Unsupported external app: {app}")),
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub fn reveal_in_finder(path: String) -> Result<(), String> {
    external::reveal_in_finder(&path)
}

#[tauri::command]
pub fn open_with_default_program(path: String) -> Result<(), String> {
    external::open_with_default_program(&path)
}

#[tauri::command]
pub fn open_in_gitk(repo_path: String, file_path: Option<String>) -> Result<(), String> {
    external::open_in_gitk(&repo_path, file_path.as_deref())
}

#[tauri::command]
pub fn open_in_external_editor(
    path: String,
    editor_path: Option<String>,
    args: Option<String>,
) -> Result<(), String> {
    external::open_in_external_editor(&path, editor_path.as_deref(), args.as_deref())
}

#[tauri::command]
pub fn show_logs_in_finder(app_handle: tauri::AppHandle) -> Result<(), String> {
    external::show_logs_in_finder(&app_handle)
}
