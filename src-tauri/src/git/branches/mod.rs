mod mutations;
mod query;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchInfo {
    pub name: String,
    pub current: bool,
    pub upstream: String,
    pub sha: String,
    pub subject: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchesResult {
    pub current: String,
    pub default_branch: String,
    pub local: Vec<BranchInfo>,
    pub remote: Vec<BranchInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteBranchResult {
    pub deleted_branch: String,
    pub current_branch: String,
}

pub use mutations::{create_branch, delete_branch, rename_branch, switch_branch};
pub use query::get_branches;
pub(in crate::git) use query::resolve_default_branch;
