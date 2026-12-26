//! Backend performance & stress benchmark suite.
//!
//! Run in release mode to get realistic timings:
//! `cd src-tauri && cargo test --release --lib perf_tests -- --ignored --nocapture`

use crate::git;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

struct TempRepo {
    path: PathBuf,
}

impl TempRepo {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!(
            "git_studio_perf_{}_{}",
            name,
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&dir).expect("create temp repo dir");
        Self { path: dir }
    }

    fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for TempRepo {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

fn run_git_ok(repo: &Path, args: &[&str]) {
    let out = Command::new("git")
        .current_dir(repo)
        .args(args)
        .output()
        .expect("spawn git");
    assert!(
        out.status.success(),
        "git {:?} failed: {}",
        args,
        String::from_utf8_lossy(&out.stderr)
    );
}

/// Generates a synthetic large repo using `git fast-import` in ~1-2 seconds:
/// - `num_files` tracked files across nested directories (with `common_token` occurrences)
/// - `num_commits` commits on `main`
/// - `num_branches` branches pointing at various commits
/// - `num_untracked` untracked files in an unignored build folder
fn create_large_synthetic_repo(
    num_files: usize,
    num_commits: usize,
    num_branches: usize,
    num_untracked: usize,
) -> TempRepo {
    let repo = TempRepo::new("large");
    let root = repo.path();

    run_git_ok(root, &["init", "-b", "main"]);
    run_git_ok(root, &["config", "user.name", "Perf Bot"]);
    run_git_ok(root, &["config", "user.email", "perf@example.com"]);

    let mut child = Command::new("git")
        .current_dir(root)
        .args(["fast-import", "--quiet"])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn git fast-import");

    {
        let mut stdin = child.stdin.take().expect("fast-import stdin");

        // Initial commit with `num_files` files
        writeln!(stdin, "commit refs/heads/main").unwrap();
        writeln!(stdin, "mark :1").unwrap();
        writeln!(stdin, "committer Perf Bot <perf@example.com> 1700000000 +0000").unwrap();
        let msg = "Initial import";
        writeln!(stdin, "data {}\n{}", msg.len(), msg).unwrap();

        for i in 0..num_files {
            let dir = i / 50;
            let file_path = format!("src/module_{:03}/file_{:04}.rs", dir, i);
            let mut content = format!(
                "// Module {} file {}\npub fn compute_{}(x: i64) -> i64 {{\n",
                dir, i, i
            );
            for line in 0..20 {
                content.push_str(&format!(
                    "    let common_token_{} = x + {} + common_token;\n",
                    line, line
                ));
            }
            content.push_str("    x\n}\n");
            writeln!(stdin, "M 100644 inline {}", file_path).unwrap();
            writeln!(stdin, "data {}", content.len()).unwrap();
            stdin.write_all(content.as_bytes()).unwrap();
            writeln!(stdin).unwrap();
        }

        // Add 3 minified-like files with very long lines (100KB each) containing `common_token`
        for m in 0..3 {
            let file_path = format!("assets/bundle_{}.min.js", m);
            let chunk = "var common_token=function(a){return a+1};";
            let repeats = (100 * 1024) / chunk.len();
            let content = chunk.repeat(repeats);
            writeln!(stdin, "M 100644 inline {}", file_path).unwrap();
            writeln!(stdin, "data {}", content.len()).unwrap();
            stdin.write_all(content.as_bytes()).unwrap();
            writeln!(stdin).unwrap();
        }

        // Subsequent commits
        for c in 2..=num_commits {
            writeln!(stdin, "commit refs/heads/main").unwrap();
            writeln!(stdin, "mark :{}", c).unwrap();
            writeln!(
                stdin,
                "committer Perf Bot <perf@example.com> {} +0000",
                1700000000 + c as u64 * 60
            )
            .unwrap();
            let cmsg = format!("feat(module): update iteration #{}", c);
            writeln!(stdin, "data {}\n{}", cmsg.len(), cmsg).unwrap();
            writeln!(stdin, "from :{}", c - 1).unwrap();
            let target_file = format!("src/module_000/file_{:04}.rs", c % 50);
            let content = format!(
                "// Updated at commit {}\npub fn common_token() -> usize {{ {} }}\n",
                c, c
            );
            writeln!(stdin, "M 100644 inline {}", target_file).unwrap();
            writeln!(stdin, "data {}", content.len()).unwrap();
            stdin.write_all(content.as_bytes()).unwrap();
            writeln!(stdin).unwrap();
        }

        // Create branches pointing across history
        for b in 0..num_branches {
            let mark = 1 + (b * num_commits / num_branches.max(1)).min(num_commits - 1);
            writeln!(stdin, "reset refs/heads/feature/branch-{:03}", b).unwrap();
            writeln!(stdin, "from :{}", mark).unwrap();
        }

        writeln!(stdin, "done").unwrap();
    }

    let status = child.wait_with_output().expect("wait fast-import");
    assert!(
        status.status.success(),
        "fast-import failed: {}",
        String::from_utf8_lossy(&status.stderr)
    );

    // Checkout working tree
    run_git_ok(root, &["checkout", "-f", "main"]);

    // Create a large modified file (~3MB diff)
    let large_file = root.join("src/module_000/file_0000.rs");
    let big_line = "// This is a large diff line to test bounded diff extraction 0123456789abcdef\n";
    let big_content = big_line.repeat(40_000); // ~3.1 MB
    fs::write(&large_file, big_content).expect("write large modified file");

    // Create untracked files in an unignored folder
    if num_untracked > 0 {
        let untracked_root = root.join("unignored_cache");
        for i in 0..num_untracked {
            let sub = untracked_root.join(format!("dir_{:02}", i / 100));
            fs::create_dir_all(&sub).unwrap();
            fs::write(sub.join(format!("tmp_{:04}.dat", i)), "cache data\n").unwrap();
        }
    }

    repo
}

fn bench<F, T>(name: &str, iters: usize, mut f: F) -> (Duration, usize)
where
    F: FnMut() -> (T, usize),
{
    let mut total = Duration::ZERO;
    let mut min = Duration::MAX;
    let mut max = Duration::ZERO;
    let mut last_payload_bytes = 0;

    for _ in 0..iters {
        let t0 = Instant::now();
        let (_res, payload_bytes) = f();
        let dt = t0.elapsed();
        total += dt;
        if dt < min {
            min = dt;
        }
        if dt > max {
            max = dt;
        }
        last_payload_bytes = payload_bytes;
    }

    let avg = total / iters as u32;
    println!(
        "{:<40} | avg: {:>7.2} ms | min: {:>7.2} ms | max: {:>7.2} ms | IPC JSON: {:>9.2} KB",
        name,
        avg.as_secs_f64() * 1000.0,
        min.as_secs_f64() * 1000.0,
        max.as_secs_f64() * 1000.0,
        last_payload_bytes as f64 / 1024.0
    );
    (avg, last_payload_bytes)
}

#[test]
#[ignore = "Performance benchmark - run with cargo test --release --lib perf_tests -- --ignored --nocapture"]
fn benchmark_backend_large_repo() {
    println!("\n=== Building synthetic large repo (2,500 files, 5,000 commits, 200 branches, 1,200 untracked) ===");
    let setup_start = Instant::now();
    let repo = create_large_synthetic_repo(2_500, 5_000, 200, 1_200);
    let root = repo.path();
    let root_str = root.to_string_lossy().to_string();
    println!("Repo setup completed in {:.2}s\n", setup_start.elapsed().as_secs_f64());

    println!("{:<40} | {:>12} | {:>12} | {:>12} | {:>19}", "Operation", "Avg", "Min", "Max", "IPC Payload");
    println!("{}", "-".repeat(106));

    // 1. git::get_status (with 1,200 untracked files + -uall)
    bench("git::get_status (1200 untracked)", 5, || {
        let res = git::get_status(root).expect("get_status");
        let bytes = serde_json::to_vec(&res).unwrap().len();
        (res, bytes)
    });

    // 2. Full git_status_and_creds hot path (resolve_repo_root + get_status + git_credentials)
    bench("hot-path: status + resolve + creds", 5, || {
        let resolved = git::resolve_repo_root(&root_str).expect("resolve");
        let resolved_path = Path::new(&resolved);
        let status = git::get_status(resolved_path).expect("status");
        let creds = git::get_credentials_status(resolved_path, None);
        let bytes = serde_json::to_vec(&status).unwrap().len()
            + serde_json::to_vec(&creds).unwrap().len();
        ((status, creds), bytes)
    });

    // 3. git::get_commits (5,000 commits repo, limit 200)
    bench("git::get_commits (5k repo, limit 200)", 5, || {
        let res = git::get_commits(root, "HEAD", 200).expect("get_commits");
        let bytes = serde_json::to_vec(&res).unwrap().len();
        (res, bytes)
    });

    // 4. git::get_branches (200 branches)
    bench("git::get_branches (200 branches)", 5, || {
        let res = git::get_branches(root).expect("get_branches");
        let bytes = serde_json::to_vec(&res).unwrap().len();
        (res, bytes)
    });

    // 5. git::search_repo_files (2,500 files)
    bench("git::search_repo_files ('module')", 5, || {
        let res = git::search_repo_files(&root_str, "module", Some(200)).expect("search_files");
        let bytes = serde_json::to_vec(&res).unwrap().len();
        (res, bytes)
    });

    // 6. git::search_repo_code (CRITICAL: unbounded git grep + 100KB minified lines + O(N^2) flush)
    bench("git::search_repo_code ('common_token')", 3, || {
        let res = git::search_repo_code(&root_str, "common_token", false, false, Some(100))
            .expect("search_code");
        let bytes = serde_json::to_vec(&res).unwrap().len();
        (res, bytes)
    });

    // 7. git::get_diff on 3.1MB modified file (bounded to 2 MiB)
    bench("git::get_diff (3.1MB modified file)", 5, || {
        let res = git::get_diff(root, "src/module_000/file_0000.rs", false, false)
            .expect("get_diff");
        let bytes = res.len();
        (res, bytes)
    });

    println!();
}
