use super::auth::{api_base_url, github_request, normalize_host, upsert_account_in_store};
use super::types::{GeneratedSshKey, GhUserResponse};
use crate::store::GitHubAccount;
use std::process::Command;

fn expand_tilde(path: &str) -> std::path::PathBuf {
    let trimmed = path.trim();
    if let Some(rest) = trimmed.strip_prefix("~/") {
        if let Some(home) = dirs::home_dir() {
            return home.join(rest);
        }
    } else if trimmed == "~" {
        if let Some(home) = dirs::home_dir() {
            return home;
        }
    }
    std::path::PathBuf::from(trimmed)
}

pub(crate) fn parse_ssh_auth_username(output: &str) -> Option<String> {
    // GitHub responds with:
    // "Hi <username>! You've successfully authenticated, but GitHub does not provide shell access."
    for line in output.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("Hi ") {
            if let Some(excl) = rest.find('!') {
                let candidate = rest[..excl].trim();
                let after = &rest[excl + 1..];
                if !candidate.is_empty()
                    && !candidate.contains(char::is_whitespace)
                    && after.to_lowercase().contains("successfully authenticated")
                {
                    return Some(candidate.to_string());
                }
            }
        }
    }
    None
}

pub(crate) fn validate_ssh_key_name(name: &str) -> Result<String, String> {
    let clean = name.trim();
    if clean.is_empty() {
        return Err("SSH key name is required.".to_string());
    }
    if clean == "." || clean == ".." || clean.starts_with('.') {
        return Err("SSH key name cannot start with '.'.".to_string());
    }
    if !clean
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.')
    {
        return Err(
            "SSH key name can only contain letters, numbers, '-', '_', and '.'.".to_string(),
        );
    }
    Ok(clean.to_string())
}

pub(crate) async fn generate_ssh_key_in_dir(
    ssh_dir: std::path::PathBuf,
    name: String,
    comment: Option<String>,
) -> Result<GeneratedSshKey, String> {
    let clean_name = validate_ssh_key_name(&name)?;
    let key_comment = comment
        .map(|c| c.trim().to_string())
        .filter(|c| !c.is_empty())
        .unwrap_or_else(|| clean_name.clone());

    tokio::task::spawn_blocking(move || {
        if !ssh_dir.exists() {
            std::fs::create_dir_all(&ssh_dir)
                .map_err(|e| format!("Failed to create {}: {e}", ssh_dir.display()))?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(&ssh_dir, std::fs::Permissions::from_mode(0o700));
            }
        }

        let private_path = ssh_dir.join(&clean_name);
        let public_path = ssh_dir.join(format!("{clean_name}.pub"));
        if private_path.exists() || public_path.exists() {
            return Err(format!(
                "SSH key '{}' already exists at {}. Choose a different name.",
                clean_name,
                private_path.display()
            ));
        }

        let private_str = private_path.to_string_lossy().to_string();
        let output = Command::new("ssh-keygen")
            .env("PATH", crate::git::enhanced_path())
            .args([
                "-t",
                "ed25519",
                "-f",
                &private_str,
                "-N",
                "",
                "-C",
                &key_comment,
            ])
            .output()
            .map_err(|e| format!("Failed to run ssh-keygen: {e}"))?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
            let detail = if !stderr.is_empty() { stderr } else { stdout };
            return Err(if detail.is_empty() {
                "ssh-keygen failed to generate SSH key.".to_string()
            } else {
                format!("ssh-keygen failed: {detail}")
            });
        }

        let public_key = std::fs::read_to_string(&public_path)
            .map_err(|e| format!("Failed to read generated public key: {e}"))?
            .trim()
            .to_string();

        Ok(GeneratedSshKey {
            private_key_path: private_str,
            public_key_path: public_path.to_string_lossy().to_string(),
            public_key,
        })
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

pub async fn generate_ssh_key(
    name: String,
    comment: Option<String>,
) -> Result<GeneratedSshKey, String> {
    let home = dirs::home_dir().ok_or_else(|| "Could not determine home directory.".to_string())?;
    generate_ssh_key_in_dir(home.join(".ssh"), name, comment).await
}

/// Discover private SSH keys in `~/.ssh` (excluding `.pub`, `known_hosts`, `config`, `authorized_keys`).
pub fn list_ssh_keys() -> Vec<String> {
    let Some(home) = dirs::home_dir() else {
        return Vec::new();
    };
    let ssh_dir = home.join(".ssh");
    let Ok(entries) = std::fs::read_dir(&ssh_dir) else {
        return Vec::new();
    };
    let mut keys = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.ends_with(".pub")
            || name.starts_with("known_hosts")
            || name == "config"
            || name == "authorized_keys"
            || name.starts_with('.')
        {
            continue;
        }
        // Quick header check: read only the first 256 bytes to detect private key PEM headers.
        if let Ok(file) = std::fs::File::open(&path) {
            use std::io::Read;
            let mut buf = Vec::with_capacity(256);
            if file.take(256).read_to_end(&mut buf).is_ok()
                && String::from_utf8_lossy(&buf).contains("PRIVATE KEY-----")
            {
                keys.push(path.to_string_lossy().to_string());
            }
        }
    }
    keys.sort();
    keys
}

pub async fn login_with_ssh_key(host: String, key_path: String) -> Result<GitHubAccount, String> {
    let clean_key = key_path.trim().to_string();
    if clean_key.is_empty() {
        return Err("SSH private key path is required.".to_string());
    }
    let resolved_path = expand_tilde(&clean_key);
    if !resolved_path.is_file() {
        return Err(format!(
            "SSH private key not found: {}",
            resolved_path.display()
        ));
    }
    let resolved_str = resolved_path.to_string_lossy().to_string();
    let clean_host = normalize_host(&host);

    let ssh_host = clean_host.clone();
    let ssh_key = resolved_str.clone();
    let login = tokio::task::spawn_blocking(move || {
        let output = Command::new("ssh")
            .env("PATH", crate::git::enhanced_path())
            .args([
                "-i",
                &ssh_key,
                "-o",
                "IdentitiesOnly=yes",
                "-o",
                "BatchMode=yes",
                "-o",
                "StrictHostKeyChecking=accept-new",
                "-T",
                &format!("git@{ssh_host}"),
            ])
            .output()
            .map_err(|e| format!("Failed to run ssh: {e}"))?;

        let combined = format!(
            "{}\n{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );

        parse_ssh_auth_username(&combined).ok_or_else(|| {
            let detail = combined.trim();
            if detail.is_empty() {
                format!("SSH authentication failed for git@{ssh_host}.")
            } else {
                format!("SSH authentication failed: {detail}")
            }
        })
    })
    .await
    .map_err(|e| format!("Task error: {e}"))??;

    // Best-effort public profile fetch (works for public GitHub profiles without a token)
    let mut display_name = login.clone();
    let mut avatar_url = String::new();
    let base = api_base_url(&clean_host);
    if let Ok(resp) = github_request(reqwest::Method::GET, &format!("{base}/users/{login}"), None)
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(user) = resp.json::<GhUserResponse>().await {
                if let Some(n) = user.name.filter(|s| !s.trim().is_empty()) {
                    display_name = n;
                }
                if let Some(a) = user.avatar_url {
                    avatar_url = a;
                }
            }
        }
    }

    let email = format!("{login}@users.noreply.{clean_host}");

    tokio::task::spawn_blocking(move || {
        upsert_account_in_store(
            clean_host,
            login,
            display_name,
            email,
            avatar_url,
            "ssh".to_string(),
            None,
            Some(resolved_str),
        )
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}
