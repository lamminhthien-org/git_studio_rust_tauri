use tauri::{AppHandle, Emitter, Manager, Runtime};

pub fn handle_menu_event<R: Runtime>(app: &AppHandle<R>, id: &str) {
    let focused_win = app
        .webview_windows()
        .into_values()
        .find(|w| w.is_focused().unwrap_or(false))
        .or_else(|| app.get_webview_window("main"));

    if id == "toggle-devtools" {
        if let Some(ref win) = focused_win {
            if win.is_devtools_open() {
                win.close_devtools();
            } else {
                win.open_devtools();
            }
        }
    }
    if let Some(win) = focused_win {
        let _ = win.emit("menu-action", id);
    } else {
        let _ = app.emit("menu-action", id);
    }
}
