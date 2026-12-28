mod mutations;
mod query;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitInfo {
    pub sha: String,
    pub short_sha: String,
    pub author: String,
    pub email: String,
    pub relative_date: String,
    pub subject: String,
    pub refs: String,
    pub unpushed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitMessageInfo {
    pub subject: String,
    pub body: String,
}

pub use mutations::{
    amend_commit, checkout_commit, commit_changes, create_tag, reset_to_commit, undo_commit,
};
pub use query::{
    get_branch_diff, get_commit_diff, get_commit_message, get_commits, get_multi_commit_diff,
};
