mod auth;
mod repos;
mod search;
mod ssh;
mod types;

#[cfg(test)]
mod tests_auth;
#[cfg(test)]
mod tests_repos;
#[cfg(test)]
mod tests_search;
#[cfg(test)]
mod tests_ssh;
#[cfg(test)]
mod tests_support;

pub use auth::{
    import_gh_cli_accounts, login_with_pat, normalize_host, remove_account, set_default_account,
    shared_http_client,
};
pub use repos::{create_repository, list_account_repos, validate_repository_name};
pub use search::{
    build_github_search_query, get_repo_releases, matches_installer_filter,
    search_github_repositories,
};
pub use ssh::{generate_ssh_key, list_ssh_keys, login_with_ssh_key};
pub use types::{
    GeneratedSshKey, GitHubReleaseAsset, GitHubReleaseInfo, GitHubSearchParams, GitHubSearchRepo,
    GitHubSearchResult, RemoteRepo,
};

pub(crate) use auth::{api_base_url, github_request};
pub(crate) use ssh::{generate_ssh_key_in_dir, parse_ssh_auth_username, validate_ssh_key_name};
