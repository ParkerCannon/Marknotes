pub mod backup;
pub mod error;
pub mod frontmatter;
pub mod links;
pub mod local_ai;
pub mod model;
pub mod query;
pub mod vault;

pub use error::{CoreError, Result};
pub use model::{CanvasMeta, Note, NoteMeta, VaultInfo};
pub use vault::Vault;
