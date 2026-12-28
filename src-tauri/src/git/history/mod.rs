mod conflicts;
mod operations;
mod squash;
mod squash_selected;

use crate::git::{get_status, GitErrorPayload};
use std::path::Path;

pub(super) fn wrap_conflict_err(err: String, repo_root: &Path, operation: &str) -> String {
    if let Ok(status) = get_status(repo_root) {
        let has_conflicts = !status.conflicts.is_empty()
            || status.in_progress.cherry_pick
            || status.in_progress.rebase
            || status.in_progress.merge
            || status.in_progress.revert;
        if has_conflicts {
            return GitErrorPayload::conflict(err, operation);
        }
    }
    GitErrorPayload::plain(err)
}

pub use conflicts::{
    get_conflict_file_content, get_conflict_files, resolve_conflict_file, ConflictFileContent,
    ConflictFileInfo, ConflictsResult,
};
pub(in crate::git) use conflicts::ensure_conflict_markers_cleared;
pub use operations::{cherry_pick, merge_branch, rebase_branch, revert_commits, CherryPickResult};
pub use squash::squash_commits;
pub(in crate::git) use squash::create_squash_workspace;
pub use squash_selected::squash_selected_commits;
