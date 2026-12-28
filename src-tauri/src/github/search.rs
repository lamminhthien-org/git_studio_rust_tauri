use super::auth::{api_base_url, github_request};
#[cfg(test)]
use super::tests_support::mock_store::{get_token, load_state};
use super::types::{
    GhReleaseRaw, GhSearchReposResponse, GitHubReleaseAsset, GitHubReleaseInfo,
    GitHubSearchParams, GitHubSearchRepo, GitHubSearchResult,
};
#[cfg(not(test))]
use crate::store::{get_token, load_state};

const INSTALLER_EXTENSIONS: &[&str] = &[
    ".dmg", ".pkg", ".exe", ".msi", ".deb", ".rpm", ".appimage", ".apk", ".aab", ".ipa", ".snap",
    ".flatpak", ".tar.gz", ".tgz", ".zip", ".7z", ".xz",
];

pub fn matches_installer_filter(asset_name: &str, installer_ext: Option<&str>) -> bool {
    let lower = asset_name.to_lowercase();
    match installer_ext.map(str::trim).filter(|s| !s.is_empty()) {
        Some(ext) if ext != "any" => {
            let normalized = if ext.starts_with('.') {
                ext.to_lowercase()
            } else {
                format!(".{}", ext.to_lowercase())
            };
            lower.ends_with(&normalized)
        }
        _ => INSTALLER_EXTENSIONS.iter().any(|ext| lower.ends_with(ext)),
    }
}

pub fn build_github_search_query(params: &GitHubSearchParams) -> String {
    let mut parts: Vec<String> = Vec::new();
    let q = params.query.trim();
    if !q.is_empty() {
        parts.push(q.to_string());
    }
    if let Some(author) = params.author.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        for a in author.split([',', ' ']).map(str::trim).filter(|s| !s.is_empty()) {
            parts.push(format!("user:{a}"));
        }
    }
    if let Some(topic) = params.topic.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        for t in topic.split([',', ' ']).map(str::trim).filter(|s| !s.is_empty()) {
            let clean = t.trim_start_matches('#');
            if !clean.is_empty() {
                parts.push(format!("topic:{clean}"));
            }
        }
    }
    if let Some(lang) = params.language.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        parts.push(format!("language:{lang}"));
    }
    if let Some(min_stars) = params.min_stars {
        if min_stars > 0 {
            parts.push(format!("stars:>={min_stars}"));
        }
    }
    if let Some(filename) = params.filename.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        parts.push(filename.to_string());
    }
    if parts.is_empty() {
        parts.push("stars:>=1000".to_string());
    }
    parts.join(" ")
}

fn github_optional_get(url: &str, token: Option<&str>) -> reqwest::RequestBuilder {
    github_request(reqwest::Method::GET, url, token)
}

pub(super) async fn resolve_optional_auth(account_id: Option<String>) -> (String, Option<String>) {
    tokio::task::spawn_blocking(move || {
        let Ok(state) = load_state() else {
            return ("https://api.github.com".to_string(), None);
        };
        let account = account_id
            .as_deref()
            .and_then(|id| state.accounts.iter().find(|a| a.id == id))
            .or_else(|| {
                state
                    .default_account_id
                    .as_deref()
                    .and_then(|id| state.accounts.iter().find(|a| a.id == id))
            })
            .or_else(|| state.accounts.first());
        match account {
            Some(acc) => {
                let base = api_base_url(&acc.host);
                let token = get_token(&acc.id).ok();
                (base, token)
            }
            None => ("https://api.github.com".to_string(), None),
        }
    })
    .await
    .unwrap_or_else(|_| ("https://api.github.com".to_string(), None))
}

fn map_release(raw: GhReleaseRaw) -> GitHubReleaseInfo {
    GitHubReleaseInfo {
        tag_name: raw.tag_name.clone(),
        name: raw
            .name
            .filter(|n| !n.trim().is_empty())
            .unwrap_or_else(|| raw.tag_name.clone()),
        html_url: raw.html_url,
        published_at: raw.published_at.unwrap_or_default(),
        prerelease: raw.prerelease.unwrap_or(false),
        assets: raw
            .assets
            .unwrap_or_default()
            .into_iter()
            .map(|a| GitHubReleaseAsset {
                name: a.name,
                size: a.size,
                download_count: a.download_count,
                browser_download_url: a.browser_download_url,
                content_type: a.content_type.unwrap_or_default(),
            })
            .collect(),
    }
}

