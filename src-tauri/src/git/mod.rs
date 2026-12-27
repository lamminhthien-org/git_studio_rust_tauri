//! Git domain module for Git Studio.
//!
//! Organizes all Git CLI operations into focused submodules (`exec`, `status`,
//! `branches`, `commits`, `history`, `remote`, `stash`, `config`, `search`) and
//! re-exports every public / `pub(crate)` item so callers can use `crate::git::*`.
//!
//! # Usage
//! ```ignore
//! use crate::git::{get_git_status, stage_files};
//! let status = get_git_status("/path/to/repo")?;
//! ```

mod blame;
mod branches;
mod commits;
mod config;
mod exec;
mod history;
mod history_search;
mod reflog;
mod remote;
mod search;
mod stash;
mod status;
mod tags;
#[cfg(test)]
mod tests;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitErrorPayload {
    pub message: String,
    pub has_conflicts: bool,
    pub operation: Option<String>,
}

impl GitErrorPayload {
    pub fn plain(msg: impl Into<String>) -> String {
        serde_json::to_string(&Self {
            message: msg.into(),
            has_conflicts: false,
            operation: None,
        })
        .unwrap_or_else(|_| "{\"message\":\"Git error\"}".to_string())
    }

    pub fn conflict(msg: impl Into<String>, op: &str) -> String {
        serde_json::to_string(&Self {
            message: msg.into(),
            has_conflicts: true,
            operation: Some(op.to_string()),
        })
        .unwrap_or_else(|_| "{\"message\":\"Conflict detected\",\"hasConflicts\":true}".to_string())
    }
}

#[derive(Default)]
pub struct GitRunOptions {
    pub skip_husky: bool,
    pub git_editor_true: bool,
    pub account_id: Option<String>,
    pub no_optional_locks: bool,
}

pub struct GitCommandOutput {
    pub stdout: String,
    pub truncated: bool,
}

pub use blame::*;
pub use branches::*;
pub use commits::*;
pub use config::*;
pub(crate) use exec::{enhanced_path, git_command};
pub use exec::{resolve_repo_root, run_git, run_git_bounded};
pub use history::*;
pub use history_search::*;
pub use reflog::*;
pub use remote::*;
pub use search::*;
pub use stash::*;
pub use status::*;
pub use tags::*;
