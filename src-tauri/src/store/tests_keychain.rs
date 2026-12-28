use super::keychain::{token_cache, SECURITY_HOOK};
use super::*;

struct SecurityHookGuard;
impl Drop for SecurityHookGuard {
    fn drop(&mut self) {
        SECURITY_HOOK.with(|h| *h.borrow_mut() = None);
    }
}

fn with_security_hook<F>(f: F) -> SecurityHookGuard
where
    F: FnMut(&[&str]) -> Result<std::process::Output, std::io::Error> + 'static,
{
    SECURITY_HOOK.with(|h| *h.borrow_mut() = Some(Box::new(f)));
    SecurityHookGuard
}

fn fake_output(code: i32, stdout: &[u8], stderr: &[u8]) -> std::process::Output {
    use std::os::unix::process::ExitStatusExt;
    std::process::Output {
        status: std::process::ExitStatus::from_raw(code << 8),
        stdout: stdout.to_vec(),
        stderr: stderr.to_vec(),
    }
}

#[test]
fn token_cache_hits_without_keychain() {
    let key = format!("__test_cached_account_{}", std::process::id());
    {
        let mut map = token_cache().write().unwrap_or_else(|e| e.into_inner());
        map.insert(key.clone(), Some("ghp_cached_secret".to_string()));
    }
    assert_eq!(get_token(&key).as_deref(), Ok("ghp_cached_secret"));

    {
        let mut map = token_cache().write().unwrap_or_else(|e| e.into_inner());
        map.insert(key.clone(), None);
    }
    assert!(get_token(&key).is_err());

    token_cache()
        .write()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&key);
}

#[test]
fn keychain_token_store_get_delete_all_branches() {
    let key = format!("__test_kc_account_{}", std::process::id());
    token_cache()
        .write()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&key);

    {
        let _g = with_security_hook(|_| {
            Err(std::io::Error::new(std::io::ErrorKind::NotFound, "missing"))
        });
        let err = store_token(&key, "tok1").unwrap_err();
        assert!(err.contains("Failed to invoke macOS security CLI"));
    }

    {
        let _g = with_security_hook(|_| Ok(fake_output(1, b"", b"denied")));
        let err = store_token(&key, "tok1").unwrap_err();
        assert!(err.contains("Failed to save token in macOS Keychain: denied"));
    }

    {
        let _g = with_security_hook(|args| {
            assert_eq!(args[0], "add-generic-password");
            Ok(fake_output(0, b"", b""))
        });
        store_token(&key, "tok1").unwrap();
    }
    assert_eq!(get_token(&key).as_deref(), Ok("tok1"));

    {
        let _g = with_security_hook(|args| {
            assert_eq!(args[0], "delete-generic-password");
            Ok(fake_output(0, b"", b""))
        });
        delete_token(&key);
    }
    assert!(get_token(&key).is_err());

    token_cache()
        .write()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&key);

    {
        let _g = with_security_hook(|_| {
            Err(std::io::Error::new(std::io::ErrorKind::Other, "io err"))
        });
        let err = get_token(&key).unwrap_err();
        assert!(err.contains("Failed to invoke macOS security CLI"));
    }

    {
        let _g = with_security_hook(|_| Ok(fake_output(44, b"", b"not found")));
        let err = get_token(&key).unwrap_err();
        assert!(err.contains("Token not found in macOS Keychain: not found"));
    }

    token_cache()
        .write()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&key);
    {
        let _g = with_security_hook(|args| {
            assert_eq!(args[0], "find-generic-password");
            Ok(fake_output(0, b"  ghp_secret_123 \n", b""))
        });
        assert_eq!(get_token(&key).as_deref(), Ok("ghp_secret_123"));
    }

    token_cache()
        .write()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&key);
}
