pub mod backup;
pub mod discovery;
pub mod error;
pub mod frontmatter;
pub mod links;
pub mod local_ai;
pub mod model;
pub mod query;
pub mod settings;
pub mod vault;
pub mod workspace;

pub use error::{CoreError, Result};
pub use discovery::VaultCandidate;
pub use model::{
    CanvasMeta, ConsolidateResult, ConsolidatedSource, ExportResult, FolderMeta, MoveResult, Note,
    NoteMeta, VaultInfo,
};
pub use vault::Vault;

pub(crate) fn hex_lower(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut output = String::with_capacity(bytes.len() * 2);
    for &byte in bytes {
        output.push(HEX[(byte >> 4) as usize] as char);
        output.push(HEX[(byte & 0x0f) as usize] as char);
    }
    output
}
