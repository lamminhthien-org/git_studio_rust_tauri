use tauri::{
    menu::{
        AboutMetadataBuilder, Menu, MenuBuilder, MenuItemBuilder, PredefinedMenuItem, Submenu,
        SubmenuBuilder,
    },
    AppHandle, Emitter, Manager, Runtime,
};

fn build_app_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Submenu<R>> {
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

fn build_file_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Submenu<R>> {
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

fn build_edit_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Submenu<R>> {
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

fn build_view_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Submenu<R>> {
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

fn build_repo_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Submenu<R>> {
    SubmenuBuilder::new(app, "Repository")
        .item(
            &MenuItemBuilder::with_id("push", "Push")
                .accelerator("CmdOrCtrl+P")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("pull", "Pull")
                .accelerator("Shift+CmdOrCtrl+P")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("fetch", "Fetch")
                .accelerator("Shift+CmdOrCtrl+T")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("remove-repository", "Remove...")
                .accelerator("CmdOrCtrl+Backspace")
                .build(app)?,
        )
        .separator()
        .item(
            &MenuItemBuilder::with_id("view-on-github", "View on GitHub")
                .accelerator("Shift+CmdOrCtrl+G")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("open-in-terminal", "Open in Terminal")
                .accelerator("Ctrl+`")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("show-in-finder", "Show in Finder")
                .accelerator("Shift+CmdOrCtrl+F")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("open-in-external-editor", "Open in External Editor")
                .accelerator("Shift+CmdOrCtrl+A")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("open-with", "Open With...")
                .accelerator("Alt+Shift+CmdOrCtrl+A")
                .build(app)?,
        )
        .separator()
        .item(
            &MenuItemBuilder::with_id("create-issue-on-github", "Create Issue on GitHub")
                .accelerator("CmdOrCtrl+I")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("new-worktree", "New Worktree...")
                .accelerator("Shift+CmdOrCtrl+W")
                .build(app)?,
        )
        .separator()
        .item(
            &MenuItemBuilder::with_id("repository-settings", "Repository Settings...")
                .build(app)?,
        )
        .build()
}

fn build_branch_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Submenu<R>> {
    SubmenuBuilder::new(app, "Branch")
        .item(
            &MenuItemBuilder::with_id("new-branch", "New Branch...")
                .accelerator("Shift+CmdOrCtrl+N")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("rename-branch", "Rename...")
                .accelerator("Shift+CmdOrCtrl+R")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("delete-branch", "Delete...")
                .accelerator("Shift+CmdOrCtrl+D")
                .build(app)?,
        )
        .separator()
        .item(
            &MenuItemBuilder::with_id("discard-all-changes", "Discard All Changes...")
                .accelerator("Shift+CmdOrCtrl+Backspace")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("stash-all-changes", "Stash All Changes")
                .accelerator("Shift+CmdOrCtrl+S")
                .build(app)?,
        )
        .separator()
        .item(
            &MenuItemBuilder::with_id("update-from-main", "Update from main")
                .accelerator("Shift+CmdOrCtrl+U")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("compare-to-branch", "Compare to Branch")
                .accelerator("Shift+CmdOrCtrl+B")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id(
                "merge-into-current-branch",
                "Merge into Current Branch...",
            )
            .accelerator("Shift+CmdOrCtrl+M")
            .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id(
                "squash-and-merge",
                "Squash and Merge into Current Branch...",
            )
            .accelerator("Shift+CmdOrCtrl+H")
            .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("rebase-current-branch", "Rebase Current Branch...")
                .accelerator("Shift+CmdOrCtrl+E")
                .build(app)?,
        )
        .separator()
        .item(
            &MenuItemBuilder::with_id("compare-on-github", "Compare on GitHub")
                .accelerator("Shift+CmdOrCtrl+C")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("view-branch-on-github", "View Branch on GitHub")
                .accelerator("Alt+CmdOrCtrl+B")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("preview-pull-request", "Preview Pull Request")
                .accelerator("Alt+CmdOrCtrl+P")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("create-pull-request", "Create Pull Request")
                .accelerator("CmdOrCtrl+R")
                .build(app)?,
        )
        .build()
}

fn build_help_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Submenu<R>> {
    SubmenuBuilder::new(app, "Help")
        .item(&MenuItemBuilder::with_id("report-issue", "Report Issue...").build(app)?)
        .item(
            &MenuItemBuilder::with_id("contact-github-support", "Contact GitHub Support...")
                .build(app)?,
        )
        .item(&MenuItemBuilder::with_id("show-user-guides", "Show User Guides").build(app)?)
        .item(
            &MenuItemBuilder::with_id("show-keyboard-shortcuts", "Show Keyboard Shortcuts")
                .accelerator("CmdOrCtrl+/")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("show-logs-in-finder", "Show Logs in Finder").build(app)?,
        )
        .build()
}

pub fn build_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let app_menu = build_app_menu(app)?;
    let file_menu = build_file_menu(app)?;
    let edit_menu = build_edit_menu(app)?;
    let view_menu = build_view_menu(app)?;
    let repository_menu = build_repo_menu(app)?;
    let branch_menu = build_branch_menu(app)?;
    let help_menu = build_help_menu(app)?;

    MenuBuilder::new(app)
        .items(&[
            &app_menu,
            &file_menu,
            &edit_menu,
            &view_menu,
            &repository_menu,
            &branch_menu,
            &help_menu,
        ])
        .build()
}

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
