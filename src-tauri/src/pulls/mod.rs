//! GitHub pull request support: list, detail, comments, CI checks and merge.

mod actions;
mod checks;
mod client;
mod list;

#[cfg(test)]
mod tests_api;
#[cfg(test)]
mod tests_checks;
#[cfg(test)]
mod tests_support;
#[cfg(test)]
mod tests_unit;

pub use actions::{add_comment, create, file_lines, files, merge, set_state, submit_review};
pub use checks::{checks, rerun_checks};
pub(crate) use client::parse_remote;
pub use list::{branch_status, comments, detail, list};
