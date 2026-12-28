use super::media::git_blob_size;
use crate::git::{git_command, run_git_bounded};
use serde::Serialize;
use std::path::Path;

const MAX_FILE_LINES_BYTES: usize = 10 * 1024 * 1024; // 10 MB

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileSearchEntry {
    pub path: String,
    pub language: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileSearchResponse {
    pub files: Vec<FileSearchEntry>,
    pub total_count: usize,
    pub duration_ms: u64,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileLinesResponse {
    pub lines: Vec<String>,
    pub start_line: usize,
    pub end_line: usize,
    pub total_lines: usize,
}

pub(in crate::git) fn detect_language_from_path(path: &str) -> &'static str {
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase());
    match ext.as_deref() {
        Some("rs") => "Rust",
        Some("ts" | "tsx" | "mts" | "cts") => "TypeScript",
        Some("js" | "jsx" | "mjs" | "cjs") => "JavaScript",
        Some("md" | "markdown" | "mdx") => "Markdown",
        Some("html" | "htm") => "HTML",
        Some("css" | "scss" | "sass" | "less") => "CSS",
        Some("json" | "jsonc") => "JSON",
        Some("py" | "pyi") => "Python",
        Some("go") => "Go",
        Some("yml" | "yaml") => "YAML",
        Some("toml") => "TOML",
        Some("sh" | "bash" | "zsh") => "Shell",
        Some("sql") => "SQL",
        Some("swift") => "Swift",
        Some("kt" | "kts") => "Kotlin",
        Some("java") => "Java",
        Some("c" | "h") => "C",
        Some("cpp" | "cc" | "cxx" | "hpp") => "C++",
        Some("rb") => "Ruby",
        Some("php") => "PHP",
        Some("xml" | "svg") => "XML",
        _ => "Other",
    }
}

pub fn search_repo_files(
    repo_path: &str,
    query: &str,
    max_results: Option<usize>,
) -> Result<FileSearchResponse, String> {
    let start = std::time::Instant::now();
    let repo_root = Path::new(repo_path);
    let output = run_git_bounded(repo_root, &["ls-files"], 4 * 1024 * 1024)?;
    let needle = query.trim().to_ascii_lowercase();
    let limit = max_results.unwrap_or(300).clamp(1, 2000);

    let mut matched = Vec::new();
    let mut total_count = 0usize;

    for line in output.stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if needle.is_empty() || trimmed.to_ascii_lowercase().contains(&needle) {
            total_count += 1;
            if matched.len() < limit {
                matched.push(FileSearchEntry {
                    path: trimmed.to_string(),
                    language: detect_language_from_path(trimmed).to_string(),
                });
            }
        }
    }

    Ok(FileSearchResponse {
        truncated: total_count > matched.len(),
        files: matched,
        total_count,
        duration_ms: start.elapsed().as_millis() as u64,
    })
}

pub fn slice_text_lines(content: &str, start_line: usize, end_line: usize) -> FileLinesResponse {
    let all_lines: Vec<&str> = content.lines().collect();
    let total_lines = all_lines.len();
    if total_lines == 0 || start_line > total_lines || end_line < start_line {
        return FileLinesResponse {
            lines: Vec::new(),
            start_line,
            end_line: start_line.saturating_sub(1),
            total_lines,
        };
    }
    let s = start_line.max(1);
    let e = end_line.min(total_lines);
    let lines = all_lines[s - 1..e].iter().map(|l| (*l).to_string()).collect();
    FileLinesResponse {
        lines,
        start_line: s,
        end_line: e,
        total_lines,
    }
}

pub fn read_file_lines(
    repo_path: &Path,
    file_path: &str,
    rev: Option<&str>,
    start_line: usize,
    end_line: usize,
) -> Result<FileLinesResponse, String> {
    let bytes = if let Some(r) = rev.filter(|s| !s.trim().is_empty()) {
        let spec = format!("{r}:{file_path}");
        let blob_size = git_blob_size(repo_path, &spec, r, "file")?;
        if blob_size > MAX_FILE_LINES_BYTES {
            return Err("File is too large to expand context.".to_string());
        }
        let output = git_command(Some(repo_path))
            .args(["show", &spec])
            .output()
            .map_err(|e| format!("Failed to read file from git: {e}"))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(format!("Could not load file at {r}: {}", stderr.trim()));
        }
        output.stdout
    } else {
        let rel = Path::new(file_path);
        if rel.is_absolute()
            || rel
                .components()
                .any(|c| matches!(c, std::path::Component::ParentDir))
        {
            return Err("Invalid file path".to_string());
        }
        let full_path = repo_path.join(rel);
        let meta = std::fs::metadata(&full_path)
            .map_err(|e| format!("Could not access file: {e}"))?;
        if meta.len() as usize > MAX_FILE_LINES_BYTES {
            return Err("File is too large to expand context.".to_string());
        }
        std::fs::read(&full_path).map_err(|e| format!("Could not read file: {e}"))?
    };

    if bytes.len() > MAX_FILE_LINES_BYTES {
        return Err("File is too large to expand context.".to_string());
    }

    let content = String::from_utf8_lossy(&bytes);
    Ok(slice_text_lines(&content, start_line, end_line))
}
