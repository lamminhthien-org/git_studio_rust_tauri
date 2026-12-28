use super::repo::{
    bind_repo_account_in_state, remove_repository_from_state, set_active_repository_in_state,
    validate_publish_status, StatusAndCreds,
};
use super::settings::{normalize_theme, normalize_zoom, resolve_window_theme};
use crate::git::{self, GitCredentialsStatus, GitStatus};
use crate::store::{AppStateData, GitHubAccount, SavedRepo};

fn sample_repo(id: &str, path: &str) -> SavedRepo {
    SavedRepo {
        id: id.to_string(),
        name: format!("repo-{id}"),
        path: path.to_string(),
        account_id: None,
        last_opened_at: "2025-01-01T00:00:00Z".to_string(),
    }
}

fn sample_account(id: &str, name: &str, email: &str) -> GitHubAccount {
    GitHubAccount {
        id: id.to_string(),
        login: id.to_string(),
        name: name.to_string(),
        email: email.to_string(),
        avatar_url: String::new(),
        host: "github.com".to_string(),
        auth_method: "pat".to_string(),
        ssh_key_path: None,
        created_at: "2025-01-01T00:00:00Z".to_string(),
    }
}

fn sample_status(branch: &str, oid: &str) -> GitStatus {
    GitStatus {
        repo_root: "/tmp/repo".to_string(),
        oid: oid.to_string(),
        branch: branch.to_string(),
        upstream: String::new(),
        ahead: 0,
        behind: 0,
        staged: vec![],
        unstaged: vec![],
        conflicts: vec![],
        in_progress: git::InProgressOps {
            merge: false,
            rebase: false,
            cherry_pick: false,
            revert: false,
        },
    }
}

#[test]
fn resolve_window_theme_maps_light_dark_and_system() {
    for light in [
        "light", "light-high-contrast", "light-colorblind", "catppuccin-latte", "ember",
        "ayu-light", "gruvbox-light", "night-owl-light", "rose-pine-dawn", "solarized-light",
        "tokyo-night-light",
    ] {
        assert_eq!(resolve_window_theme(light), Some(tauri::Theme::Light));
    }
    for dark in [
        "dark", "dark-dimmed", "dark-high-contrast", "dark-colorblind", "dracula", "tokyo-night",
        "catppuccin-mocha", "nord", "one-dark-pro", "gruvbox-dark", "solarized-dark", "rose-pine",
        "monokai-pro", "ayu-dark", "kanagawa", "midnight", "oled", "dusk", "night-owl",
        "ayu-mirage",
    ] {
        assert_eq!(resolve_window_theme(dark), Some(tauri::Theme::Dark));
    }
    assert_eq!(resolve_window_theme("system"), None);
    assert_eq!(resolve_window_theme("unknown"), None);
    assert_eq!(resolve_window_theme(""), None);
}

#[test]
fn normalize_theme_accepts_known_and_defaults_unknown_to_dark() {
    let valid = [
        "system", "dark", "light", "dark-dimmed", "dark-high-contrast", "light-high-contrast",
        "dark-colorblind", "light-colorblind", "dracula", "tokyo-night", "catppuccin-mocha",
        "nord", "one-dark-pro", "gruvbox-dark", "solarized-dark", "rose-pine", "monokai-pro",
        "ayu-dark", "kanagawa", "midnight", "oled", "dusk", "night-owl", "ayu-mirage",
        "catppuccin-latte", "ember", "ayu-light", "gruvbox-light", "night-owl-light",
        "rose-pine-dawn", "solarized-light", "tokyo-night-light",
    ];
    for theme in valid {
        assert_eq!(normalize_theme(theme), theme);
    }
    assert_eq!(normalize_theme("solarized"), "dark");
    assert_eq!(normalize_theme(""), "dark");
}

#[test]
fn normalize_zoom_clamps_rounds_and_handles_non_finite() {
    assert_eq!(normalize_zoom(f64::NAN), 1.0);
    assert_eq!(normalize_zoom(f64::INFINITY), 1.0);
    assert_eq!(normalize_zoom(f64::NEG_INFINITY), 1.0);
    assert_eq!(normalize_zoom(0.1), 0.5);
    assert_eq!(normalize_zoom(0.5), 0.5);
    assert_eq!(normalize_zoom(3.5), 2.5);
    assert_eq!(normalize_zoom(2.5), 2.5);
    assert_eq!(normalize_zoom(1.0), 1.0);
    assert_eq!(normalize_zoom(1.234), 1.23);
    assert_eq!(normalize_zoom(1.236), 1.24);
}