pub async fn get_repo_releases(
    owner: String,
    repo: String,
    account_id: Option<String>,
) -> Result<Vec<GitHubReleaseInfo>, String> {
    let (base, token) = resolve_optional_auth(account_id).await;
    let url = format!("{base}/repos/{owner}/{repo}/releases?per_page=10");
    let resp = github_optional_get(&url, token.as_deref())
        .send()
        .await
        .map_err(|e| format!("Failed to fetch releases: {e}"))?;
    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("GitHub API error ({status}): {body}"));
    }
    let raw: Vec<GhReleaseRaw> = resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse releases: {e}"))?;
    Ok(raw.into_iter().map(map_release).collect())
}

pub async fn search_github_repositories(
    params: GitHubSearchParams,
) -> Result<GitHubSearchResult, String> {
    let (base, token) = resolve_optional_auth(params.account_id.clone()).await;
    let q = build_github_search_query(&params);
    let sort = params
        .sort
        .as_deref()
        .filter(|s| matches!(*s, "stars" | "forks" | "updated" | "help-wanted-issues"))
        .unwrap_or("stars");
    let order = params
        .order
        .as_deref()
        .filter(|o| matches!(*o, "asc" | "desc"))
        .unwrap_or("desc");
    let per_page = params.per_page.unwrap_or(20).clamp(1, 50);
    let page = params.page.unwrap_or(1).max(1);

    let per_page_str = per_page.to_string();
    let page_str = page.to_string();
    let url = format!("{base}/search/repositories");

    let resp = github_optional_get(&url, token.as_deref())
        .query(&[
            ("q", q.as_str()),
            ("sort", sort),
            ("order", order),
            ("per_page", per_page_str.as_str()),
            ("page", page_str.as_str()),
        ])
        .send()
        .await
        .map_err(|e| format!("GitHub search failed: {e}"))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("GitHub search error ({status}): {body}"));
    }

    let parsed: GhSearchReposResponse = resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse GitHub search results: {e}"))?;

    let require_releases = params.has_releases.unwrap_or(false)
        || params
            .installer_ext
            .as_deref()
            .map(str::trim)
            .is_some_and(|s| !s.is_empty());
    let installer_ext = params.installer_ext.clone();

    let mut items: Vec<GitHubSearchRepo> = parsed
        .items
        .into_iter()
        .map(|r| {
            let license_name = r
                .license
                .and_then(|l| l.spdx_id.or(l.name))
                .filter(|s| s != "NOASSERTION")
                .unwrap_or_default();
            GitHubSearchRepo {
                id: r.id,
                full_name: r.full_name,
                name: r.name,
                owner: r.owner.login,
                owner_avatar_url: r.owner.avatar_url.unwrap_or_default(),
                description: r.description.unwrap_or_default(),
                html_url: r.html_url,
                clone_url: r.clone_url,
                ssh_url: r.ssh_url,
                default_branch: r.default_branch.unwrap_or_else(|| "main".to_string()),
                stargazers_count: r.stargazers_count,
                forks_count: r.forks_count,
                open_issues_count: r.open_issues_count,
                language: r.language.unwrap_or_default(),
                topics: r.topics.unwrap_or_default(),
                updated_at: r.updated_at.unwrap_or_default(),
                license_name,
                latest_release: None,
            }
        })
        .collect();

    if require_releases && !items.is_empty() {
        let sem = std::sync::Arc::new(tokio::sync::Semaphore::new(6));
        let mut join_set = tokio::task::JoinSet::new();
        for (idx, repo) in items.iter().enumerate() {
            let sem = sem.clone();
            let base = base.clone();
            let token = token.clone();
            let owner = repo.owner.clone();
            let name = repo.name.clone();
            join_set.spawn(async move {
                let _permit = sem.acquire_owned().await.ok();
                let url = format!("{base}/repos/{owner}/{name}/releases?per_page=3");
                let resp = github_optional_get(&url, token.as_deref()).send().await.ok()?;
                if !resp.status().is_success() {
                    return Some((idx, None));
                }
                let raw: Vec<GhReleaseRaw> = resp.json().await.ok()?;
                let rel = raw.into_iter().map(map_release).find(|r| !r.assets.is_empty());
                Some((idx, rel))
            });
        }
        while let Some(res) = join_set.join_next().await {
            if let Ok(Some((idx, rel))) = res {
                if let Some(slot) = items.get_mut(idx) {
                    slot.latest_release = rel;
                }
            }
        }
        items.retain(|repo| {
            let Some(rel) = &repo.latest_release else {
                return false;
            };
            rel.assets
                .iter()
                .any(|a| matches_installer_filter(&a.name, installer_ext.as_deref()))
        });
    }

    Ok(GitHubSearchResult {
        total_count: parsed.total_count,
        incomplete_results: parsed.incomplete_results,
        items,
    })
}
