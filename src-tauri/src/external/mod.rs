mod editors;
mod terminals;

#[cfg(test)]
mod tests;

use std::process::{Command, Stdio};

pub use editors::{
    open_in_editor, open_in_external_editor, open_in_gitk, open_in_vscode, open_in_vsrustium,
};
pub use terminals::{
    open_in_finder, open_in_ghostty, open_in_github, open_in_github_path, open_in_terminal,
    open_with_default_program, reveal_in_finder, show_logs_in_finder,
};

#[cfg(test)]
pub(super) type SpawnHook = Box<dyn FnMut(Command) -> Result<(), String>>;

#[cfg(test)]
thread_local! {
    pub(super) static SPAWN_HOOK: std::cell::RefCell<Option<SpawnHook>> =
        std::cell::RefCell::new(None);
}

pub fn spawn_and_reap(mut cmd: std::process::Command) -> Result<(), String> {
    #[cfg(test)]
    {
        let mut cmd_opt = Some(cmd);
        let hooked = SPAWN_HOOK.with(|hook| {
            if let Some(f) = hook.borrow_mut().as_mut() {
                Some(f(cmd_opt.take().unwrap()))
            } else {
                None
            }
        });
        if let Some(res) = hooked {
            return res;
        }
        cmd = cmd_opt.unwrap();
    }

    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;

    if let Ok(handle) = tokio::runtime::Handle::try_current() {
        handle.spawn_blocking(move || {
            let _ = child.wait();
        });
    } else {
        std::thread::spawn(move || {
            let _ = child.wait();
        });
    }

    Ok(())
}
