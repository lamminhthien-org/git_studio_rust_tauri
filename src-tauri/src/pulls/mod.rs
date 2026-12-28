//! GitHub pull request support: list, detail, comments, CI checks and merge.

mod actions;
mod checks;
mod client;
mod list;

pub use actions::{add_comment, create, merge, set_state, submit_review};
pub use checks::{branch_status, checks, rerun_checks};
pub(crate) use client::parse_remote;
pub use list::{comments, detail, file_lines, files, list};

#[cfg(test)]
mod tests_checks;
#[cfg(test)]
mod tests_client;
#[cfg(test)]
mod tests_list_actions;
#[cfg(test)]
mod tests_support;
