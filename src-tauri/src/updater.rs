use serde::Serialize;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc,
};
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::UpdaterExt;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub available: bool,
    pub current_version: String,
    pub version: Option<String>,
    pub date: Option<String>,
    pub body: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressEvent {
    pub status: String,
    pub downloaded: u64,
    pub total: Option<u64>,
    pub percent: Option<u8>,
}

#[tauri::command]
pub fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command]
pub async fn check_for_update(app: AppHandle) -> Result<UpdateCheckResult, String> {
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let updater = app
        .updater()
        .map_err(|e| format!("Failed to initialize updater: {e}"))?;

    match updater.check().await {
        Ok(Some(update)) => Ok(UpdateCheckResult {
            available: true,
            current_version: update.current_version.clone(),
            version: Some(update.version.clone()),
            date: update.date.map(|d| d.to_string()),
            body: update.body.clone(),
        }),
        Ok(None) => Ok(UpdateCheckResult {
            available: false,
            current_version,
            version: None,
            date: None,
            body: None,
        }),
        Err(e) => Err(format!("Failed to check for updates: {e}")),
    }
}

#[tauri::command]
pub async fn download_and_install_update(app: AppHandle) -> Result<(), String> {
    let updater = app
        .updater()
        .map_err(|e| format!("Failed to initialize updater: {e}"))?;

    let update = updater
        .check()
        .await
        .map_err(|e| format!("Failed to check for updates: {e}"))?
        .ok_or_else(|| "No update available.".to_string())?;

    let downloaded = Arc::new(AtomicU64::new(0));
    let downloaded_for_cb = Arc::clone(&downloaded);
    let app_for_progress = app.clone();
    let app_for_finish = app.clone();

    let _ = app.emit(
        "updater://progress",
        UpdateProgressEvent {
            status: "downloading".to_string(),
            downloaded: 0,
            total: None,
            percent: Some(0),
        },
    );

    update
        .download_and_install(
            move |chunk_length, content_length| {
                let total_downloaded =
                    downloaded_for_cb.fetch_add(chunk_length as u64, Ordering::Relaxed)
                        + chunk_length as u64;
                let percent = content_length.and_then(|total| {
                    if total > 0 {
                        Some(((total_downloaded.min(total) * 100) / total) as u8)
                    } else {
                        None
                    }
                });
                let _ = app_for_progress.emit(
                    "updater://progress",
                    UpdateProgressEvent {
                        status: "downloading".to_string(),
                        downloaded: total_downloaded,
                        total: content_length,
                        percent,
                    },
                );
            },
            move || {
                let _ = app_for_finish.emit(
                    "updater://progress",
                    UpdateProgressEvent {
                        status: "installing".to_string(),
                        downloaded: 0,
                        total: None,
                        percent: Some(100),
                    },
                );
            },
        )
        .await
        .map_err(|e| format!("Failed to download and install update: {e}"))?;

    let _ = app.emit(
        "updater://progress",
        UpdateProgressEvent {
            status: "installed".to_string(),
            downloaded: 0,
            total: None,
            percent: Some(100),
        },
    );

    Ok(())
}

#[tauri::command]
pub fn relaunch_app(app: AppHandle) {
    app.restart();
}
