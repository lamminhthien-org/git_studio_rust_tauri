use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteRepo {
    pub id: u64,
    pub full_name: String,
    pub name: String,
    pub owner: String,
    pub private: bool,
    pub description: String,
    pub clone_url: String,
    pub ssh_url: String,
    pub default_branch: String,
    pub updated_at: String,
    pub language: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct GhUserResponse {
    pub(super) login: String,
    pub(super) name: Option<String>,
    pub(super) email: Option<String>,
    pub(super) avatar_url: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct GhEmailEntry {
    pub(super) email: String,
    pub(super) primary: bool,
    pub(super) verified: bool,
}

#[derive(Debug, Deserialize)]
pub(super) struct GhRepoOwner {
    pub(super) login: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct GhRepoEntry {
    pub(super) id: u64,
    pub(super) full_name: String,
    pub(super) name: String,
    pub(super) owner: GhRepoOwner,
    pub(super) private: bool,
    pub(super) description: Option<String>,
    pub(super) clone_url: String,
    pub(super) ssh_url: String,
    pub(super) default_branch: Option<String>,
    pub(super) updated_at: Option<String>,
    pub(super) language: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratedSshKey {
    pub private_key_path: String,
    pub public_key_path: String,
    pub public_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitHubReleaseAsset {
    pub name: String,
    pub size: u64,
    pub download_count: u64,
    pub browser_download_url: String,
    pub content_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitHubReleaseInfo {
    pub tag_name: String,
    pub name: String,
    pub html_url: String,
    pub published_at: String,
    pub prerelease: bool,
    pub assets: Vec<GitHubReleaseAsset>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitHubSearchRepo {
    pub id: u64,
    pub full_name: String,
    pub name: String,
    pub owner: String,
    pub owner_avatar_url: String,
    pub description: String,
    pub html_url: String,
    pub clone_url: String,
    pub ssh_url: String,
    pub default_branch: String,
    pub stargazers_count: u64,
    pub forks_count: u64,
    pub open_issues_count: u64,
    pub language: String,
    pub topics: Vec<String>,
    pub updated_at: String,
    pub license_name: String,
    pub latest_release: Option<GitHubReleaseInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitHubSearchResult {
    pub total_count: u64,
    pub incomplete_results: bool,
    pub items: Vec<GitHubSearchRepo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitHubSearchParams {
    pub query: String,
    pub author: Option<String>,
    pub topic: Option<String>,
    pub language: Option<String>,
    pub min_stars: Option<u64>,
    pub filename: Option<String>,
    pub sort: Option<String>,
    pub order: Option<String>,
    pub per_page: Option<u32>,
    pub page: Option<u32>,
    pub has_releases: Option<bool>,
    pub installer_ext: Option<String>,
    pub account_id: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct GhSearchOwner {
    pub(super) login: String,
    pub(super) avatar_url: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct GhSearchLicense {
    pub(super) spdx_id: Option<String>,
    pub(super) name: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct GhSearchRepoItem {
    pub(super) id: u64,
    pub(super) full_name: String,
    pub(super) name: String,
    pub(super) owner: GhSearchOwner,
    pub(super) description: Option<String>,
    pub(super) html_url: String,
    pub(super) clone_url: String,
    pub(super) ssh_url: String,
    pub(super) default_branch: Option<String>,
    pub(super) stargazers_count: u64,
    pub(super) forks_count: u64,
    pub(super) open_issues_count: u64,
    pub(super) language: Option<String>,
    pub(super) topics: Option<Vec<String>>,
    pub(super) updated_at: Option<String>,
    pub(super) license: Option<GhSearchLicense>,
}

#[derive(Debug, Deserialize)]
pub(super) struct GhSearchReposResponse {
    pub(super) total_count: u64,
    pub(super) incomplete_results: bool,
    pub(super) items: Vec<GhSearchRepoItem>,
}

#[derive(Debug, Deserialize)]
pub(super) struct GhReleaseAssetRaw {
    pub(super) name: String,
    pub(super) size: u64,
    pub(super) download_count: u64,
    pub(super) browser_download_url: String,
    pub(super) content_type: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct GhReleaseRaw {
    pub(super) tag_name: String,
    pub(super) name: Option<String>,
    pub(super) html_url: String,
    pub(super) published_at: Option<String>,
    pub(super) prerelease: Option<bool>,
    pub(super) assets: Option<Vec<GhReleaseAssetRaw>>,
}
