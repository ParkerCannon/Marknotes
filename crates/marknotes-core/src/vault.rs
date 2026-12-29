use crate::{
    error::{CoreError, Result},
    frontmatter, hex_lower,
    model::{CanvasMeta, ExportResult, FolderMeta, Note, NoteMeta, VaultInfo},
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

    /// Lists every visible folder in the vault, including empty folders and folders
    /// nested inside other folders. Hidden dot-folders and Marknotes' own backup
    /// folder use the same ignore rules as notes.
    pub fn list_folders(&self) -> Result<Vec<FolderMeta>> {
        let mut folders = Vec::new();
        for entry in WalkDir::new(&self.root)
            .min_depth(1)
            .follow_links(false)
            .into_iter()
            .filter_entry(|entry| entry.depth() == 0 || !self.is_ignored(entry.path()))
            .filter_map(|entry| entry.ok())
        {
            if !entry.file_type().is_dir() {
                continue;
            }

            let path = self.relative(entry.path())?;
            let (parent, name) = match path.rsplit_once('/') {
                Some((parent, name)) => (Some(parent.to_string()), name.to_string()),
                None => (None, path.clone()),
            };
            folders.push(FolderMeta { path, name, parent });
        }

        folders.sort_by(|a, b| {
            a.path
                .to_lowercase()
                .cmp(&b.path.to_lowercase())
                .then_with(|| a.path.cmp(&b.path))
        });
        Ok(folders)
    }

    /// Copies every visible file and folder (including empty folders) into an
    /// empty destination directory, producing a plain portable vault.
    pub fn export_to(&self, target: impl AsRef<Path>) -> Result<ExportResult> {
        let target = target.as_ref();
        if target.exists() {
            if !target.is_dir() || fs::read_dir(target)?.next().is_some() {
                return Err(CoreError::InvalidVaultPath(format!(
                    "Choose an empty folder to export into: {}",
                    target.display()
                )));
            }
        } else {
            fs::create_dir_all(target)?;
        }
        if let (Ok(root), Ok(dest)) = (self.root.canonicalize(), target.canonicalize()) {
            if dest.starts_with(&root) || root.starts_with(&dest) {
                return Err(CoreError::InvalidVaultPath(
                    "The export folder cannot overlap the vault".to_string(),
                ));
            }
        }

        let mut files = 0;
        let mut folders = 0;
        for entry in WalkDir::new(&self.root)
            .min_depth(1)
            .follow_links(false)
            .into_iter()
            .filter_entry(|entry| entry.depth() == 0 || !self.is_ignored(entry.path()))
            .filter_map(|entry| entry.ok())
        {
            let relative = self.relative(entry.path())?;
            let destination = target.join(&relative);
            if entry.file_type().is_dir() {
                fs::create_dir_all(&destination)?;
                folders += 1;
            } else if entry.file_type().is_file() {
                if let Some(parent) = destination.parent() {
                    fs::create_dir_all(parent)?;
                }
                fs::copy(entry.path(), &destination)?;
                files += 1;
            }
        }
        Ok(ExportResult {
            path: target.to_string_lossy().to_string(),
            files,
            folders,
        })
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

    /// Sets or clears the note's graph color in frontmatter without rewriting
    /// the rest of the note.
    pub fn set_note_color(&self, relative: &str, color: Option<&str>) -> Result<NoteMeta> {
        let path = self.resolve(relative)?;
        if !path.is_file() {
            return Err(CoreError::NoteNotFound(relative.to_string()));
        }
        let content = fs::read_to_string(&path)?;
        let updated = frontmatter::set_color(&content, color)?;
        self.write_note(relative, &updated)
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
            color: frontmatter::color(content),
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

/// Turns user-provided vault locations into a filesystem path. This accepts a
/// normal folder path as well as Windows Explorer search links such as
/// `search-ms:displayname=Search%20Results...&crumb=location:C%3A%5C%5CVault`.
pub fn normalize_vault_path(input: &str) -> Result<String> {
    let trimmed = input.trim().trim_matches(|c| c == '"' || c == '\'').trim();
    if trimmed.is_empty() {
        return Err(CoreError::InvalidVaultPath(
            "Vault path cannot be empty".to_string(),
        ));
    }

    let path = if trimmed
        .as_bytes()
        .get(.."search-ms:".len())
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case(b"search-ms:"))
    {
        search_uri_location(trimmed).ok_or_else(|| {
            CoreError::InvalidVaultPath(format!(
                "Search link does not contain a crumb=location folder: {trimmed}"
            ))
        })?
    } else {
        trimmed.to_string()
    };

    let path = normalize_windows_separators(path.trim());
    if path.is_empty() {
        return Err(CoreError::InvalidVaultPath(
            "Vault path cannot be empty".to_string(),
        ));
    }
    Ok(path)
}

fn search_uri_location(uri: &str) -> Option<String> {
    let body = uri.get("search-ms:".len()..)?;
    let query = body.strip_prefix('?').unwrap_or(body);
    for part in query.split('&') {
        let Some((key, value)) = part.split_once('=') else {
            continue;
        };
        if !key.eq_ignore_ascii_case("crumb") {
            continue;
        }
        let decoded = percent_decode(value);
        let lower = decoded.to_ascii_lowercase();
        if lower.starts_with("location:") {
            let location = decoded["location:".len()..].trim();
            if !location.is_empty() {
                return Some(location.to_string());
            }
        }
    }
    None
}

fn percent_decode(value: &str) -> String {
    fn hex(byte: u8) -> Option<u8> {
        match byte {
            b'0'..=b'9' => Some(byte - b'0'),
            b'a'..=b'f' => Some(byte - b'a' + 10),
            b'A'..=b'F' => Some(byte - b'A' + 10),
            _ => None,
        }
    }

    let bytes = value.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            if let (Some(high), Some(low)) = (hex(bytes[index + 1]), hex(bytes[index + 2])) {
                decoded.push(high * 16 + low);
                index += 3;
                continue;
            }
        }
        decoded.push(bytes[index]);
        index += 1;
    }
    String::from_utf8_lossy(&decoded).into_owned()
}

