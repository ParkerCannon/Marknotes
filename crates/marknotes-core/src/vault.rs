use crate::{
    error::{CoreError, Result},
    frontmatter, hex_lower,
    model::{CanvasMeta, Note, NoteMeta, VaultInfo},
};
use chrono::DateTime;
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Component, Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use walkdir::WalkDir;

pub struct Vault {
    root: PathBuf,
}

impl Vault {
    pub fn open(path: impl AsRef<Path>) -> Result<Self> {
        let root = path.as_ref().to_path_buf();
        if !root.exists() {
            fs::create_dir_all(&root)?;
        }
        if !root.is_dir() {
            return Err(CoreError::InvalidVaultPath(root.display().to_string()));
        }
        Ok(Self { root })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn info(&self) -> Result<VaultInfo> {
        Ok(VaultInfo {
            path: self.root.to_string_lossy().to_string(),
            name: self
                .root
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| "Vault".to_string()),
            note_count: self.note_paths()?.len(),
        })
    }

    fn note_paths(&self) -> Result<Vec<PathBuf>> {
        let mut paths = Vec::new();
        for entry in WalkDir::new(&self.root)
            .min_depth(1)
            .follow_links(false)
            .into_iter()
            .filter_map(|entry| entry.ok())
        {
            let path = entry.path();
            if !entry.file_type().is_file() {
                continue;
            }
            if !path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("md"))
            {
                continue;
            }
            if self.is_ignored(path) {
                continue;
            }
            paths.push(path.to_path_buf());
        }
        paths.sort();
        Ok(paths)
    }

    fn is_ignored(&self, path: &Path) -> bool {
        let Ok(relative) = path.strip_prefix(&self.root) else {
            return true;
        };
        relative.components().any(|component| {
            let name = component.as_os_str().to_string_lossy();
            name.starts_with('.') || name == "Marknotes Backups"
        })
    }

    fn relative(&self, path: &Path) -> Result<String> {
        let relative = path.strip_prefix(&self.root).map_err(|_| {
            CoreError::InvalidNotePath(path.display().to_string())
        })?;
        Ok(relative.to_string_lossy().replace('\\', "/"))
    }

    fn resolve(&self, relative: &str) -> Result<PathBuf> {
        let path = Path::new(relative);
        if path.is_absolute()
            || path
                .components()
                .any(|component| matches!(component, Component::ParentDir | Component::RootDir))
        {
            return Err(CoreError::InvalidNotePath(relative.to_string()));
        }
        Ok(self.root.join(path))
    }

    pub fn list_notes(&self, query: Option<&str>) -> Result<Vec<NoteMeta>> {
        let mut notes = Vec::new();
        let needle = query.map(str::trim).filter(|q| !q.is_empty());

        for path in self.note_paths()? {
            let content = fs::read_to_string(&path)?;
            if let Some(needle) = needle {
                let path_text = self.relative(&path)?;
                if !content.to_lowercase().contains(&needle.to_lowercase())
                    && !path_text.to_lowercase().contains(&needle.to_lowercase())
                {
                    continue;
                }
            }
            notes.push(self.meta_from(&path, &content)?);
        }

        notes.sort_by(|a, b| b.modified.cmp(&a.modified));
        Ok(notes)
    }

    pub fn read_note(&self, relative: &str) -> Result<Note> {
        let path = self.resolve(relative)?;
        if !path.is_file() {
            return Err(CoreError::NoteNotFound(relative.to_string()));
        }
        let content = fs::read_to_string(&path)?;
        Ok(Note {
            meta: self.meta_from(&path, &content)?,
            content,
        })
    }

    pub fn write_note(&self, relative: &str, content: &str) -> Result<NoteMeta> {
        let path = self.resolve(relative)?;
        if !path.is_file() {
            return Err(CoreError::NoteNotFound(relative.to_string()));
        }
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }

        let (content, _) = frontmatter::ensure_id(content)?;
        atomic_write(&path, content.as_bytes())?;
        self.meta_from(&path, &content)
    }

    pub fn create_note(&self, folder: Option<&str>, title: Option<&str>) -> Result<Note> {
        let title = title
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .unwrap_or("Untitled");
        let safe_title = sanitize_filename(title);
        let folder = folder.map(str::trim).filter(|f| !f.is_empty());

        let directory = match folder {
            Some(folder) => {
                let path = self.resolve(folder)?;
                fs::create_dir_all(&path)?;
                path
            }
            None => self.root.clone(),
        };

        let mut candidate = directory.join(format!("{safe_title}.md"));
        let mut counter = 2;
        while candidate.exists() {
            candidate = directory.join(format!("{safe_title}-{counter}.md"));
            counter += 1;
        }

        let body = format!("# {title}\n\n");
        let (content, _) = frontmatter::ensure_id(&body)?;
        fs::write(&candidate, content)?;

        self.read_note(&self.relative(&candidate)?)
    }

    pub fn rename_note(&self, from: &str, to: &str) -> Result<NoteMeta> {
        let source = self.resolve(from)?;
        let target = self.resolve(to)?;
        if !source.is_file() {
            return Err(CoreError::NoteNotFound(from.to_string()));
        }
        if target.exists() {
            return Err(CoreError::NoteAlreadyExists(to.to_string()));
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::rename(&source, &target)?;
        let content = fs::read_to_string(&target)?;
        self.meta_from(&target, &content)
    }

    pub fn delete_note(&self, relative: &str) -> Result<()> {
        let path = self.resolve(relative)?;
        if !path.is_file() {
            return Err(CoreError::NoteNotFound(relative.to_string()));
        }
        fs::remove_file(path)?;
        Ok(())
    }

    fn canvas_paths(&self) -> Result<Vec<PathBuf>> {
        let mut paths = Vec::new();
        for entry in WalkDir::new(&self.root)
            .min_depth(1)
            .follow_links(false)
            .into_iter()
            .filter_map(|entry| entry.ok())
        {
            let path = entry.path();
            if !entry.file_type().is_file()
                || !path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("canvas"))
                || self.is_ignored(path)
            {
                continue;
            }
            paths.push(path.to_path_buf());
        }
        paths.sort();
        Ok(paths)
    }

    fn canvas_meta(&self, path: &Path) -> Result<CanvasMeta> {
        Ok(CanvasMeta {
            path: self.relative(path)?,
            name: path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("Untitled")
                .to_string(),
        })
    }

    pub fn list_canvases(&self) -> Result<Vec<CanvasMeta>> {
        self.canvas_paths()?
            .iter()
            .map(|path| self.canvas_meta(path))
            .collect()
    }

    pub fn read_canvas(&self, relative: &str) -> Result<String> {
        let path = self.resolve(relative)?;
        if !path.is_file() {
            return Err(CoreError::NoteNotFound(relative.to_string()));
        }
        Ok(fs::read_to_string(path)?)
    }

    pub fn write_canvas(&self, relative: &str, content: &str) -> Result<CanvasMeta> {
        let path = self.resolve(relative)?;
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        atomic_write(&path, content.as_bytes())?;
        self.canvas_meta(&path)
    }

    pub fn create_canvas(&self, title: Option<&str>) -> Result<CanvasMeta> {
        let title = title
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .unwrap_or("Untitled canvas");
        let safe_title = sanitize_filename(title);
        let mut candidate = self.root.join(format!("{safe_title}.canvas"));
        let mut counter = 2;
        while candidate.exists() {
            candidate = self.root.join(format!("{safe_title}-{counter}.canvas"));
            counter += 1;
        }
        self.write_canvas(
            &self.relative(&candidate)?,
            "{\n  \"nodes\": [],\n  \"edges\": []\n}\n",
        )
    }

    fn meta_from(&self, path: &Path, content: &str) -> Result<NoteMeta> {
        let metadata = fs::metadata(path)?;
        let modified = metadata
            .modified()?
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        let modified = DateTime::from_timestamp(modified as i64, 0)
            .unwrap_or_default()
            .to_rfc3339();

        Ok(NoteMeta {
            path: self.relative(path)?,
            title: frontmatter::title(content, path),
            modified,
            size: metadata.len(),
            hash: hash(content),
            tags: frontmatter::tags(content),
        })
    }
}

