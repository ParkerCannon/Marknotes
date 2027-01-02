use thiserror::Error;

#[derive(Debug, Error)]
pub enum CoreError {
    #[error("{0}")]
    Io(#[from] std::io::Error),

    #[error("Invalid vault path: {0}")]
    InvalidVaultPath(String),

    #[error("Note not found: {0}")]
    NoteNotFound(String),

    #[error("Invalid note path: {0}")]
    InvalidNotePath(String),

    #[error("Note already exists: {0}")]
    NoteAlreadyExists(String),

    #[error("Note changed on disk: {0}")]
    NoteConflict(String),

    #[error("Invalid frontmatter: {0}")]
    Frontmatter(String),

    #[error("Invalid query: {0}")]
    Query(String),

    #[error(transparent)]
    Json(#[from] serde_json::Error),

    #[error("Backup error: {0}")]
    Backup(String),

    #[error("Encryption error: {0}")]
    Encrypt(#[from] age::EncryptError),

    #[error("Decryption error: {0}")]
    Decrypt(#[from] age::DecryptError),

    #[error("Local AI error: {0}")]
    LocalAi(String),

    #[error("Invalid local AI endpoint: {0}")]
    Endpoint(String),

    #[error(transparent)]
    Http(#[from] reqwest::Error),

    #[error(transparent)]
    Url(#[from] url::ParseError),
}

pub type Result<T> = std::result::Result<T, CoreError>;
