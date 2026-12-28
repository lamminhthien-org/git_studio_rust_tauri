#[cfg(not(test))]
use crate::store::{get_token, load_state};
#[cfg(test)]
use super::tests_support::mock_store::{get_token, load_state};
use reqwest::header::ACCEPT;
use std::sync::OnceLock;
use std::time::Duration;

pub fn normalize_host(host: &str) -> String {
    let trimmed = host.trim().trim_end_matches('/');
    let stripped = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("http://"))
        .unwrap_or(trimmed);
    if stripped.is_empty() {
        "github.com".to_string()
    } else {
        stripped.to_lowercase()
    }
}

pub(crate) fn api_base_url(host: &str) -> String {
    let h = normalize_host(host);
    #[cfg(test)]
    if let Some(port) = h.strip_prefix("mock.").and_then(|s| s.strip_suffix(".local")) {
        return format!("http://127.0.0.1:{port}");
    }
    if h == "github.com" {
        "https://api.github.com".to_string()
    } else {
        format!("https://{h}/api/v3")
    }
}

static SHARED_HTTP_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();

pub fn shared_http_client() -> &'static reqwest::Client {
    SHARED_HTTP_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .user_agent(concat!("Git-Studio-Mac/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(30))
            .pool_idle_timeout(Duration::from_secs(60))
            .build()
            .expect("Failed to initialize shared HTTP client")
    })
}

pub(crate) fn github_request(
    method: reqwest::Method,
    url: &str,
    token: Option<&str>,
) -> reqwest::RequestBuilder {
    let mut req = shared_http_client()
        .request(method, url)
        .header(ACCEPT, "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28");
    if let Some(t) = token.map(str::trim).filter(|t| !t.is_empty()) {
        req = req.bearer_auth(t);
    }
    req
}

pub(super) fn github_api_request(
    method: reqwest::Method,
    url: String,
    token: &str,
) -> reqwest::RequestBuilder {
    github_request(method, &url, Some(token))
}

pub(super) fn github_optional_get(url: &str, token: Option<&str>) -> reqwest::RequestBuilder {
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