pub fn default_vault_path() -> Result<PathBuf> {
    let base = dirs::document_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."));
    let path = base.join("Marknotes");
    fs::create_dir_all(&path)?;
    Ok(path)
}

fn hash(content: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(content.as_bytes());
    hex_lower(&hasher.finalize()[..])
}

fn sanitize_filename(title: &str) -> String {
    let sanitized: String = title
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '-',
            c if c.is_control() => '-',
            c => c,
        })
        .collect();
    let sanitized = sanitized.trim().trim_matches('.').replace("  ", " ");
    if sanitized.is_empty() {
        "Untitled".to_string()
    } else {
        sanitized
    }
}

fn atomic_write(path: &Path, bytes: &[u8]) -> Result<()> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let temp = path.with_extension(format!("marknotes-tmp-{stamp}"));
    fs::write(&temp, bytes)?;

    let backup = path.with_extension("marknotes-backup");
    if path.exists() {
        if backup.exists() {
            fs::remove_file(&backup)?;
        }
        fs::rename(path, &backup)?;
    }

    match fs::rename(&temp, path) {
        Ok(()) => {
            if backup.exists() {
                fs::remove_file(backup)?;
            }
            Ok(())
        }
        Err(error) => {
            if backup.exists() {
                fs::rename(&backup, path)?;
            }
            if temp.exists() {
                fs::remove_file(temp)?;
            }
            Err(error.into())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ulid::Ulid;

    #[test]
    fn creates_and_reads_note() {
        let root = std::env::temp_dir().join(format!("marknotes-test-{}", Ulid::generate()));
        let vault = Vault::open(&root).unwrap();
        let note = vault.create_note(None, Some("Test Note")).unwrap();
        assert_eq!(note.meta.title, "Test Note");
        assert!(note.content.contains("id: 01"));

        let read = vault.read_note(&note.meta.path).unwrap();
        assert_eq!(read.content, note.content);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn rejects_parent_path() {
        let root = std::env::temp_dir().join(format!("marknotes-test-{}", Ulid::generate()));
        let vault = Vault::open(&root).unwrap();
        assert!(vault.resolve("../secret.md").is_err());
        fs::remove_dir_all(root).unwrap();
    }
}