fn normalize_windows_separators(path: &str) -> String {
    let looks_windows =
        path.as_bytes().get(1) == Some(&b':') || path.starts_with("\\\\") || path.starts_with("//");
    if !looks_windows {
        return path.to_string();
    }

    let unc = path.starts_with("\\\\") || path.starts_with("//");
    let body = if unc { &path[2..] } else { path };
    let mut normalized = String::with_capacity(path.len());
    let mut previous_separator = false;
    for ch in body.chars() {
        if ch == '\\' || ch == '/' {
            if !previous_separator {
                normalized.push('\\');
            }
            previous_separator = true;
        } else {
            normalized.push(ch);
            previous_separator = false;
        }
    }

    if unc {
        let trimmed = normalized.trim_end_matches('\\');
        format!("\\\\{trimmed}")
    } else {
        // Keep a drive root such as `C:\` intact, but drop a trailing separator
        // from normal folders like `C:\Vault\`.
        if normalized.len() > 3 && normalized.ends_with('\\') {
            normalized.pop();
        }
        normalized
    }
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

    #[test]
    fn exports_plain_vault_including_empty_folders() {
        let root = std::env::temp_dir().join(format!("marknotes-test-{}", Ulid::generate()));
        let export = std::env::temp_dir().join(format!("marknotes-export-{}", Ulid::generate()));
        let vault = Vault::open(&root).unwrap();
        fs::create_dir_all(root.join("Projects").join("Empty Child")).unwrap();
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        fs::write(root.join("Root.md"), "# Root\n").unwrap();
        fs::write(root.join("Projects").join("Plan.md"), "# Plan\n").unwrap();
        fs::write(root.join(".obsidian").join("Hidden.md"), "# Hidden\n").unwrap();

        let result = vault.export_to(&export).unwrap();
        assert_eq!(result.files, 2);
        assert_eq!(result.folders, 2);
        assert_eq!(fs::read_to_string(export.join("Projects").join("Plan.md")).unwrap(), "# Plan\n");
        assert!(export.join("Projects").join("Empty Child").is_dir());
        assert!(!export.join(".obsidian").exists());
        assert!(vault.export_to(&export).is_err());

        fs::remove_dir_all(root).unwrap();
        fs::remove_dir_all(export).unwrap();
    }

    #[test]
    fn lists_empty_and_nested_folders() {
        let root = std::env::temp_dir().join(format!("marknotes-test-{}", Ulid::generate()));
        let vault = Vault::open(&root).unwrap();
        fs::create_dir_all(root.join("Empty")).unwrap();
        fs::create_dir_all(root.join("Projects").join("2026").join("Ideas")).unwrap();
        fs::create_dir_all(root.join("Projects").join("Empty child")).unwrap();
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        fs::create_dir_all(root.join(".obsidian").join("plugins")).unwrap();
        fs::create_dir_all(root.join("Marknotes Backups")).unwrap();
        fs::write(root.join("Root.md"), "# Root\n").unwrap();
        fs::write(root.join("Projects").join("Plan.md"), "# Plan\n").unwrap();
        fs::write(root.join(".obsidian").join("Hidden.md"), "# Hidden\n").unwrap();

        let folders = vault.list_folders().unwrap();
        let entries: Vec<(String, String, Option<String>)> = folders
            .into_iter()
            .map(|folder| (folder.path, folder.name, folder.parent))
            .collect();
        let paths: Vec<&str> = entries.iter().map(|(path, _, _)| path.as_str()).collect();

        assert_eq!(
            paths,
            vec![
                "Empty",
                "Projects",
                "Projects/2026",
                "Projects/2026/Ideas",
                "Projects/Empty child",
            ]
        );
        assert!(entries.contains(&(
            "Projects/2026/Ideas".to_string(),
            "Ideas".to_string(),
            Some("Projects/2026".to_string())
        )));
        assert!(entries.contains(&("Projects".to_string(), "Projects".to_string(), None)));

        let notes: Vec<String> = vault
            .list_notes(None)
            .unwrap()
            .into_iter()
            .map(|note| note.path)
            .collect();
        assert_eq!(notes.len(), 2);
        assert!(notes.contains(&"Root.md".to_string()));
        assert!(notes.contains(&"Projects/Plan.md".to_string()));
        assert!(!notes.iter().any(|path| path.contains(".obsidian")));

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn normalizes_windows_search_links_to_a_vault_path() {
        assert_eq!(
            normalize_vault_path(
                r"search-ms:displayname=Search%20Results%20in%20Local%20Disk%20(C%3A)&crumb=location:C%3A%5C\Obsidian Vault"
            )
            .unwrap(),
            r"C:\Obsidian Vault"
        );
        assert_eq!(
            normalize_vault_path(
                "search-ms:displayname=Search%20Results&crumb=location:C%3A%5C%5CObsidian%20Vault"
            )
            .unwrap(),
            r"C:\Obsidian Vault"
        );
        assert_eq!(
            normalize_vault_path(r#"  "C:\Obsidian Vault\"  "#).unwrap(),
            r"C:\Obsidian Vault"
        );
        assert_eq!(
            normalize_vault_path("C:/Obsidian Vault").unwrap(),
            r"C:\Obsidian Vault"
        );
        assert_eq!(
            normalize_vault_path("/home/demo/Vault").unwrap(),
            "/home/demo/Vault"
        );
        assert!(normalize_vault_path("search-ms:displayname=NoLocation").is_err());
        assert!(normalize_vault_path("   ").is_err());
    }
}
