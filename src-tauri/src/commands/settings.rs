use crate::external;
use crate::git::{self, GlobalGitConfig};
use crate::store::{load_state, save_state_async, AppStateData};

pub(crate) fn resolve_window_theme(theme: &str) -> Option<tauri::Theme> {
    match theme {
        "light"
        | "light-high-contrast"
        | "light-colorblind"
        | "catppuccin-latte"
        | "ember"
        | "ayu-light"
        | "gruvbox-light"
        | "night-owl-light"
        | "rose-pine-dawn"
        | "solarized-light"
        | "tokyo-night-light" => Some(tauri::Theme::Light),
        "dark"
        | "dark-dimmed"
        | "dark-high-contrast"
        | "dark-colorblind"
        | "dracula"
        | "tokyo-night"
        | "catppuccin-mocha"
        | "nord"
        | "one-dark-pro"
        | "gruvbox-dark"
        | "solarized-dark"
        | "rose-pine"
        | "monokai-pro"
        | "ayu-dark"
        | "kanagawa"
        | "midnight"
        | "oled"
        | "dusk"
        | "night-owl"
        | "ayu-mirage" => Some(tauri::Theme::Dark),
        _ => None,
    }
}

pub(crate) fn normalize_theme(theme: &str) -> String {
    let valid = matches!(
        theme,
        "system"
            | "dark"
            | "light"
            | "dark-dimmed"
            | "dark-high-contrast"
            | "light-high-contrast"
            | "dark-colorblind"
            | "light-colorblind"
            | "dracula"
            | "tokyo-night"
            | "catppuccin-mocha"
            | "nord"
            | "one-dark-pro"
            | "gruvbox-dark"
            | "solarized-dark"
            | "rose-pine"
            | "monokai-pro"
            | "ayu-dark"
            | "kanagawa"
            | "midnight"
            | "oled"
            | "dusk"
            | "night-owl"
            | "ayu-mirage"
            | "catppuccin-latte"
            | "ember"
            | "ayu-light"
            | "gruvbox-light"
            | "night-owl-light"
            | "rose-pine-dawn"
            | "solarized-light"
            | "tokyo-night-light"
    );
    if valid {
        theme.to_string()
    } else {
        "dark".to_string()
    }
}

#[tauri::command]
pub fn set_theme(window: tauri::Window, theme: String) -> Result<AppStateData, String> {
    let normalized = normalize_theme(&theme);
    let _ = window.set_theme(resolve_window_theme(&normalized));

    let mut state = load_state()?;
    state.theme = Some(normalized);
    save_state_async(state.clone());
    Ok(state)
}

pub(crate) fn normalize_zoom(zoom: f64) -> f64 {
    if !zoom.is_finite() {
        1.0
    } else {
        (zoom.clamp(0.5, 2.5) * 100.0).round() / 100.0
    }
}

#[tauri::command]
pub fn set_zoom(webview: tauri::Webview, zoom: f64) -> Result<AppStateData, String> {
    let normalized = normalize_zoom(zoom);
    webview
        .set_zoom(normalized)
        .map_err(|e| format!("Failed to set zoom: {e}"))?;

    let mut state = load_state()?;
    state.zoom = Some(normalized);
    save_state_async(state.clone());
    Ok(state)
}

#[tauri::command]
pub async fn get_app_state() -> Result<AppStateData, String> {
    tokio::task::spawn_blocking(load_state)
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn get_global_git_config() -> Result<GlobalGitConfig, String> {
    tokio::task::spawn_blocking(git::get_global_git_config)
        .await
        .map_err(|e| format!("Task error: {e}"))
}

#[tauri::command]
pub async fn set_global_git_config(
    user_name: String,
    user_email: String,
    init_default_branch: String,
) -> Result<GlobalGitConfig, String> {
    tokio::task::spawn_blocking(move || {
        git::set_global_git_config(&user_name, &user_email, &init_default_branch)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_get_repo_settings(repo_path: String) -> Result<git::RepoSettings, String> {
    tokio::task::spawn_blocking(move || git::get_repo_settings(&repo_path))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
pub async fn git_save_repo_settings(
    repo_path: String,
    remote_url: String,
    gitignore: String,
    git_user_name: String,
    git_user_email: String,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        git::save_repo_settings(
            &repo_path,
            &remote_url,
            &gitignore,
            &git_user_name,
            &git_user_email,
        )
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

pub(crate) fn resolve_default_clone_dir(home: Option<std::path::PathBuf>) -> String {
    home.map(|h| {
        let code_dir = h.join("Code");
        if code_dir.exists() {
            code_dir
        } else {
            h
        }
    })
    .unwrap_or_else(|| std::path::PathBuf::from("/"))
    .to_string_lossy()
    .to_string()
}

#[tauri::command]
pub fn get_default_clone_dir() -> String {
    resolve_default_clone_dir(dirs::home_dir())
}

pub(crate) fn build_notification_script(title: &str, body: &str) -> String {
    let esc = |s: &str| s.replace('\\', "\\\\").replace('"', "\\\"");
    format!(
        "display notification \"{}\" with title \"{}\" sound name \"Glass\"",
        esc(body),
        esc(title)
    )
}

/// Native macOS notification (no extra plugin required).
#[tauri::command]
pub fn notify_user(title: String, body: String) -> Result<(), String> {
    let script = build_notification_script(&title, &body);
    let mut cmd = std::process::Command::new("osascript");
    cmd.args(["-e", &script]);
    external::spawn_and_reap(cmd).map_err(|e| format!("Failed to send notification: {e}"))
}
