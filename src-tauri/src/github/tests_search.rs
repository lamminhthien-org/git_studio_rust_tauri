use super::search::{
    build_github_search_query, get_repo_releases, matches_installer_filter,
    resolve_optional_auth, search_github_repositories,
};
use super::tests_support::{closed_port, make_account, mock_store, spawn_mock_server, test_guard};
use super::types::GitHubSearchParams;
use crate::store::AppStateData;
use serde_json::json;
use std::sync::{Arc, Mutex};

#[test]
fn build_search_query_combines_filters() {
    let params = GitHubSearchParams {
        query: "git client".to_string(),
        author: Some("torvalds, octocat".to_string()),
        topic: Some("rust, #tauri".to_string()),
        language: Some("Rust".to_string()),
        min_stars: Some(500),
        filename: Some("Cargo.toml".to_string()),
        sort: None,
        order: None,
        per_page: None,
        page: None,
        has_releases: None,
        installer_ext: None,
        account_id: None,
    };
    let q = build_github_search_query(&params);
    assert_eq!(
        q,
        "git client user:torvalds user:octocat topic:rust topic:tauri language:Rust stars:>=500 Cargo.toml"
    );

    let empty_params = GitHubSearchParams {
        query: "   ".to_string(),
        author: None,
        topic: None,
        language: None,
        min_stars: Some(0),
        filename: None,
        sort: None,
        order: None,
        per_page: None,
        page: None,
        has_releases: None,
        installer_ext: None,
        account_id: None,
    };
    assert_eq!(build_github_search_query(&empty_params), "stars:>=1000");
}

#[test]
fn matches_installer_filter_checks_extensions() {
    assert!(matches_installer_filter("GitStudio_1.0.3_aarch64.dmg", None));
    assert!(matches_installer_filter("app-setup.exe", Some("any")));
    assert!(matches_installer_filter("app-setup.exe", Some(".exe")));
    assert!(matches_installer_filter("app-setup.exe", Some("exe")));
    assert!(!matches_installer_filter("source.txt", None));
    assert!(!matches_installer_filter("app.dmg", Some(".exe")));
}

#[tokio::test]
async fn releases_and_search_github_repositories() {
    let _g = test_guard().lock().await;
    mock_store::clear();

    // resolve_optional_auth when load_state fails or empty
    mock_store::set_state(Err("err".into()));
    let (b0, t0) = resolve_optional_auth(None).await;
    assert_eq!(b0, "https://api.github.com");
    assert!(t0.is_none());

    mock_store::set_state(Ok(AppStateData::default()));
    let (b1, t1) = resolve_optional_auth(None).await;
    assert_eq!(b1, "https://api.github.com");
    assert!(t1.is_none());

    // Network errors
    let cp = closed_port().await;
    let mut st_closed = AppStateData::default();
    st_closed.accounts.push(make_account("c1", &format!("mock.{cp}.local"), "u"));
    mock_store::set_state(Ok(st_closed));
    assert!(get_repo_releases("o".into(), "r".into(), Some("c1".into())).await.is_err());
    let base_params = GitHubSearchParams {
        query: "rust".into(),
        author: None,
        topic: None,
        language: None,
        min_stars: None,
        filename: None,
        sort: Some("stars".into()),
        order: Some("desc".into()),
        per_page: Some(10),
        page: Some(1),
        has_releases: None,
        installer_ext: None,
        account_id: Some("c1".into()),
    };
    assert!(search_github_repositories(base_params.clone()).await.is_err());

    let mode = Arc::new(Mutex::new("ok".to_string()));
    let mode_srv = mode.clone();
    let (port, handle) = spawn_mock_server(move |_m, path| {
        let m = mode_srv.lock().unwrap().clone();
        if m == "err" {
            return (500, "err".into());
        }
        if m == "bad_json" {
            return (200, "bad".into());
        }
        if path.starts_with("/repos/o/r1/releases") {
            return (
                200,
                json!([{
                    "tag_name": "v1.0.0", "name": "", "html_url": "https://rel",
                    "published_at": "2024-01-01", "prerelease": false,
                    "assets": [{
                        "name": "app.dmg", "size": 100, "download_count": 5,
                        "browser_download_url": "https://dl", "content_type": "application/octet-stream"
                    }]
                }])
                .to_string(),
            );
        }
        if path.starts_with("/repos/o/r2/releases") {
            return (404, "not found".into());
        }
        if path.starts_with("/search/repositories") {
            return (
                200,
                json!({
                    "total_count": 2,
                    "incomplete_results": false,
                    "items": [
                        {
                            "id": 1, "full_name": "o/r1", "name": "r1",
                            "owner": {"login": "o", "avatar_url": "https://av"},
                            "description": "d1", "html_url": "https://h1",
                            "clone_url": "https://c1", "ssh_url": "git@s1",
                            "default_branch": "main", "stargazers_count": 10,
                            "forks_count": 2, "open_issues_count": 1,
                            "language": "Rust", "topics": ["cli"],
                            "updated_at": "2024-01-01",
                            "license": {"spdx_id": "MIT", "name": "MIT License"}
                        },
                        {
                            "id": 2, "full_name": "o/r2", "name": "r2",
                            "owner": {"login": "o"},
                            "html_url": "https://h2", "clone_url": "https://c2", "ssh_url": "git@s2",
                            "stargazers_count": 5, "forks_count": 0, "open_issues_count": 0,
                            "license": {"spdx_id": "NOASSERTION", "name": "Other"}
                        }
                    ]
                })
                .to_string(),
            );
        }
        (404, "not found".into())
    })
    .await;

    let mut st = AppStateData::default();
    st.accounts.push(make_account("acc1", &format!("mock.{port}.local"), "o"));
    st.default_account_id = Some("acc1".into());
    mock_store::set_state(Ok(st));
    mock_store::set_token("acc1", Ok("tok".into()));

    // get_repo_releases ok
    let rels = get_repo_releases("o".into(), "r1".into(), None).await.unwrap();
    assert_eq!(rels.len(), 1);
    assert_eq!(rels[0].name, "v1.0.0");

    // search without releases filter
    let mut p = base_params.clone();
    p.account_id = None;
    let res = search_github_repositories(p.clone()).await.unwrap();
    assert_eq!(res.items.len(), 2);
    assert_eq!(res.items[0].license_name, "MIT");
    assert_eq!(res.items[1].license_name, "");

    // search with releases + installer_ext filter (keeps r1, drops r2)
    p.has_releases = Some(true);
    p.installer_ext = Some(".dmg".into());
    let res2 = search_github_repositories(p.clone()).await.unwrap();
    assert_eq!(res2.items.len(), 1);
    assert_eq!(res2.items[0].name, "r1");

    // Error and bad JSON paths
    *mode.lock().unwrap() = "err".into();
    assert!(get_repo_releases("o".into(), "r1".into(), None).await.is_err());
    assert!(search_github_repositories(p.clone()).await.is_err());

    *mode.lock().unwrap() = "bad_json".into();
    assert!(get_repo_releases("o".into(), "r1".into(), None).await.is_err());
    assert!(search_github_repositories(p).await.is_err());

    handle.abort();
    mock_store::clear();
}
