use tauri::{
    menu::{AboutMetadataBuilder, MenuItemBuilder, PredefinedMenuItem, Submenu, SubmenuBuilder},
    AppHandle, Runtime,
};

pub(super) fn build_app_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Submenu<R>> {
    let about_metadata = AboutMetadataBuilder::new()
        .name(Some("Git Studio"))
        .version(Some(env!("CARGO_PKG_VERSION")))
        .short_version(Some(env!("CARGO_PKG_VERSION")))
        .authors(Some(vec!["Git Studio".to_string()]))
        .copyright(Some("Copyright © 2026 Git Studio. All rights reserved."))
        .comments(Some(
            "Dedicated macOS Git Studio desktop app with multi-account GitHub support.",
        ))
        .credits(Some("Built with Rust and Tauri v2."))
        .build();

    SubmenuBuilder::new(app, "Git Studio")
        .item(&PredefinedMenuItem::about(
            app,
            Some("About Git Studio"),
            Some(about_metadata),
        )?)
        .item(&MenuItemBuilder::with_id("check-for-updates", "Check for Updates...").build(app)?)
        .separator()
        .item(
            &MenuItemBuilder::with_id("open-settings", "Settings...")
                .accelerator("CmdOrCtrl+,")
                .build(app)?,
        )
        .separator()
        .item(&PredefinedMenuItem::services(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::hide(app, None)?)
        .item(&PredefinedMenuItem::hide_others(app, None)?)
        .item(&PredefinedMenuItem::show_all(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::quit(app, None)?)
        .build()
}

pub(super) fn build_file_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Submenu<R>> {
    SubmenuBuilder::new(app, "File")
        .item(
            &MenuItemBuilder::with_id("new-repository", "New Repository...")
                .accelerator("CmdOrCtrl+N")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("add-local-repository", "Add Local Repository...")
                .accelerator("CmdOrCtrl+O")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("clone-repository", "Clone Repository...")
                .accelerator("Shift+CmdOrCtrl+O")
                .build(app)?,
        )
        .separator()
        .item(
            &MenuItemBuilder::with_id("close-tab-or-popup", "Close Tab / Popup")
                .accelerator("CmdOrCtrl+W")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("reopen-closed-tab", "Reopen Closed Tab")
                .accelerator("Alt+Shift+CmdOrCtrl+T")
                .build(app)?,
        )
        .build()
}

pub(super) fn build_edit_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Submenu<R>> {
    SubmenuBuilder::new(app, "Edit")
        .item(&PredefinedMenuItem::undo(app, None)?)
        .item(&PredefinedMenuItem::redo(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::cut(app, None)?)
        .item(&PredefinedMenuItem::copy(app, None)?)
        .item(&PredefinedMenuItem::paste(app, None)?)
        .item(
            &MenuItemBuilder::with_id("select-all", "Select All")
                .accelerator("CmdOrCtrl+A")
                .build(app)?,
        )
        .separator()
        .item(
            &MenuItemBuilder::with_id("find", "Find")
                .accelerator("CmdOrCtrl+F")
                .build(app)?,
        )
        .build()
}

pub(super) fn build_view_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Submenu<R>> {
    SubmenuBuilder::new(app, "View")
        .item(
            &MenuItemBuilder::with_id("show-changes", "Show Changes")
                .accelerator("CmdOrCtrl+1")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("show-history", "Show History")
                .accelerator("CmdOrCtrl+2")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("show-stashed-changes-tab", "Show Stashes")
                .accelerator("CmdOrCtrl+3")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("show-worktrees-tab", "Show Worktrees")
                .accelerator("CmdOrCtrl+4")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("show-search", "Show Search")
                .accelerator("CmdOrCtrl+5")
                .build(app)?,
        )
        .separator()
        .item(
            &MenuItemBuilder::with_id("next-tab", "Select Next Tab")
                .accelerator("Shift+CmdOrCtrl+]")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("previous-tab", "Select Previous Tab")
                .accelerator("Shift+CmdOrCtrl+[")
                .build(app)?,
        )
        .separator()
        .item(
            &MenuItemBuilder::with_id("show-repository-list", "Show Repository List")
                .accelerator("CmdOrCtrl+T")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("show-branches-list", "Show Branches List")
                .accelerator("CmdOrCtrl+B")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("show-worktrees-list", "Show Worktrees List")
                .accelerator("Alt+CmdOrCtrl+W")
                .build(app)?,
        )
        .separator()
        .item(
            &MenuItemBuilder::with_id("go-to-summary", "Go to Summary")
                .accelerator("CmdOrCtrl+G")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("show-stashed-changes", "Show Stashed Changes")
                .accelerator("Ctrl+H")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("hide-changes-filter", "Hide Changes Filter")
                .accelerator("CmdOrCtrl+L")
                .build(app)?,
        )
        .separator()
        .item(
            &MenuItemBuilder::with_id("reset-zoom", "Reset Zoom")
                .accelerator("CmdOrCtrl+0")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("zoom-in", "Zoom In")
                .accelerator("CmdOrCtrl+=")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("zoom-out", "Zoom Out")
                .accelerator("CmdOrCtrl+-")
                .build(app)?,
        )
        .separator()
        .item(
            &MenuItemBuilder::with_id("toggle-devtools", "Toggle Developer Tools")
                .accelerator("Alt+CmdOrCtrl+I")
                .build(app)?,
        )
        .item(&PredefinedMenuItem::fullscreen(app, None)?)
        .build()
}
