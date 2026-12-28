use tauri::{
    menu::{MenuItemBuilder, Submenu, SubmenuBuilder},
    AppHandle, Runtime,
};

pub(super) fn build_repo_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Submenu<R>> {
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

pub(super) fn build_branch_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Submenu<R>> {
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

pub(super) fn build_help_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Submenu<R>> {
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
