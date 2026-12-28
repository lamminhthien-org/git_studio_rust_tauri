use crate::store::GitHubAccount;
use std::sync::{Arc, Mutex, OnceLock};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

pub(crate) mod mock_store {
    use crate::store::AppStateData;
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};

    #[derive(Default)]
    pub struct MockStoreState {
        pub state: Option<Result<AppStateData, String>>,
        pub save_err: Option<String>,
        pub store_token_err: Option<String>,
        pub tokens: HashMap<String, Result<String, String>>,
    }

    pub fn store() -> &'static Mutex<MockStoreState> {
        static STORE: OnceLock<Mutex<MockStoreState>> = OnceLock::new();
        STORE.get_or_init(|| Mutex::new(MockStoreState::default()))
    }

    pub fn clear() {
        let mut s = store().lock().unwrap();
        s.state = None;
        s.save_err = None;
        s.store_token_err = None;
        s.tokens.clear();
    }

    pub fn set_state(res: Result<AppStateData, String>) {
        store().lock().unwrap().state = Some(res);
    }

    pub fn set_token(id: &str, res: Result<String, String>) {
        store().lock().unwrap().tokens.insert(id.to_string(), res);
    }

    pub fn load_state() -> Result<AppStateData, String> {
        store()
            .lock()
            .unwrap()
            .state
            .clone()
            .unwrap_or_else(|| Ok(AppStateData::default()))
    }

    pub fn save_state(state: &AppStateData) -> Result<(), String> {
        let mut s = store().lock().unwrap();
        if let Some(err) = &s.save_err {
            return Err(err.clone());
        }
        s.state = Some(Ok(state.clone()));
        Ok(())
    }

    pub fn store_token(account_id: &str, token: &str) -> Result<(), String> {
        let mut s = store().lock().unwrap();
        if let Some(err) = &s.store_token_err {
            return Err(err.clone());
        }
        s.tokens.insert(account_id.to_string(), Ok(token.to_string()));
        Ok(())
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

    pub fn delete_token(account_id: &str) {
        store().lock().unwrap().tokens.remove(account_id);
    }
}

fn gh_bin_store() -> &'static Mutex<String> {
    static BIN: OnceLock<Mutex<String>> = OnceLock::new();
    BIN.get_or_init(|| Mutex::new("gh".to_string()))
}

pub(super) fn gh_bin() -> String {
    gh_bin_store().lock().unwrap().clone()
}

pub(super) fn set_gh_bin(path: &str) {
    *gh_bin_store().lock().unwrap() = path.to_string();
}

pub(super) fn test_guard() -> &'static tokio::sync::Mutex<()> {
    static LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

pub(super) fn make_account(id: &str, host: &str, login: &str) -> GitHubAccount {
    GitHubAccount {
        id: id.to_string(),
        login: login.to_string(),
        name: login.to_string(),
        email: format!("{login}@example.com"),
        avatar_url: String::new(),
        host: host.to_string(),
        auth_method: "pat".to_string(),
        ssh_key_path: None,
        created_at: "2024-01-01T00:00:00Z".to_string(),
    }
}

pub(super) async fn spawn_mock_server<F>(handler: F) -> (u16, tokio::task::JoinHandle<()>)
where
    F: Fn(String, String) -> (u16, String) + Send + Sync + 'static,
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
                loop {
                    let Ok(n) = socket.read(&mut tmp).await else {
                        return;
                    };
                    if n == 0 {
                        return;
                    }
                    buf.extend_from_slice(&tmp[..n]);
                    if buf.windows(4).any(|w| w == b"\r\n\r\n") {
                        break;
                    }
                }
                let header_str = String::from_utf8_lossy(&buf).to_string();
                let req_line = header_str.lines().next().unwrap_or("");
                let mut parts = req_line.split_whitespace();
                let method = parts.next().unwrap_or("GET").to_string();
                let path = parts.next().unwrap_or("/").to_string();
                let (status, resp_body) = handler(method, path);
                let resp = format!(
                    "HTTP/1.1 {status} OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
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

pub(super) async fn closed_port() -> u16 {
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    l.local_addr().unwrap().port()
}
