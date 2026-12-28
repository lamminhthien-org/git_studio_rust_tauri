use chrono::Utc;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedRepo {
    pub id: String,
    pub name: String,
    pub path: String,
    pub account_id: Option<String>,
    pub last_opened_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubAccount {
    pub id: String,
    pub login: String,
    pub name: String,
    pub email: String,
    pub avatar_url: String,
    pub host: String,
    pub auth_method: String,
    #[serde(default)]
    pub ssh_key_path: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AppStateData {
    pub repositories: Vec<SavedRepo>,
    pub accounts: Vec<GitHubAccount>,
    pub active_repo_id: Option<String>,
    pub default_account_id: Option<String>,
    #[serde(default)]
    pub theme: Option<String>,
    #[serde(default)]
    pub zoom: Option<f64>,
}

pub fn now_iso() -> String {
    Utc::now().to_rfc3339()
}