#[test]
fn remove_repository_from_state_updates_active_repo() {
    let mut state = AppStateData {
        repositories: vec![sample_repo("r1", "/tmp/r1"), sample_repo("r2", "/tmp/r2")],
        active_repo_id: Some("r1".to_string()),
        ..Default::default()
    };

    remove_repository_from_state(&mut state, "missing");
    assert_eq!(state.repositories.len(), 2);
    assert_eq!(state.active_repo_id.as_deref(), Some("r1"));

    remove_repository_from_state(&mut state, "r1");
    assert_eq!(state.repositories.len(), 1);
    assert_eq!(state.active_repo_id.as_deref(), Some("r2"));

    remove_repository_from_state(&mut state, "r2");
    assert!(state.repositories.is_empty());
    assert_eq!(state.active_repo_id, None);
}

#[test]
fn remove_repository_from_state_preserves_other_active_repo() {
    let mut state = AppStateData {
        repositories: vec![sample_repo("r1", "/tmp/r1"), sample_repo("r2", "/tmp/r2")],
        active_repo_id: Some("r1".to_string()),
        ..Default::default()
    };

    remove_repository_from_state(&mut state, "r2");
    assert_eq!(state.repositories.len(), 1);
    assert_eq!(state.active_repo_id.as_deref(), Some("r1"));
}

#[test]
fn set_active_repository_in_state_updates_or_errors() {
    let mut state = AppStateData {
        repositories: vec![sample_repo("r1", "/tmp/r1")],
        ..Default::default()
    };

    let err = set_active_repository_in_state(&mut state, "missing").unwrap_err();
    assert_eq!(err, "Repository not found.");
    assert_eq!(state.active_repo_id, None);

    set_active_repository_in_state(&mut state, "r1").unwrap();
    assert_eq!(state.active_repo_id.as_deref(), Some("r1"));
    assert_ne!(state.repositories[0].last_opened_at, "2025-01-01T00:00:00Z");
}

#[test]
fn bind_repo_account_in_state_covers_all_branches() {
    let mut state = AppStateData {
        repositories: vec![sample_repo("r1", "/tmp/r1")],
        accounts: vec![sample_account("a1", "Alice", "alice@example.com")],
        ..Default::default()
    };

    let err =
        bind_repo_account_in_state(&mut state, "missing", Some("a1".into()), true).unwrap_err();
    assert_eq!(err, "Repository not found.");

    let identity = bind_repo_account_in_state(&mut state, "r1", Some("a1".into()), false).unwrap();
    assert_eq!(identity, None);
    assert_eq!(state.repositories[0].account_id.as_deref(), Some("a1"));

    let identity = bind_repo_account_in_state(&mut state, "r1", None, true).unwrap();
    assert_eq!(identity, None);
    assert_eq!(state.repositories[0].account_id, None);

    let identity =
        bind_repo_account_in_state(&mut state, "r1", Some("unknown".into()), true).unwrap();
    assert_eq!(identity, None);
    assert_eq!(state.repositories[0].account_id.as_deref(), Some("unknown"));

    let identity = bind_repo_account_in_state(&mut state, "r1", Some("a1".into()), true).unwrap();
    assert_eq!(
        identity,
        Some((
            "/tmp/r1".to_string(),
            "Alice".to_string(),
            "alice@example.com".to_string()
        ))
    );
    assert_eq!(state.repositories[0].account_id.as_deref(), Some("a1"));
}

#[test]
fn validate_publish_status_checks_branch_and_initial_oid() {
    let err = validate_publish_status(&sample_status("", "abc123")).unwrap_err();
    assert_eq!(err, "Switch to a branch before publishing.");

    let err = validate_publish_status(&sample_status("(detached)", "abc123")).unwrap_err();
    assert_eq!(err, "Switch to a branch before publishing.");

    assert!(validate_publish_status(&sample_status("main", "(initial)")).unwrap());
    assert!(!validate_publish_status(&sample_status("main", "abc123")).unwrap());
}

#[test]
fn status_and_creds_serializes_with_camel_case() {
    let payload = StatusAndCreds {
        repo_root: "/tmp/repo".to_string(),
        status: sample_status("main", "abc123"),
        credentials: GitCredentialsStatus {
            user_name: "Alice".to_string(),
            user_email: "alice@example.com".to_string(),
            credential_helper: String::new(),
            remotes: vec![],
            bound_account: None,
        },
    };
    let value = serde_json::to_value(&payload).unwrap();
    assert_eq!(value["repoRoot"], "/tmp/repo");
    assert_eq!(value["status"]["branch"], "main");
    assert_eq!(value["credentials"]["userName"], "Alice");
}
