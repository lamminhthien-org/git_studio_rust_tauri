use super::files::detect_language_from_path;
use crate::git::run_git_bounded;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::Path;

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

pub(in crate::git) fn parse_grep_line(line: &str) -> Option<(&str, usize, &str, bool)> {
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
