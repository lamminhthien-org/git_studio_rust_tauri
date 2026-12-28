use std::collections::HashMap;
use std::process::Command;
use std::sync::{Mutex, OnceLock, RwLock};

const KEYCHAIN_SERVICE: &str = "com.gitstudio.mac.github";

static TOKEN_CACHE: OnceLock<RwLock<HashMap<String, Option<String>>>> = OnceLock::new();
static TOKEN_LOOKUP_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

pub(super) fn token_cache() -> &'static RwLock<HashMap<String, Option<String>>> {
    TOKEN_CACHE.get_or_init(|| RwLock::new(HashMap::new()))
}

fn token_lookup_lock() -> &'static Mutex<()> {
    TOKEN_LOOKUP_LOCK.get_or_init(|| Mutex::new(()))
}

#[cfg(test)]
pub(super) type SecurityHook =
    Box<dyn FnMut(&[&str]) -> Result<std::process::Output, std::io::Error>>;

#[cfg(test)]
thread_local! {
    pub(super) static SECURITY_HOOK: std::cell::RefCell<Option<SecurityHook>> =
        std::cell::RefCell::new(None);
}

pub(super) fn run_security_cmd(args: &[&str]) -> Result<std::process::Output, std::io::Error> {
    #[cfg(test)]
    {
        let hooked = SECURITY_HOOK.with(|hook| hook.borrow_mut().as_mut().map(|f| f(args)));
        if let Some(res) = hooked {
            return res;
        }
    }
    Command::new("/usr/bin/security").args(args).output()
}

/// Store a GitHub token securely in the macOS Keychain.
pub fn store_token(account_id: &str, token: &str) -> Result<(), String> {
    let output = run_security_cmd(&[
        "add-generic-password",
        "-U",
        "-s",
        KEYCHAIN_SERVICE,
        "-a",
        account_id,
        "-w",
        token,
    ])
    .map_err(|e| format!("Failed to invoke macOS security CLI: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(format!("Failed to save token in macOS Keychain: {stderr}"));
    }
    token_cache()
        .write()
        .unwrap_or_else(|e| e.into_inner())
        .insert(account_id.to_string(), Some(token.to_string()));
    Ok(())
}

/// Retrieve a GitHub token from the macOS Keychain (with in-memory cache).
pub fn get_token(account_id: &str) -> Result<String, String> {
    if let Some(cached) = token_cache()
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .get(account_id)
    {
        return match cached {
            Some(tok) => Ok(tok.clone()),
            None => Err("Token not found in macOS Keychain.".to_string()),
        };
    }

    let _lookup_guard = token_lookup_lock().lock().unwrap_or_else(|e| e.into_inner());
    if let Some(cached) = token_cache()
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .get(account_id)
    {
        return match cached {
            Some(tok) => Ok(tok.clone()),
            None => Err("Token not found in macOS Keychain.".to_string()),
        };
    }

    let output = run_security_cmd(&[
        "find-generic-password",
        "-s",
        KEYCHAIN_SERVICE,
        "-a",
        account_id,
        "-w",
    ])
    .map_err(|e| format!("Failed to invoke macOS security CLI: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        token_cache()
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .insert(account_id.to_string(), None);
        return Err(format!("Token not found in macOS Keychain: {stderr}"));
    }
    let token = String::from_utf8_lossy(&output.stdout).trim().to_string();
    token_cache()
        .write()
        .unwrap_or_else(|e| e.into_inner())
        .insert(account_id.to_string(), Some(token.clone()));
    Ok(token)
}

/// Delete a GitHub token from the macOS Keychain.
pub fn delete_token(account_id: &str) {
    let _ = run_security_cmd(&[
        "delete-generic-password",
        "-s",
        KEYCHAIN_SERVICE,
        "-a",
        account_id,
    ]);
    token_cache()
        .write()
        .unwrap_or_else(|e| e.into_inner())
        .insert(account_id.to_string(), None);
}
