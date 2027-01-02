use crate::{
    error::{CoreError, Result},
    frontmatter, hex_lower,
    model::{
        CanvasMeta, ConsolidateResult, ConsolidatedSource, ExportResult, FolderMeta, MoveResult,
        Note, NoteMeta, VaultInfo,
    },
};
use chrono::DateTime;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    path::{Component, Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use walkdir::WalkDir;

const VAULT_METADATA: &str = "marknotes.json";

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
struct VaultMetadata {
    folder_colors: HashMap<String, String>,
}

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

    /// Resolves a vault-relative path to an absolute path after rejecting
    /// traversal, the vault root, and ignored metadata/backup locations.
    pub fn resolve_path(&self, relative: &str) -> Result<PathBuf> {
        let path = self.resolve(relative)?;
        if relative.trim().is_empty() || path == self.root || self.is_ignored(&path) {
            return Err(CoreError::InvalidNotePath(relative.to_string()));
        }
        Ok(path)
    }

    fn metadata_path(&self) -> PathBuf {
        self.root.join(VAULT_METADATA)
    }

    fn load_metadata(&self) -> Result<VaultMetadata> {
        let path = self.metadata_path();
        if !path.exists() {
            return Ok(VaultMetadata::default());
        }
        let raw = fs::read_to_string(path)?;
        Ok(serde_json::from_str(&raw).unwrap_or_default())
    }

    fn save_metadata(&self, metadata: &VaultMetadata) -> Result<()> {
        let bytes = serde_json::to_string_pretty(metadata)?;
        atomic_write(&self.metadata_path(), bytes.as_bytes())
    }

    pub fn set_folder_color(&self, folder: &str, color: Option<&str>) -> Result<FolderMeta> {
        let path = self.resolve(folder)?;
        if folder.trim().is_empty() || !path.is_dir() || self.is_ignored(&path) {
            return Err(CoreError::InvalidVaultPath(format!("Invalid folder: {folder}")));
        }
        let normalized = match color {
            Some(raw) if !raw.trim().is_empty() => Some(
                frontmatter::normalize_color(raw).ok_or_else(|| {
                    CoreError::Frontmatter(format!("Invalid color: {raw}"))
                })?,
            ),
            _ => None,
        };
        let relative = self.relative(&path)?;
        let mut metadata = self.load_metadata()?;
        if let Some(hex) = &normalized {
            metadata.folder_colors.insert(relative.clone(), hex.clone());
        } else {
            metadata.folder_colors.remove(&relative);
        }
        self.save_metadata(&metadata)?;
        Ok(self.folder_meta(&relative, &metadata.folder_colors))
    }

    fn folder_meta(&self, path: &str, colors: &HashMap<String, String>) -> FolderMeta {
        let (parent, name) = match path.rsplit_once('/') {
            Some((parent, name)) => (Some(parent.to_string()), name.to_string()),
            None => (None, path.to_string()),
        };
        FolderMeta {
            path: path.to_string(),
            name,
            parent,
            color: colors.get(path).cloned(),
        }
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
        let metadata = self.load_metadata()?;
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
            folders.push(self.folder_meta(&path, &metadata.folder_colors));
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

    /// Writes a note. `expected_hash` is the hash of the version the caller
    /// loaded; the write is refused if the file has changed since then, or if
    /// the content carries the id of a different note.
    pub fn write_note(
        &self,
        relative: &str,
        content: &str,
        expected_hash: Option<&str>,
    ) -> Result<NoteMeta> {
        let path = self.resolve(relative)?;
        if !path.is_file() {
            return Err(CoreError::NoteNotFound(relative.to_string()));
        }
        let current = fs::read_to_string(&path)?;
        if expected_hash.is_some_and(|expected| expected != hash(&current)) {
            return Err(CoreError::NoteConflict(relative.to_string()));
        }

        let content = match (frontmatter::id(content), frontmatter::id(&current)) {
            (Some(new), Some(old)) if new != old => {
                return Err(CoreError::NoteConflict(format!(
                    "{relative} (the text belongs to a different note)"
                )));
            }
            (None, Some(old)) => frontmatter::with_id(content, &old),
            _ => frontmatter::ensure_id(content)?.0,
        };
        atomic_write(&path, content.as_bytes())?;
        self.meta_from(&path, &content)
    }

    /// Saves content that could not be written to its own note as a new note
    /// beside it, with a new id.
    pub fn save_note_copy(&self, relative: &str, content: &str) -> Result<NoteMeta> {
        let path = self.resolve(relative)?;
        let directory = path.parent().unwrap_or(&self.root).to_path_buf();
        fs::create_dir_all(&directory)?;
        let stem = path
            .file_stem()
            .map(|stem| stem.to_string_lossy().to_string())
            .unwrap_or_else(|| "Untitled".to_string());
        let mut candidate = directory.join(format!("{stem} (unsaved copy).md"));
        let mut counter = 2;
        while candidate.exists() {
            candidate = directory.join(format!("{stem} (unsaved copy {counter}).md"));
            counter += 1;
        }
        let content = frontmatter::with_id(content, &ulid::Ulid::generate().to_string());
        atomic_write(&candidate, content.as_bytes())?;
        self.meta_from(&candidate, &content)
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
        self.write_note(relative, &updated, Some(&hash(&content)))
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

    /// Moves a folder and everything inside it (notes, canvas files, empty
    /// subfolders) into another folder or the vault root, preserving folder
    /// colors.
    pub fn move_folder(&self, from: &str, to_parent: Option<&str>) -> Result<MoveResult> {
        let source = self.resolve(from)?;
        if from.trim().is_empty() || source == self.root || !source.is_dir() || self.is_ignored(&source) {
            return Err(CoreError::InvalidVaultPath(format!("Invalid folder: {from}")));
        }
        let source_rel = self.relative(&source)?;
        let dest_dir = match to_parent.map(str::trim).filter(|parent| !parent.is_empty()) {
            Some(parent) => {
                let path = self.resolve(parent)?;
                if !path.is_dir() || self.is_ignored(&path) {
                    return Err(CoreError::InvalidVaultPath(format!("Invalid destination folder: {parent}")));
                }
                path
            }
            None => self.root.clone(),
        };
        if dest_dir == source || dest_dir.starts_with(&source) {
            return Err(CoreError::InvalidVaultPath(
                "Cannot move a folder into itself or one of its subfolders".to_string(),
            ));
        }
        let dest_rel = self.relative(&dest_dir)?;
        let name = source
            .file_name()
            .map(|name| name.to_string_lossy().to_string())
            .ok_or_else(|| CoreError::InvalidVaultPath(from.to_string()))?;
        let target = dest_dir.join(&name);
        if target.exists() {
            return Err(CoreError::InvalidVaultPath(format!(
                "A folder named {name} already exists there"
            )));
        }
        let target_rel = if dest_rel.is_empty() {
            name.clone()
        } else {
            format!("{dest_rel}/{name}")
        };

        let mut moved_notes = 0;
        for entry in WalkDir::new(&source)
            .min_depth(1)
            .follow_links(false)
            .into_iter()
            .filter_entry(|entry| !self.is_ignored(entry.path()))
            .filter_map(|entry| entry.ok())
        {
            if entry.file_type().is_file()
                && entry.path().extension().is_some_and(|ext| ext.eq_ignore_ascii_case("md"))
            {
                moved_notes += 1;
            }
        }

        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        if let Err(error) = fs::rename(&source, &target) {
            // Windows can refuse rename when a file handle is briefly held; a
            // copy-then-remove fallback still completes the move safely.
            eprintln!("Folder rename failed ({error}), falling back to copy");
            self.copy_tree(&source, &target)?;
            fs::remove_dir_all(&source)?;
        }

        let mut metadata = self.load_metadata()?;
        let mut updated = HashMap::new();
        let prefix = format!("{source_rel}/");
        for (path, color) in metadata.folder_colors {
            if path == source_rel {
                updated.insert(target_rel.clone(), color);
            } else if let Some(rest) = path.strip_prefix(&prefix) {
                updated.insert(format!("{target_rel}/{rest}"), color);
            } else {
                updated.insert(path, color);
            }
        }
        metadata.folder_colors = updated;
        self.save_metadata(&metadata)?;

        Ok(MoveResult {
            from: source_rel,
            to: target_rel,
            moved_notes,
        })
    }

    /// Copies selected source folders into uniquely named subfolders of this
    /// vault, preserving their complete folder structure and leaving sources
    /// untouched.
    pub fn consolidate_sources(&self, sources: &[String]) -> Result<ConsolidateResult> {
        let mut result = ConsolidateResult {
            main_vault: self.root.to_string_lossy().to_string(),
            sources: Vec::new(),
            moved_notes: 0,
            moved_folders: 0,
        };
        let mut metadata = self.load_metadata()?;

        for source_input in sources {
            let source = PathBuf::from(source_input.trim());
            if !source.is_dir() {
                return Err(CoreError::InvalidVaultPath(format!(
                    "Source folder not found: {source_input}"
                )));
            }
            let source = source.canonicalize()?;
            if let Ok(root) = self.root.canonicalize() {
                if source == root || source.starts_with(&root) || root.starts_with(&source) {
                    return Err(CoreError::InvalidVaultPath(
                        "A source folder cannot be the main vault or contain it".to_string(),
                    ));
                }
            }
            let base_name = sanitize_filename(
                &source
                    .file_name()
                    .map(|name| name.to_string_lossy().to_string())
                    .unwrap_or_else(|| "Imported".to_string()),
            );
            let base_name = if base_name.is_empty() { "Imported".to_string() } else { base_name };
            let mut name = base_name.clone();
            let mut counter = 2;
            while self.root.join(&name).exists() {
                name = format!("{base_name}-{counter}");
                counter += 1;
            }
            let target = self.root.join(&name);
            fs::create_dir_all(&target)?;

            let mut notes = 0;
            let mut folders = 0;
            for entry in WalkDir::new(&source)
                .min_depth(1)
                .follow_links(false)
                .into_iter()
                .filter_entry(|entry| !self.is_ignored_path(&source, entry.path()))
                .filter_map(|entry| entry.ok())
            {
                let Ok(relative) = entry.path().strip_prefix(&source) else {
                    continue;
                };
                let destination = target.join(relative);
                if entry.file_type().is_dir() {
                    fs::create_dir_all(&destination)?;
                    folders += 1;
                } else if entry.file_type().is_file() {
                    if let Some(parent) = destination.parent() {
                        fs::create_dir_all(parent)?;
                    }
                    fs::copy(entry.path(), &destination)?;
                    if entry.path().extension().is_some_and(|ext| ext.eq_ignore_ascii_case("md")) {
                        notes += 1;
                    }
                }
            }

            let source_metadata_path = source.join(VAULT_METADATA);
            if source_metadata_path.is_file() {
                if let Ok(raw) = fs::read_to_string(&source_metadata_path) {
                    if let Ok(source_meta) = serde_json::from_str::<VaultMetadata>(&raw) {
                        for (path, color) in source_meta.folder_colors {
                            metadata.folder_colors.insert(format!("{name}/{path}"), color);
                        }
                    }
                }
            }

            result.moved_notes += notes;
            result.moved_folders += folders;
            result.sources.push(ConsolidatedSource {
                source: source.to_string_lossy().to_string(),
                target: name,
                notes,
                folders,
            });
        }
        self.save_metadata(&metadata)?;
        Ok(result)
    }

    fn copy_tree(&self, source: &Path, target: &Path) -> Result<()> {
        fs::create_dir_all(target)?;
        for entry in WalkDir::new(source)
            .min_depth(1)
            .follow_links(false)
            .into_iter()
            .filter_entry(|entry| !self.is_ignored_path(source, entry.path()))
            .filter_map(|entry| entry.ok())
        {
            let Ok(relative) = entry.path().strip_prefix(source) else {
                continue;
            };
            let destination = target.join(relative);
            if entry.file_type().is_dir() {
                fs::create_dir_all(&destination)?;
            } else if entry.file_type().is_file() {
                if let Some(parent) = destination.parent() {
                    fs::create_dir_all(parent)?;
                }
                fs::copy(entry.path(), &destination)?;
            }
        }
        Ok(())
    }

    fn is_ignored_path(&self, root: &Path, path: &Path) -> bool {
        let Ok(relative) = path.strip_prefix(root) else {
            return true;
        };
        relative.components().any(|component| {
            let name = component.as_os_str().to_string_lossy();
            name.starts_with('.') || name == "Marknotes Backups"
        })
    }

    pub fn delete_note(&self, relative: &str) -> Result<()> {
        let path = self.resolve(relative)?;
        if !path.is_file() {
            return Err(CoreError::NoteNotFound(relative.to_string()));
        }
        fs::remove_file(path)?;
        Ok(())
    }

    /// Deletes a folder and everything inside it, and removes its folder color
    /// metadata (including colors of nested folders). Never deletes the vault
    /// root or an ignored metadata/backup folder.
    pub fn delete_folder(&self, relative: &str) -> Result<()> {
        let path = self.resolve(relative)?;
        if relative.trim().is_empty() || path == self.root || !path.is_dir() || self.is_ignored(&path) {
            return Err(CoreError::InvalidVaultPath(format!("Invalid folder: {relative}")));
        }
        let folder_rel = self.relative(&path)?;
        fs::remove_dir_all(&path)?;

        let prefix = format!("{folder_rel}/");
        let mut metadata = self.load_metadata()?;
        let before = metadata.folder_colors.len();
        metadata.folder_colors.retain(|key, _| key != &folder_rel && !key.starts_with(&prefix));
        if metadata.folder_colors.len() != before {
            self.save_metadata(&metadata)?;
        }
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
    fn sets_folder_colors_in_vault_metadata() {
        let root = std::env::temp_dir().join(format!("marknotes-test-{}", Ulid::generate()));
        let vault = Vault::open(&root).unwrap();
        fs::create_dir_all(root.join("Projects").join("2026")).unwrap();

        let colored = vault.set_folder_color("Projects", Some("#4F6F52")).unwrap();
        assert_eq!(colored.color.as_deref(), Some("#4f6f52"));
        let folders = vault.list_folders().unwrap();
        assert_eq!(folders.iter().find(|f| f.path == "Projects").unwrap().color.as_deref(), Some("#4f6f52"));
        assert_eq!(folders.iter().find(|f| f.path == "Projects/2026").unwrap().color, None);
        assert!(vault.set_folder_color("Projects", Some("not-a-color")).is_err());
        let cleared = vault.set_folder_color("Projects", None).unwrap();
        assert_eq!(cleared.color, None);
        assert!(!root.join("marknotes.json").exists() || vault.list_folders().unwrap().iter().all(|f| f.color.is_none()));

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn moves_folder_with_notes_subfolders_and_colors() {
        let root = std::env::temp_dir().join(format!("marknotes-test-{}", Ulid::generate()));
        let vault = Vault::open(&root).unwrap();
        fs::create_dir_all(root.join("Moving").join("Sub").join("Empty")).unwrap();
        fs::create_dir_all(root.join("Destination")).unwrap();
        fs::write(root.join("Moving").join("A.md"), "# A\n").unwrap();
        fs::write(root.join("Moving").join("Sub").join("B.md"), "# B\n").unwrap();
        vault.set_folder_color("Moving", Some("#3f6b8a")).unwrap();
        vault.set_folder_color("Moving/Sub", Some("#7c4f86")).unwrap();

        assert!(vault.move_folder("Moving", Some("Moving/Sub")).is_err());
        assert!(vault.move_folder("Moving", Some("Missing")).is_err());
        let moved = vault.move_folder("Moving", Some("Destination")).unwrap();
        assert_eq!(moved.to, "Destination/Moving");
        assert_eq!(moved.moved_notes, 2);
        assert!(root.join("Destination/Moving/Sub/Empty").is_dir());
        assert!(root.join("Destination/Moving/Sub/B.md").is_file());
        assert!(!root.join("Moving").exists());
        let folders = vault.list_folders().unwrap();
        assert_eq!(
            folders.iter().find(|f| f.path == "Destination/Moving").unwrap().color.as_deref(),
            Some("#3f6b8a")
        );
        assert_eq!(
            folders.iter().find(|f| f.path == "Destination/Moving/Sub").unwrap().color.as_deref(),
            Some("#7c4f86")
        );
        let graph = vault.graph(None, 1, 100).unwrap();
        assert!(graph.edges.iter().any(|e| e.kind == "contains"
            && e.source == "Destination"
            && e.target == "Destination/Moving"));

        assert!(vault.move_folder("Destination/Moving", Some("Destination")).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn refuses_to_overwrite_a_note_with_another_notes_text() {
        let root = std::env::temp_dir().join(format!("marknotes-write-{}", Ulid::generate()));
        let vault = Vault::open(&root).unwrap();
        fs::write(root.join("A.md"), "---\nid: AAA\n---\nAlpha\n").unwrap();
        fs::write(root.join("B.md"), "---\nid: BBB\n---\nBeta\n").unwrap();
        fs::write(root.join("Plain.md"), "Plain\n").unwrap();
        let a = vault.read_note("A.md").unwrap();
        let b = vault.read_note("B.md").unwrap();

        assert!(matches!(
            vault.write_note("B.md", &a.content, Some(&b.meta.hash)),
            Err(CoreError::NoteConflict(_))
        ));
        assert!(matches!(
            vault.write_note("B.md", "Plain\n", Some(&a.meta.hash)),
            Err(CoreError::NoteConflict(_))
        ));
        assert_eq!(fs::read_to_string(root.join("B.md")).unwrap(), b.content);

        // A note without an id gets one on first save and keeps it afterwards.
        let plain = vault.read_note("Plain.md").unwrap();
        let first = vault.write_note("Plain.md", "Edit 1\n", Some(&plain.meta.hash)).unwrap();
        let id = frontmatter::id(&fs::read_to_string(root.join("Plain.md")).unwrap()).unwrap();
        assert!(vault.write_note("Plain.md", "Stale\n", Some(&plain.meta.hash)).is_err());
        vault.write_note("Plain.md", "Edit 2\n", Some(&first.hash)).unwrap();
        let saved = fs::read_to_string(root.join("Plain.md")).unwrap();
        assert_eq!(frontmatter::id(&saved).unwrap(), id);
        assert!(saved.ends_with("Edit 2\n"));

        let copy = vault.save_note_copy("B.md", "---\nid: BBB\ncolor: \"#4f6f52\"\n---\nMine\n").unwrap();
        assert_eq!(copy.path, "B (unsaved copy).md");
        let copied = fs::read_to_string(root.join(&copy.path)).unwrap();
        assert_ne!(frontmatter::id(&copied).unwrap(), "BBB");
        assert!(copied.contains("#4f6f52") && copied.ends_with("Mine\n"));
        assert_eq!(fs::read_to_string(root.join("B.md")).unwrap(), b.content);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn deletes_folder_with_notes_and_color_metadata() {
        let root = std::env::temp_dir().join(format!("marknotes-delete-{}", Ulid::generate()));
        let vault = Vault::open(&root).unwrap();
        fs::create_dir_all(root.join("Trash").join("Sub").join("Empty")).unwrap();
        fs::create_dir_all(root.join("Keep")).unwrap();
        fs::write(root.join("Trash").join("A.md"), "# A\n").unwrap();
        fs::write(root.join("Trash/Sub/B.md"), "# B\n").unwrap();
        fs::write(root.join("Keep/C.md"), "# C\n").unwrap();
        vault.set_folder_color("Trash", Some("#b5544c")).unwrap();
        vault.set_folder_color("Trash/Sub", Some("#3f6b8a")).unwrap();
        vault.set_folder_color("Keep", Some("#4f6f52")).unwrap();

        assert!(vault.delete_folder("").is_err());
        assert!(vault.delete_folder("Missing").is_err());
        assert!(vault.delete_folder("Marknotes Backups").is_err());
        vault.delete_folder("Trash").unwrap();

        assert!(!root.join("Trash").exists());
        assert!(root.join("Keep/C.md").is_file());
        let folders = vault.list_folders().unwrap();
        assert_eq!(folders.len(), 1);
        assert_eq!(folders[0].path, "Keep");
        assert_eq!(folders[0].color.as_deref(), Some("#4f6f52"));
        let metadata = vault.load_metadata().unwrap();
        assert_eq!(metadata.folder_colors.len(), 1);
        assert!(!metadata.folder_colors.contains_key("Trash"));
        assert!(!metadata.folder_colors.contains_key("Trash/Sub"));

        let graph = vault.graph(None, 1, 100).unwrap();
        assert_eq!(graph.nodes.iter().filter(|n| n.kind == "note").count(), 1);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn consolidates_multiple_folders_into_main_vault() {
        let base = std::env::temp_dir().join(format!("marknotes-consolidate-{}", Ulid::generate()));
        let main = base.join("Marknotes");
        let source_one = base.join("one").join("Work");
        let source_two = base.join("two").join("Work");
        let alt = base.join("Ideas");
        fs::create_dir_all(source_one.join("Nested").join("Empty")).unwrap();
        fs::create_dir_all(source_two.join("Empty Leaf")).unwrap();
        fs::create_dir_all(alt.join("Empty Leaf")).unwrap();
        fs::create_dir_all(source_one.join(".obsidian")).unwrap();
        fs::write(source_one.join("Root.md"), "# Root\n").unwrap();
        fs::write(source_one.join("Nested").join("Note.md"), "# Note\n").unwrap();
        fs::write(source_one.join(".obsidian").join("Hidden.md"), "# Hidden\n").unwrap();
        fs::write(source_two.join("Second.md"), "# Second\n").unwrap();
        fs::write(alt.join("Idea.md"), "# Idea\n").unwrap();

        let vault = Vault::open(&main).unwrap();
        let result = vault
            .consolidate_sources(&[
                source_one.to_string_lossy().to_string(),
                source_two.to_string_lossy().to_string(),
                alt.to_string_lossy().to_string(),
            ])
            .unwrap();
        assert_eq!(result.sources.len(), 3);
        assert_eq!(result.moved_notes, 4);
        assert_eq!(result.sources[0].target, "Work");
        assert_eq!(result.sources[1].target, "Work-2");
        assert_eq!(result.sources[2].target, "Ideas");
        assert!(main.join("Work-2/Second.md").is_file());
        assert!(main.join("Work/Nested/Empty").is_dir());
        assert!(main.join("Work/Nested/Note.md").is_file());
        assert!(main.join("Ideas/Empty Leaf").is_dir());
        assert!(!main.join("Work/.obsidian").exists());
        assert!(source_one.join("Root.md").is_file());

        fs::remove_dir_all(base).unwrap();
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
