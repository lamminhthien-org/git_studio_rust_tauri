use crate::store::{AppStateData, GitHubAccount};
use std::process::Command;
use std::sync::{Arc, OnceLock};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

pub(crate) mod mock_store {
    use crate::store::AppStateData;
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};

    #[derive(Default)]
    pub struct MockStoreState {
        pub state: Option<Result<AppStateData, String>>,
        pub tokens: HashMap<String, Result<String, String>>,
    }

    pub fn store() -> &'static Mutex<MockStoreState> {
        static STORE: OnceLock<Mutex<MockStoreState>> = OnceLock::new();
        STORE.get_or_init(|| Mutex::new(MockStoreState::default()))
    }

    pub fn set_state(res: Result<AppStateData, String>) {
        store().lock().unwrap().state = Some(res);
    }

    pub fn set_token(id: &str, res: Result<String, String>) {
        store().lock().unwrap().tokens.insert(id.to_string(), res);
    }

    pub fn clear() {
        let mut s = store().lock().unwrap();
        s.state = None;
        s.tokens.clear();
    }

    pub fn load_state() -> Result<AppStateData, String> {
        store()
            .lock()
            .unwrap()
            .state
            .clone()
            .unwrap_or_else(|| Ok(AppStateData::default()))
    }

    pub fn get_token(account_id: &str) -> Result<String, String> {
        store()
            .lock()
            .unwrap()
            .tokens
            .get(account_id)
            .cloned()
            .unwrap_or_else(|| Err(format!("No token for {account_id}")))
    }
}

pub(super) fn test_guard() -> &'static tokio::sync::Mutex<()> {
    static LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

pub(super) fn make_account(id: &str, host: &str) -> GitHubAccount {
    GitHubAccount {
        id: id.to_string(),
        login: "octocat".to_string(),
        name: "Octocat".to_string(),
        email: "octo@example.com".to_string(),
        avatar_url: String::new(),
        host: host.to_string(),
        auth_method: "pat".to_string(),
        ssh_key_path: None,
        created_at: "2024-01-01T00:00:00Z".to_string(),
    }
}

pub(super) fn create_temp_git_repo(
    remote_name: Option<&str>,
    remote_url: Option<&str>,
) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("git_studio_pulls_test_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let status = Command::new("git")
        .current_dir(&dir)
        .args(["init", "-q"])
        .status()
        .unwrap();
    assert!(status.success());
    if let (Some(name), Some(url)) = (remote_name, remote_url) {
        let st = Command::new("git")
            .current_dir(&dir)
            .args(["remote", "add", name, url])
            .status()
            .unwrap();
        assert!(st.success());
    }
    dir
}

pub(super) async fn spawn_mock_server<F>(handler: F) -> (u16, tokio::task::JoinHandle<()>)
where
    F: Fn(String, String, String) -> (u16, String) + Send + Sync + 'static,
{
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let handler = Arc::new(handler);
    let handle = tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                break;
            };
            let handler = handler.clone();
            tokio::spawn(async move {
                let mut buf = Vec::new();
                let mut tmp = [0u8; 4096];
                let header_end;
                loop {
                    let n = match socket.read(&mut tmp).await {
                        Ok(0) | Err(_) => return,
                        Ok(n) => n,
                    };
                    buf.extend_from_slice(&tmp[..n]);
                    if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                        header_end = pos + 4;
                        break;
                    }
                }
                let header_str = String::from_utf8_lossy(&buf[..header_end]).to_string();
                let mut lines = header_str.lines();
                let req_line = lines.next().unwrap_or("");
                let mut parts = req_line.split_whitespace();
                let method = parts.next().unwrap_or("GET").to_string();
                let path = parts.next().unwrap_or("/").to_string();
                let mut content_len = 0usize;
                for line in lines {
                    if let Some((k, v)) = line.split_once(':') {
                        if k.eq_ignore_ascii_case("content-length") {
                            content_len = v.trim().parse().unwrap_or(0);
                        }
                    }
                }
                while buf.len() < header_end + content_len {
                    let n = match socket.read(&mut tmp).await {
                        Ok(0) | Err(_) => break,
                        Ok(n) => n,
                    };
                    buf.extend_from_slice(&tmp[..n]);
                }
                let body = String::from_utf8_lossy(&buf[header_end..]).to_string();
                let (status, resp_body) = handler(method, path, body);
                let reason = match status {
                    200 => "OK",
                    201 => "Created",
                    204 => "No Content",
                    404 => "Not Found",
                    422 => "Unprocessable Entity",
                    _ => "Error",
                };
                let resp = format!(
                    "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    resp_body.len(),
                    resp_body
                );
                let _ = socket.write_all(resp.as_bytes()).await;
                let _ = socket.shutdown().await;
            });
        }
    });
    (port, handle)
}

pub(super) fn setup_mock_repo_and_store(port: u16) -> (std::path::PathBuf, String) {
    let host = format!("mock.{port}.local");
    let dir = create_temp_git_repo(
        Some("origin"),
        Some(&format!("https://{host}/octo/repo.git")),
    );
    let mut state = AppStateData::default();
    state.accounts.push(make_account("acc1", &host));
    state.default_account_id = Some("acc1".to_string());
    mock_store::set_state(Ok(state));
    mock_store::set_token("acc1", Ok("tok_123".to_string()));
    (dir, host)
}
