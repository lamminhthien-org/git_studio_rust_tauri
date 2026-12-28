use crate::git::git_command;
use base64::Engine as _;
use serde::Serialize;
use std::path::Path;

const MAX_MEDIA_PREVIEW_BYTES: usize = 25 * 1024 * 1024;

pub(super) fn git_blob_size(
    repo_path: &Path,
    spec: &str,
    rev: &str,
    label: &str,
) -> Result<usize, String> {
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

pub(in crate::git) fn media_mime_for_path(file_path: &str) -> Option<(&'static str, &'static str)> {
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

pub(in crate::git) fn encode_base64(bytes: &[u8]) -> String {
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
