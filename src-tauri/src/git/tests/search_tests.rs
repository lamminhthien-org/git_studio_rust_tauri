use super::helpers::{commit_file, init_temp_repo};
use crate::git::search::{detect_language_from_path, encode_base64, media_mime_for_path, parse_grep_line};
use crate::git::*;
use std::fs;

#[test]
fn repo_settings_media_preview_and_search() {
    let repo = init_temp_repo("main");
    let repo_str = repo.to_str().unwrap();

    // Repo settings: add origin, set-url origin, remove origin, gitignore, user.name/email
    save_repo_settings(repo_str, "https://example.com/a.git", "target/\n", "Alice", "alice@example.com").unwrap();
    let settings = get_repo_settings(repo_str).unwrap();
    assert_eq!(settings.remote_url, "https://example.com/a.git");
    assert_eq!(settings.gitignore, "target/\n");
    assert_eq!(settings.git_user_name, "Alice");
    assert_eq!(settings.git_user_email, "alice@example.com");

    save_repo_settings(repo_str, "https://example.com/b.git", "", "", "").unwrap();
    assert_eq!(get_repo_settings(repo_str).unwrap().remote_url, "https://example.com/b.git");
    save_repo_settings(repo_str, "", "", "", "").unwrap();
    assert_eq!(get_repo_settings(repo_str).unwrap().remote_url, "");

    // get_global_git_config (read-only)
    let _ = get_global_git_config();

    // clone_repository validation
    assert!(clone_repository("", repo_str, "", None, false).is_err());
    assert!(clone_repository("https://example.com/r.git", "/nonexistent/dir/xyz", "", None, false).is_err());
    let existing_sub = repo.join("existing");
    fs::create_dir_all(&existing_sub).unwrap();
    assert!(clone_repository("https://example.com/existing.git", repo_str, "", None, false).is_err());

    // media_mime_for_path
    for (ext, expected_type) in [
        ("a.png", "image"), ("a.jpg", "image"), ("a.jpeg", "image"), ("a.gif", "image"),
        ("a.webp", "image"), ("a.svg", "image"), ("a.bmp", "image"), ("a.ico", "image"),
        ("a.avif", "image"), ("a.mp4", "video"), ("a.m4v", "video"), ("a.webm", "video"),
        ("a.mov", "video"), ("a.ogv", "video"), ("a.mp3", "audio"), ("a.wav", "audio"),
        ("a.ogg", "audio"), ("a.opus", "audio"), ("a.flac", "audio"), ("a.aac", "audio"),
        ("a.m4a", "audio"),
    ] {
        assert_eq!(media_mime_for_path(ext).unwrap().0, expected_type);
    }
    assert!(media_mime_for_path("a.txt").is_none());
    assert!(media_mime_for_path("noext").is_none());

    // encode_base64
    assert_eq!(encode_base64(b""), "");
    assert_eq!(encode_base64(b"f"), "Zg==");
    assert_eq!(encode_base64(b"fo"), "Zm8=");
    assert_eq!(encode_base64(b"foo"), "Zm9v");

    // read_media_preview
    commit_file(&repo, "img.png", "PNGDATA", "add png");
    let preview = read_media_preview(&repo, "img.png", None).unwrap();
    assert_eq!(preview.media_type, "image");
    assert!(preview.data_url.starts_with("data:image/png;base64,"));
    let rev_preview = read_media_preview(&repo, "img.png", Some("HEAD")).unwrap();
    assert_eq!(rev_preview.size_bytes, 7);
    assert!(read_media_preview(&repo, "img.png", Some("nonexistent")).is_err());
    assert!(read_media_preview(&repo, "file.txt", None).is_err());
    assert!(read_media_preview(&repo, "/abs/img.png", None).is_err());
    assert!(read_media_preview(&repo, "../img.png", None).is_err());
    assert!(read_media_preview(&repo, "missing.png", None).is_err());

    // detect_language_from_path
    for (p, lang) in [
        ("a.rs", "Rust"), ("a.ts", "TypeScript"), ("a.js", "JavaScript"), ("a.md", "Markdown"),
        ("a.html", "HTML"), ("a.css", "CSS"), ("a.json", "JSON"), ("a.py", "Python"),
        ("a.go", "Go"), ("a.yml", "YAML"), ("a.toml", "TOML"), ("a.sh", "Shell"),
        ("a.sql", "SQL"), ("a.swift", "Swift"), ("a.kt", "Kotlin"), ("a.java", "Java"),
        ("a.c", "C"), ("a.cpp", "C++"), ("a.rb", "Ruby"), ("a.php", "PHP"),
        ("a.xml", "XML"), ("a.unknown", "Other"),
    ] {
        assert_eq!(detect_language_from_path(p), lang);
    }

    // search_repo_files & search_repo_code
    commit_file(
        &repo,
        "src/lib.rs",
        "fn alpha() {}\n// line2\n// line3\n// line4\n// line5\nfn alpha_two() {}\n",
        "add lib.rs",
    );
    commit_file(&repo, "src/app.ts", "export const Alpha = 1;\n", "add app.ts");

    let files_all = search_repo_files(repo_str, "", Some(1)).unwrap();
    assert_eq!(files_all.files.len(), 1);
    assert!(files_all.truncated);
    let files_rs = search_repo_files(repo_str, "lib.rs", None).unwrap();
    assert_eq!(files_rs.total_count, 1);
    assert_eq!(files_rs.files[0].language, "Rust");

    // parse_grep_line
    assert_eq!(parse_grep_line("a.rs:10:hello"), Some(("a.rs", 10, "hello", true)));
    assert_eq!(parse_grep_line("a.rs-11-world"), Some(("a.rs", 11, "world", false)));
    assert_eq!(parse_grep_line("not a grep line"), None);

    // search_repo_code
    assert_eq!(search_repo_code(repo_str, "   ", false, false, None).unwrap().total_matches, 0);
    assert_eq!(search_repo_code(repo_str, "no_such_symbol_xyz", false, false, None).unwrap().total_matches, 0);
    let code_ci = search_repo_code(repo_str, "alpha", false, false, Some(1)).unwrap();
    assert!(code_ci.truncated);
    assert_eq!(code_ci.total_files, 1);

    let code_cs_regex = search_repo_code(repo_str, "alpha(_two)?", true, true, None).unwrap();
    assert_eq!(code_cs_regex.total_files, 1);
    assert_eq!(code_cs_regex.total_matches, 2);
    assert!(!code_cs_regex.files[0].blocks.is_empty());

    // Invalid regex error
    assert!(search_repo_code(repo_str, "[invalid", true, true, None).is_err());

    let _ = fs::remove_dir_all(&repo);
}

#[test]
fn read_file_lines_working_tree_and_rev() {
    let repo = init_temp_repo("read-lines");
    let content = (1..=30).map(|i| format!("line {i}")).collect::<Vec<_>>().join("\n") + "\n";
    commit_file(&repo, "sample.txt", &content, "add sample");

    let res = read_file_lines(&repo, "sample.txt", None, 5, 10).unwrap();
    assert_eq!(res.start_line, 5);
    assert_eq!(res.end_line, 10);
    assert_eq!(res.total_lines, 30);
    assert_eq!(res.lines.len(), 6);
    assert_eq!(res.lines[0], "line 5");
    assert_eq!(res.lines[5], "line 10");

    let eof = read_file_lines(&repo, "sample.txt", None, 25, 50).unwrap();
    assert_eq!(eof.start_line, 25);
    assert_eq!(eof.end_line, 30);
    assert_eq!(eof.lines.len(), 6);

    let rev_res = read_file_lines(&repo, "sample.txt", Some("HEAD"), 1, 3).unwrap();
    assert_eq!(rev_res.lines, vec!["line 1", "line 2", "line 3"]);

    assert!(read_file_lines(&repo, "../sample.txt", None, 1, 5).is_err());

    let _ = fs::remove_dir_all(&repo);
}
