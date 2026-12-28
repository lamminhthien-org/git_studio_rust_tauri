mod auth;
mod paths;
mod runner;

pub(in crate::git) const DIFF_MAX_BYTES: usize = 2 * 1024 * 1024;
pub(in crate::git) const STATUS_MAX_BYTES: usize = 4 * 1024 * 1024;
pub(in crate::git) const MAX_UNTRACKED_FILES: usize = 1500;
pub(in crate::git) const MAX_MULTI_COMMIT_SHAS: usize = 50;

pub(in crate::git) use auth::{
    resolve_account_auth, set_executable_permissions, AskPassGuard,
};
pub use paths::resolve_repo_root;
pub(in crate::git) use paths::{
    get_git_dir, parse_git_config_regexp, resolve_safe_path, validate_sha, TempFileGuard,
    WorktreeGuard,
};
pub(crate) use runner::{enhanced_path, git_command};
pub use runner::{run_git, run_git_bounded};
pub(in crate::git) use runner::{bytes_to_string_lossy, run_git_diff_bounded};
