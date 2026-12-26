use super::{git_command, run_git_bounded};
use base64::Engine as _;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::Path;

const MAX_MEDIA_PREVIEW_BYTES: usize = 25 * 1024 * 1024;
const GREP_MAX_BYTES: usize = 4 * 1024 * 1024;
const MAX_SEARCH_LINE_CHARS: usize = 500;

fn truncate_search_line(text: &str) -> String {
    let mut chars = text.chars();
    let prefix: String = chars.by_ref().take(MAX_SEARCH_LINE_CHARS).collect();
    if chars.next().is_some() {
        format!("{prefix}...")
    } else {
        prefix
    }
}

fn git_blob_size(repo_path: &Path, spec: &str, rev: &str, label: &str) -> Result<usize, String> {
    let output = git_command(Some(repo_path))
        .args(["cat-file", "-s", spec])
        .output()
        .map_err(|e| format!("Failed to check {label} size in git: {e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("Could not load {label} at {rev}: {}", stderr.trim()));
    }
    let size_str = String::from_utf8_lossy(&output.stdout);
    size_str
        .trim()
        .parse::<usize>()
        .map_err(|e| format!("Failed to parse {label} size from git: {e}"))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaPreview {
    pub media_type: String,
    pub mime_type: String,
    pub data_url: String,
    pub size_bytes: usize,
}

pub(super) fn media_mime_for_path(file_path: &str) -> Option<(&'static str, &'static str)> {
    let ext = Path::new(file_path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())?;
    match ext.as_str() {
        "png" => Some(("image", "image/png")),
        "jpg" | "jpeg" => Some(("image", "image/jpeg")),
        "gif" => Some(("image", "image/gif")),
        "webp" => Some(("image", "image/webp")),
        "svg" => Some(("image", "image/svg+xml")),
        "bmp" => Some(("image", "image/bmp")),
        "ico" => Some(("image", "image/x-icon")),
        "avif" => Some(("image", "image/avif")),
        "mp4" | "m4v" => Some(("video", "video/mp4")),
        "webm" => Some(("video", "video/webm")),
        "mov" => Some(("video", "video/quicktime")),
        "ogv" => Some(("video", "video/ogg")),
        "mp3" => Some(("audio", "audio/mpeg")),
        "wav" => Some(("audio", "audio/wav")),
        "ogg" | "opus" => Some(("audio", "audio/ogg")),
        "flac" => Some(("audio", "audio/flac")),
        "aac" => Some(("audio", "audio/aac")),
        "m4a" => Some(("audio", "audio/mp4")),
        _ => None,
    }
}

pub(super) fn encode_base64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

pub fn read_media_preview(
    repo_path: &Path,
    file_path: &str,
    rev: Option<&str>,
) -> Result<MediaPreview, String> {
    let (media_type, mime_type) = media_mime_for_path(file_path)
        .ok_or_else(|| format!("Unsupported media file type: {file_path}"))?;

    let bytes = if let Some(r) = rev {
        let spec = format!("{r}:{file_path}");
        let blob_size = git_blob_size(repo_path, &spec, r, "media")?;
        if blob_size > MAX_MEDIA_PREVIEW_BYTES {
            return Err(format!(
                "Media file is too large to preview ({:.1} MB, max 25 MB).",
                blob_size as f64 / (1024.0 * 1024.0)
            ));
        }
        let output = git_command(Some(repo_path))
            .args(["show", &spec])
            .output()
            .map_err(|e| format!("Failed to read media from git: {e}"))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(format!("Could not load media at {r}: {}", stderr.trim()));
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
        if meta.len() as usize > MAX_MEDIA_PREVIEW_BYTES {
            return Err(format!(
                "Media file is too large to preview ({:.1} MB, max 25 MB).",
                meta.len() as f64 / (1024.0 * 1024.0)
            ));
        }
        std::fs::read(&full_path).map_err(|e| format!("Could not read file: {e}"))?
    };

    if bytes.len() > MAX_MEDIA_PREVIEW_BYTES {
        return Err(format!(
            "Media file is too large to preview ({:.1} MB, max 25 MB).",
            bytes.len() as f64 / (1024.0 * 1024.0)
        ));
    }

    let b64 = encode_base64(&bytes);
    Ok(MediaPreview {
        media_type: media_type.to_string(),
        mime_type: mime_type.to_string(),
        data_url: format!("data:{mime_type};base64,{b64}"),
        size_bytes: bytes.len(),
    })
}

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
pub struct CodeSearchLine {
    pub line_number: usize,
    pub text: String,
    pub is_match: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeSearchMatchBlock {
    pub lines: Vec<CodeSearchLine>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeSearchFileResult {
    pub path: String,
    pub language: String,
    pub match_count: usize,
    pub blocks: Vec<CodeSearchMatchBlock>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeSearchResponse {
    pub files: Vec<CodeSearchFileResult>,
    pub total_files: usize,
    pub total_matches: usize,
    pub duration_ms: u64,
    pub truncated: bool,
}

pub(super) fn detect_language_from_path(path: &str) -> &'static str {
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

pub(super) fn parse_grep_line(line: &str) -> Option<(&str, usize, &str, bool)> {
    // Match line: path:line_num:text
    // Context line: path-line_num-text
    // We find the first ':' or '-' followed by digits and the same separator.
    let bytes = line.as_bytes();
    for (idx, &b) in bytes.iter().enumerate() {
        if b == b':' || b == b'-' {
            let rest = &line[idx + 1..];
            if let Some(next_sep) = rest.find(b as char) {
                if next_sep > 0 {
                    if let Ok(line_num) = rest[..next_sep].parse::<usize>() {
                        let path = &line[..idx];
                        let text = &rest[next_sep + 1..];
                        return Some((path, line_num, text, b == b':'));
                    }
                }
            }
        }
    }
    None
}

pub fn search_repo_code(
    repo_path: &str,
    query: &str,
    case_sensitive: bool,
    use_regex: bool,
    max_files: Option<usize>,
) -> Result<CodeSearchResponse, String> {
    let start = std::time::Instant::now();
    let trimmed_query = query.trim();
    if trimmed_query.is_empty() {
        return Ok(CodeSearchResponse {
            files: Vec::new(),
            total_files: 0,
            total_matches: 0,
            duration_ms: 0,
            truncated: false,
        });
    }

    let repo_root = Path::new(repo_path);
    let mut args = vec!["grep", "-n", "-I", "--no-color", "-C", "2", "--max-count=50"];
    if !case_sensitive {
        args.push("-i");
    }
    if use_regex {
        args.push("-E");
    } else {
        args.push("-F");
    }
    args.push("-e");
    args.push(trimmed_query);

    let bounded = match run_git_bounded(repo_root, &args, GREP_MAX_BYTES) {
        Ok(out) => out,
        // git grep returns exit code 1 with empty stdout/stderr when there are no matches
        Err(err) if err == "git grep failed" => {
            return Ok(CodeSearchResponse {
                files: Vec::new(),
                total_files: 0,
                total_matches: 0,
                duration_ms: start.elapsed().as_millis() as u64,
                truncated: false,
            });
        }
        Err(err) => return Err(err),
    };

    let stdout = bounded.stdout;
    let file_limit = max_files.unwrap_or(100).clamp(1, 500);

    let mut files: Vec<CodeSearchFileResult> = Vec::new();
    let mut file_indices: HashMap<String, usize> = HashMap::new();
    let mut current_block: Vec<CodeSearchLine> = Vec::new();
    let mut current_path: Option<String> = None;
    let mut total_matches = 0usize;
    let mut seen_paths = HashSet::new();
    let mut truncated = bounded.truncated;

    let flush_block = |files: &mut Vec<CodeSearchFileResult>,
                       file_indices: &mut HashMap<String, usize>,
                       current_path: &Option<String>,
                       current_block: &mut Vec<CodeSearchLine>| {
        if current_block.is_empty() {
            return;
        }
        if let Some(path) = current_path {
            let block_matches = current_block.iter().filter(|l| l.is_match).count();
            if let Some(last) = files.last_mut().filter(|f| &f.path == path) {
                last.match_count += block_matches;
                last.blocks.push(CodeSearchMatchBlock {
                    lines: std::mem::take(current_block),
                });
            } else if let Some(&idx) = file_indices.get(path) {
                let existing = &mut files[idx];
                existing.match_count += block_matches;
                existing.blocks.push(CodeSearchMatchBlock {
                    lines: std::mem::take(current_block),
                });
            } else {
                let idx = files.len();
                file_indices.insert(path.clone(), idx);
                files.push(CodeSearchFileResult {
                    path: path.clone(),
                    language: detect_language_from_path(path).to_string(),
                    match_count: block_matches,
                    blocks: vec![CodeSearchMatchBlock {
                        lines: std::mem::take(current_block),
                    }],
                });
            }
        } else {
            current_block.clear();
        }
    };

    for raw_line in stdout.lines() {
        if raw_line == "--" {
            flush_block(&mut files, &mut file_indices, &current_path, &mut current_block);
            continue;
        }
        if let Some((path, line_num, text, is_match)) = parse_grep_line(raw_line) {
            if is_match {
                total_matches += 1;
            }
            if !seen_paths.contains(path) {
                if seen_paths.len() >= file_limit {
                    truncated = true;
                    continue;
                }
                seen_paths.insert(path.to_string());
            }
            if current_path.as_deref() != Some(path) {
                flush_block(&mut files, &mut file_indices, &current_path, &mut current_block);
                current_path = Some(path.to_string());
            }
            current_block.push(CodeSearchLine {
                line_number: line_num,
                text: truncate_search_line(text),
                is_match,
            });
        }
    }
    flush_block(&mut files, &mut file_indices, &current_path, &mut current_block);

    Ok(CodeSearchResponse {
        total_files: seen_paths.len(),
        files,
        total_matches,
        duration_ms: start.elapsed().as_millis() as u64,
        truncated,
    })
}

const MAX_FILE_LINES_BYTES: usize = 10 * 1024 * 1024; // 10 MB

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileLinesResponse {
    pub lines: Vec<String>,
    pub start_line: usize,
    pub end_line: usize,
    pub total_lines: usize,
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


