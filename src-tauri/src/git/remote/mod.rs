mod credentials;
mod repository;
mod sync;

pub use credentials::{get_credentials_status, GitCredentialsStatus, GitRemoteInfo};
pub(in crate::git) use credentials::parse_credentials_config;
pub use repository::{add_or_update_saved_repo, clone_repository, create_local_repository};
pub(in crate::git) use repository::initialize_repository;
pub use sync::{ensure_no_origin, fetch_or_pull, push_or_publish, PushResult};
