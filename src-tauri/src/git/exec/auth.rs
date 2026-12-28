use crate::store::{get_token, load_state};
use std::fs;
#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use uuid::Uuid;

pub(in crate::git) fn set_executable_permissions(path: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        fs::set_permissions(path, fs::Permissions::from_mode(0o700))?;
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
    Ok(())
}

pub(in crate::git) struct AskPassGuard {
    pub(in crate::git) script_path: PathBuf,
    pub(in crate::git) username: String,
    pub(in crate::git) token: String,
}

impl AskPassGuard {
    pub(in crate::git) fn new(username: String, token: String) -> Result<Self, String> {
        let script_path =
            std::env::temp_dir().join(format!("git-studio-askpass-{}.sh", Uuid::new_v4()));
        let script = "#!/bin/sh\ncase \"$1\" in\n  *Username*|*username*) printf '%s\\n' \"$GIT_STUDIO_USERNAME\" ;;\n  *Password*|*password*) printf '%s\\n' \"$GIT_STUDIO_TOKEN\" ;;\n  *) printf '\\n' ;;\nesac\n";
        fs::write(&script_path, script)
            .map_err(|e| format!("Failed to create temporary credential helper: {e}"))?;
        if let Err(e) = set_executable_permissions(&script_path) {
            let _ = fs::remove_file(&script_path);
            return Err(format!("Failed to set permissions on credential helper: {e}"));
        }
        Ok(Self {
            script_path,
            username,
            token,
        })
    }
}

impl Drop for AskPassGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.script_path);
    }
}

pub(in crate::git) enum ResolvedAccountAuth {
    Token { username: String, token: String },
    SshKey { key_path: String },
}

pub(super) fn build_git_ssh_command(key_path: &str) -> String {
    let escaped = key_path.replace('\'', "'\\''");
    format!("ssh -i '{escaped}' -o IdentitiesOnly=yes -o BatchMode=yes")
}

pub(in crate::git) fn resolve_account_auth(
    account_id: Option<&str>,
) -> Result<Option<ResolvedAccountAuth>, String> {
    let Some(id) = account_id.filter(|s| !s.trim().is_empty()) else {
        return Ok(None);
    };
    let state = load_state()?;
    let Some(account) = state.accounts.into_iter().find(|a| a.id == id) else {
        return Ok(None);
    };
    if account.auth_method == "ssh" {
        if let Some(key_path) = account.ssh_key_path.filter(|p| !p.trim().is_empty()) {
            return Ok(Some(ResolvedAccountAuth::SshKey { key_path }));
        }
        return Err("SSH account is missing an SSH key path.".to_string());
    }
    let token = get_token(&account.id)?;
    Ok(Some(ResolvedAccountAuth::Token {
        username: account.login,
        token,
    }))
}
