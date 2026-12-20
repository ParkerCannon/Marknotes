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

    #[error("Invalid frontmatter: {0}")]
    Frontmatter(String),
}

pub type Result<T> = std::result::Result<T, CoreError>;
