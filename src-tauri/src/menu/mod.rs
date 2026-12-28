mod app_menus;
mod events;
mod repo_menus;

use tauri::{
    menu::{Menu, MenuBuilder},
    AppHandle, Runtime,
};

pub use events::handle_menu_event;

pub fn build_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let app_menu = app_menus::build_app_menu(app)?;
    let file_menu = app_menus::build_file_menu(app)?;
    let edit_menu = app_menus::build_edit_menu(app)?;
    let view_menu = app_menus::build_view_menu(app)?;
    let repository_menu = repo_menus::build_repo_menu(app)?;
    let branch_menu = repo_menus::build_branch_menu(app)?;
    let help_menu = repo_menus::build_help_menu(app)?;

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
