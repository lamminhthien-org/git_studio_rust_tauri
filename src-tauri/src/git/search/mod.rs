mod code;
mod files;
mod media;

pub use code::{
    search_repo_code, CodeSearchFileResult, CodeSearchLine, CodeSearchMatchBlock,
    CodeSearchResponse,
};
pub(in crate::git) use code::parse_grep_line;
pub use files::{
    read_file_lines, search_repo_files, slice_text_lines, FileLinesResponse, FileSearchEntry,
    FileSearchResponse,
};
pub(in crate::git) use files::detect_language_from_path;
pub use media::{read_media_preview, MediaPreview};
pub(in crate::git) use media::{encode_base64, media_mime_for_path};
