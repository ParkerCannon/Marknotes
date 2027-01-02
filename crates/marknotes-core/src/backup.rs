use crate::{
    error::{CoreError, Result},
    hex_lower,
};
use age::secrecy::{ExposeSecret, SecretString};
use chrono::Local;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::{Read, Write},
    path::{Component, Path, PathBuf},
};
use walkdir::WalkDir;

const BATCH_MANIFEST: &str = ".marknotes-batch.json";
const HISTORY_FOLDER: &str = "Marknotes History";
const HISTORY_DAYS: usize = 30;

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum BackupMode {
    Daily,
    Continuous,
}

#[derive(Debug, Clone, Copy, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum BackupKind {
    #[default]
    Plain,
    Encrypted,
}

#[derive(Debug, Clone, Copy, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum BackupEncryption {
    #[default]
    Identity,
    Passphrase,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct BackupSettings {
    pub enabled: bool,
    pub folder: String,
    pub mode: BackupMode,
    pub kind: BackupKind,
    pub encryption: BackupEncryption,
    pub identity: String,
    pub recipient: String,
    pub last_snapshot: Option<String>,
    pub last_batch: Option<String>,
    pub hashes: HashMap<String, String>,
    pub dirs: Vec<String>,
}

impl Default for BackupSettings {
    fn default() -> Self {
        #[allow(deprecated)]
        let identity = age::x25519::Identity::generate();
        let recipient = identity.to_public().to_string();
        Self {
            enabled: false,
            folder: String::new(),
            mode: BackupMode::Daily,
            kind: BackupKind::Plain,
            encryption: BackupEncryption::Identity,
            identity: identity.to_string().expose_secret().to_string(),
            recipient,
            last_snapshot: None,
            last_batch: None,
            hashes: HashMap::new(),
            dirs: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupStatus {
    pub enabled: bool,
    pub folder: String,
    pub mode: BackupMode,
    pub kind: BackupKind,
    pub encryption: BackupEncryption,
    pub recipient: String,
    pub last_snapshot: Option<String>,
    pub last_batch: Option<String>,
    pub snapshot_count: usize,
    pub batch_count: usize,
    pub pending_changes: usize,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupResult {
    pub created: bool,
    pub kind: String,
    pub path: String,
    pub message: String,
    pub pending_changes: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct BatchManifest {
    #[serde(default)]
    deletes: Vec<String>,
}

pub fn settings_path() -> Result<PathBuf> {
    let base = dirs::data_dir()
        .ok_or_else(|| CoreError::Backup("Could not find app data directory".to_string()))?;
    let directory = base.join("Marknotes");
    fs::create_dir_all(&directory)?;
    Ok(directory.join("backup.json"))
}

pub fn load_settings() -> Result<BackupSettings> {
    load_settings_from(&settings_path()?)
}

pub fn save_settings(settings: &BackupSettings) -> Result<()> {
    save_settings_to(&settings_path()?, settings)
}

pub fn configure(root: &Path, folder: String, enabled: bool, mode: BackupMode) -> Result<BackupSettings> {
    configure_with(root, &settings_path()?, folder, enabled, mode)
}

pub fn status(root: &Path) -> Result<BackupStatus> {
    status_with(root, &settings_path()?)
}

pub fn backup_now(root: &Path, mode: BackupMode, passphrase: Option<&str>) -> Result<BackupResult> {
    backup_now_with(root, &settings_path()?, mode, passphrase)
}

pub fn set_backup_kind(kind: BackupKind) -> Result<BackupSettings> {
    let path = settings_path()?;
    let mut settings = load_settings_from(&path)?;
    settings.kind = kind;
    save_settings_to(&path, &settings)?;
    Ok(settings)
}

pub fn set_encryption(encryption: BackupEncryption) -> Result<BackupSettings> {
    let path = settings_path()?;
    let mut settings = load_settings_from(&path)?;
    settings.encryption = encryption;
    save_settings_to(&path, &settings)?;
    Ok(settings)
}

pub fn import_identity(identity: &str) -> Result<BackupSettings> {
    import_identity_in(&settings_path()?, identity)
}

pub fn import_identity_in(path: &Path, identity: &str) -> Result<BackupSettings> {
    let mut settings = load_settings_from(path)?;
    let parsed: age::x25519::Identity = identity
        .trim()
        .parse()
        .map_err(|error| CoreError::Backup(format!("Invalid recovery identity: {error}")))?;
    settings.identity = identity.trim().to_string();
    settings.recipient = parsed.to_public().to_string();
    save_settings_to(path, &settings)?;
    Ok(settings)
}

pub fn restore(archive: &Path, target: &Path, passphrase: Option<&str>) -> Result<String> {
    restore_with(&settings_path()?, archive, target, passphrase)
}

pub fn restore_plain(folder: &Path, target: &Path) -> Result<String> {
    restore_plain_with(&plain_mirror_for(folder), target, &settings_path()?)
}

pub fn restore_latest(
    backup_folder: &Path,
    target: &Path,
    passphrase: Option<&str>,
) -> Result<String> {
    restore_latest_with(&settings_path()?, backup_folder, target, passphrase)
}

fn configure_with(
    root: &Path,
    path: &Path,
    folder: String,
    enabled: bool,
    mode: BackupMode,
) -> Result<BackupSettings> {
    let trimmed = folder.trim();
    if trimmed.is_empty() {
        return Err(CoreError::Backup("Choose a backup folder first".to_string()));
    }
    let folder_path = PathBuf::from(trimmed);
    if let (Ok(root), Ok(folder)) = (root.canonicalize(), folder_path.canonicalize()) {
        if folder.starts_with(root) {
            return Err(CoreError::Backup(
                "The backup folder must be outside the vault".to_string(),
            ));
        }
    }
    fs::create_dir_all(&folder_path)?;

    let mut settings = load_settings_from(path)?;
    settings.folder = folder_path.to_string_lossy().to_string();
    settings.enabled = enabled;
    settings.mode = mode;
    save_settings_to(path, &settings)?;
    Ok(settings)
}

fn status_with(root: &Path, path: &Path) -> Result<BackupStatus> {
    let settings = load_settings_from(path)?;
    let folder = PathBuf::from(&settings.folder);
    let (snapshot_count, batch_count) = count_archives(&folder);
    let pending_changes = if settings.enabled && folder.is_dir() {
        pending_changes(root, &settings)?
    } else {
        0
    };

    Ok(BackupStatus {
        enabled: settings.enabled,
        folder: settings.folder,
        mode: settings.mode,
        kind: settings.kind,
        encryption: settings.encryption,
        recipient: settings.recipient,
        last_snapshot: settings.last_snapshot,
        last_batch: settings.last_batch,
        snapshot_count,
        batch_count,
        pending_changes,
    })
}

fn backup_now_with(
    root: &Path,
    path: &Path,
    mode: BackupMode,
    passphrase: Option<&str>,
) -> Result<BackupResult> {
    let mut settings = load_settings_from(path)?;
    if settings.folder.trim().is_empty() {
        return Ok(BackupResult {
            created: false,
            kind: "none".to_string(),
            path: String::new(),
            message: "Choose a backup folder first".to_string(),
            pending_changes: 0,
        });
    }
    if settings.kind == BackupKind::Plain {
        return sync_plain_mirror(root, path, mode);
    }
    if settings.encryption == BackupEncryption::Passphrase
        && passphrase.filter(|value| !value.is_empty()).is_none()
    {
        return Err(CoreError::Backup(
            "Enter your backup passphrase before creating an encrypted backup".to_string(),
        ));
    }

    let folder = PathBuf::from(&settings.folder);
    fs::create_dir_all(&folder)?;
    let files = collect_files(root)?;
    let dirs = collect_dirs(root)?;
    let current = file_hashes(root, &files)?;
    let current_dirs = relative_dirs(root, &dirs)?;

    match mode {
        BackupMode::Daily => {
            let today = Local::now().format("%Y-%m-%d").to_string();
            let today_marker = format!("-{today}T");
            if settings
                .last_snapshot
                .as_deref()
                .is_some_and(|name| name.contains(&today_marker))
            {
                return Ok(BackupResult {
                    created: false,
                    kind: "snapshot".to_string(),
                    path: String::new(),
                    message: "Daily snapshot already exists".to_string(),
                    pending_changes: changed_count(&settings.hashes, &current)
                        + dir_changes(&settings.dirs, &current_dirs),
                });
            }

            let name = format!("marknotes-snapshot-{}.tar.zst.age", timestamp());
            let archive = build_tar(root, &files, &dirs, None)?;
            write_archive(&folder.join(&name), &archive, &settings, passphrase)?;
            settings.last_snapshot = Some(name.clone());
            settings.last_batch = None;
            settings.hashes = current;
            settings.dirs = sorted_dirs(&current_dirs);
            save_settings_to(path, &settings)?;

            Ok(BackupResult {
                created: true,
                kind: "snapshot".to_string(),
                path: name,
                message: "Daily snapshot created".to_string(),
                pending_changes: 0,
            })
        }
        BackupMode::Continuous => {
            let mut changed_files = Vec::new();
            for file in &files {
                let relative = relative_path(root, file)?;
                if settings.hashes.get(&relative) != current.get(&relative) {
                    changed_files.push(file.clone());
                }
            }
            let previous_dirs: HashSet<String> = settings.dirs.iter().cloned().collect();
            let added_dirs: Vec<PathBuf> = dirs
                .iter()
                .filter(|dir| {
                    relative_path(root, dir)
                        .map(|relative| !previous_dirs.contains(&relative))
                        .unwrap_or(false)
                })
                .cloned()
                .collect();
            let mut deletes = Vec::new();
            for old in settings.hashes.keys() {
                if !current.contains_key(old) {
                    deletes.push(old.clone());
                }
            }
            for old in &previous_dirs {
                if !current_dirs.contains(old) {
                    deletes.push(old.clone());
                }
            }
            if changed_files.is_empty() && added_dirs.is_empty() && deletes.is_empty() {
                return Ok(BackupResult {
                    created: false,
                    kind: "batch".to_string(),
                    path: String::new(),
                    message: "No changes to back up".to_string(),
                    pending_changes: 0,
                });
            }

            let name = format!("marknotes-batch-{}.tar.zst.age", timestamp());
            let manifest = BatchManifest { deletes };
            let archive = build_tar(root, &changed_files, &added_dirs, Some(&manifest))?;
            write_archive(&folder.join(&name), &archive, &settings, passphrase)?;
            settings.last_batch = Some(name.clone());
            settings.hashes = current;
            settings.dirs = sorted_dirs(&current_dirs);
            save_settings_to(path, &settings)?;

            Ok(BackupResult {
                created: true,
                kind: "batch".to_string(),
                path: name,
                message: "Incremental backup created".to_string(),
                pending_changes: 0,
            })
        }
    }
}

fn ensure_empty_target(target: &Path) -> Result<()> {
    if target.exists() {
        if !target.is_dir() || fs::read_dir(target)?.next().is_some() {
            return Err(CoreError::Backup(
                "Choose an empty folder to restore into".to_string(),
            ));
        }
    } else {
        fs::create_dir_all(target)?;
    }
    Ok(())
}

fn plain_mirror_for(folder: &Path) -> PathBuf {
    let nested = folder.join("Marknotes Vault");
    if nested.is_dir() {
        nested
    } else {
        folder.to_path_buf()
    }
}

/// Moves a mirrored file into today's history folder before it is replaced or
/// removed, so a damaged note can never destroy its last good backup. The
/// first version replaced each day is the one kept.
fn keep_version(history: &Path, file: &Path, relative: &str, removing: bool) -> Result<()> {
    let mut destination = history.join(relative);
    if destination.exists() {
        if !removing {
            return Ok(());
        }
        let stem = destination.file_stem().unwrap_or_default().to_string_lossy().to_string();
        let extension = destination
            .extension()
            .map(|ext| format!(".{}", ext.to_string_lossy()))
            .unwrap_or_default();
        let time = Local::now().format("%H%M%S%3f");
        destination.set_file_name(format!("{stem} ({time}){extension}"));
    }
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::rename(file, destination)?;
    Ok(())
}

fn update_mirror_file(source: &Path, mirror: &Path, relative: &str, history: &Path) -> Result<()> {
    let destination = mirror.join(relative);
    if destination.is_file() {
        if fs::read(source)? == fs::read(&destination)? {
            return Ok(());
        }
        keep_version(history, &destination, relative, false)?;
    }
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::copy(source, &destination)?;
    Ok(())
}

fn prune_history(folder: &Path) {
    let Ok(entries) = fs::read_dir(folder) else {
        return;
    };
    let mut days: Vec<PathBuf> = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            path.is_dir()
                && path.file_name().is_some_and(|name| {
                    chrono::NaiveDate::parse_from_str(&name.to_string_lossy(), "%Y-%m-%d").is_ok()
                })
        })
        .collect();
    days.sort();
    let excess = days.len().saturating_sub(HISTORY_DAYS);
    for day in days.into_iter().take(excess) {
        let _ = fs::remove_dir_all(day);
    }
}

fn sync_plain_mirror(root: &Path, settings_path: &Path, mode: BackupMode) -> Result<BackupResult> {
    let mut settings = load_settings_from(settings_path)?;
    let folder = PathBuf::from(&settings.folder);
    let mirror = folder.join("Marknotes Vault");
    let history_root = folder.join(HISTORY_FOLDER);
    let history = history_root.join(Local::now().format("%Y-%m-%d").to_string());
    fs::create_dir_all(&mirror)?;
    if let (Ok(root), Ok(mirror)) = (root.canonicalize(), mirror.canonicalize()) {
        if mirror.starts_with(root) {
            return Err(CoreError::Backup(
                "The backup folder is inside this vault. Choose a folder outside it".to_string(),
            ));
        }
    }
    let files = collect_files(root)?;
    let dirs = collect_dirs(root)?;
    let current = file_hashes(root, &files)?;
    let current_dirs = relative_dirs(root, &dirs)?;
    let previous_dirs: HashSet<String> = settings.dirs.iter().cloned().collect();

    let changed_files: Vec<&PathBuf> = files
        .iter()
        .filter(|file| {
            relative_path(root, file)
                .map(|rel| settings.hashes.get(&rel) != current.get(&rel))
                .unwrap_or(false)
        })
        .collect();
    let added_dirs: Vec<PathBuf> = dirs
        .iter()
        .filter(|dir| {
            relative_path(root, dir)
                .map(|rel| !previous_dirs.contains(&rel))
                .unwrap_or(false)
        })
        .cloned()
        .collect();
    let mut deletes: Vec<String> = settings
        .hashes
        .keys()
        .filter(|old| !current.contains_key(*old))
        .cloned()
        .collect();
    for old in &previous_dirs {
        if !current_dirs.contains(old) {
            deletes.push(old.clone());
        }
    }
    let pending = changed_files.len() + added_dirs.len() + deletes.len();

    let today_marker = format!("{}T", Local::now().format("%Y-%m-%d"));
    let already_daily = settings
        .last_snapshot
        .as_deref()
        .is_some_and(|name| name.contains(&today_marker));
    if mode == BackupMode::Daily && already_daily {
        return Ok(BackupResult {
            created: false,
            kind: "snapshot".to_string(),
            path: mirror.to_string_lossy().to_string(),
            message: "Daily backup already exists".to_string(),
            pending_changes: pending,
        });
    }
    if pending == 0 && settings.last_snapshot.is_some() {
        return Ok(BackupResult {
            created: false,
            kind: "batch".to_string(),
            path: mirror.to_string_lossy().to_string(),
            message: "No changes to back up".to_string(),
            pending_changes: 0,
        });
    }

    if mode == BackupMode::Daily {
        for dir in &dirs {
            fs::create_dir_all(mirror.join(relative_path(root, dir)?))?;
        }
        for file in &files {
            update_mirror_file(file, &mirror, &relative_path(root, file)?, &history)?;
        }
        prune_mirror(&mirror, &current, &current_dirs, &history)?;
        settings.last_snapshot = Some(timestamp());
        settings.last_batch = None;
    } else {
        for dir in &added_dirs {
            fs::create_dir_all(mirror.join(relative_path(root, dir)?))?;
        }
        for file in changed_files {
            update_mirror_file(file, &mirror, &relative_path(root, file)?, &history)?;
        }
        for relative in &deletes {
            let path = mirror.join(relative);
            if path.is_file() {
                keep_version(&history, &path, relative, true)?;
            } else if path.is_dir() {
                let _ = fs::remove_dir(path);
            }
        }
        settings.last_batch = Some(timestamp());
    }
    prune_history(&history_root);
    settings.hashes = current;
    settings.dirs = sorted_dirs(&current_dirs);
    save_settings_to(settings_path, &settings)?;

    Ok(BackupResult {
        created: true,
        kind: if mode == BackupMode::Daily { "snapshot" } else { "batch" }.to_string(),
        path: mirror.to_string_lossy().to_string(),
        message: "Plain backup updated".to_string(),
        pending_changes: 0,
    })
}

fn prune_mirror(
    mirror: &Path,
    current: &HashMap<String, String>,
    current_dirs: &HashSet<String>,
    history: &Path,
) -> Result<()> {
    for entry in WalkDir::new(mirror)
        .min_depth(1)
        .contents_first(true)
        .follow_links(false)
        .into_iter()
        .filter_map(|entry| entry.ok())
    {
        let Ok(relative) = entry.path().strip_prefix(mirror) else {
            continue;
        };
        let key = relative.to_string_lossy().replace('\\', "/");
        if entry.file_type().is_file() && !current.contains_key(&key) {
            keep_version(history, entry.path(), &key, true)?;
        } else if entry.file_type().is_dir() && !current_dirs.contains(&key) {
            let _ = fs::remove_dir(entry.path());
        }
    }
    Ok(())
}

fn restore_plain_with(mirror: &Path, target: &Path, settings_path: &Path) -> Result<String> {
    let mut settings = load_settings_from(settings_path)?;
    ensure_empty_target(target)?;
    for entry in WalkDir::new(mirror)
        .min_depth(1)
        .follow_links(false)
        .into_iter()
        .filter_map(|entry| entry.ok())
    {
        let Ok(relative) = entry.path().strip_prefix(mirror) else {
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
    let files = collect_files(target)?;
    let dirs = collect_dirs(target)?;
    settings.hashes = file_hashes(target, &files)?;
    settings.dirs = sorted_dirs(&relative_dirs(target, &dirs)?);
    settings.folder = mirror
        .parent()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|| mirror.to_string_lossy().to_string());
    settings.last_snapshot = Some(timestamp());
    settings.last_batch = None;
    save_settings_to(settings_path, &settings)?;
    Ok(format!("Restored plain backup from {}", mirror.display()))
}

fn restore_with(
    settings_path: &Path,
    archive: &Path,
    target: &Path,
    passphrase: Option<&str>,
) -> Result<String> {
    let settings = load_settings_from(settings_path)?;
    ensure_empty_target(target)?;

    let encrypted = fs::read(archive)?;
    let compressed = decrypt_bytes(&encrypted, Some(&settings.identity), passphrase)?;
    let archive_bytes = zstd::stream::decode_all(&compressed[..])?;
    unpack_archive(&archive_bytes, target)?;

    Ok(format!(
        "Restored {}",
        archive
            .file_name()
            .map(|name| name.to_string_lossy().to_string())
            .unwrap_or_else(|| "backup".to_string())
    ))
}

fn restore_latest_with(
    settings_path: &Path,
    backup_folder: &Path,
    target: &Path,
    passphrase: Option<&str>,
) -> Result<String> {
    let mut settings = load_settings_from(settings_path)?;
    ensure_empty_target(target)?;

    let (mut snapshots, mut batches) = (Vec::new(), Vec::new());
    for entry in fs::read_dir(backup_folder)?.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.ends_with(".tar.zst.age") {
            continue;
        }
        if name.starts_with("marknotes-snapshot-") {
            snapshots.push(name);
        } else if name.starts_with("marknotes-batch-") {
            batches.push(name);
        }
    }
    snapshots.sort();
    batches.sort();
    let Some(snapshot) = snapshots.pop() else {
        let mirror = plain_mirror_for(backup_folder);
        if mirror.is_dir() {
            return restore_plain_with(&mirror, target, settings_path);
        }
        return Err(CoreError::Backup(format!(
            "No backup found in {}",
            backup_folder.display()
        )));
    };
    let later_batches: Vec<String> = batches
        .into_iter()
        .filter(|name| archive_timestamp(name) > archive_timestamp(&snapshot))
        .collect();

    let mut archive_names = vec![snapshot.clone()];
    archive_names.extend(later_batches.iter().cloned());
    for name in &archive_names {
        let encrypted = fs::read(backup_folder.join(name))?;
        let compressed = decrypt_bytes(&encrypted, Some(&settings.identity), passphrase)?;
        let archive_bytes = zstd::stream::decode_all(&compressed[..])?;
        unpack_archive(&archive_bytes, target)?;
    }

    // Rebuild the hash/directory baseline so a restored vault continues seamlessly.
    let restored_files = collect_files(target)?;
    let restored_dirs = collect_dirs(target)?;
    settings.folder = backup_folder.to_string_lossy().to_string();
    settings.last_snapshot = Some(snapshot.clone());
    settings.last_batch = later_batches.last().cloned();
    settings.hashes = file_hashes(target, &restored_files)?;
    settings.dirs = sorted_dirs(&relative_dirs(target, &restored_dirs)?);
    save_settings_to(settings_path, &settings)?;

    Ok(format!(
        "Restored {} ({} snapshot + {} batches)",
        target.display(),
        archive_names.len() - later_batches.len(),
        later_batches.len()
    ))
}

fn unpack_archive(archive_bytes: &[u8], target: &Path) -> Result<()> {
    let mut tar = tar::Archive::new(archive_bytes);
    for entry in tar.entries()? {
        let mut entry = entry?;
        entry.unpack_in(target)?;
    }
    apply_batch_deletes(archive_bytes, target)
}

fn load_settings_from(path: &Path) -> Result<BackupSettings> {
    if !path.exists() {
        let settings = BackupSettings::default();
        save_settings_to(path, &settings)?;
        return Ok(settings);
    }
    let raw = fs::read_to_string(path)?;
    Ok(serde_json::from_str(&raw)?)
}

fn save_settings_to(path: &Path, settings: &BackupSettings) -> Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let atomic = path.with_extension("json.tmp");
    fs::write(&atomic, serde_json::to_string_pretty(settings)?)?;
    fs::rename(atomic, path)?;
    Ok(())
}

fn collect_files(root: &Path) -> Result<Vec<PathBuf>> {
    let mut files = Vec::new();
    for entry in WalkDir::new(root)
        .min_depth(1)
        .follow_links(false)
        .into_iter()
        .filter_map(|entry| entry.ok())
    {
        let path = entry.path();
        if !entry.file_type().is_file() || is_ignored(root, path) {
            continue;
        }
        files.push(path.to_path_buf());
    }
    files.sort();
    Ok(files)
}

fn collect_dirs(root: &Path) -> Result<Vec<PathBuf>> {
    let mut dirs = Vec::new();
    for entry in WalkDir::new(root)
        .min_depth(1)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| entry.depth() == 0 || !is_ignored(root, entry.path()))
        .filter_map(|entry| entry.ok())
    {
        if entry.file_type().is_dir() {
            dirs.push(entry.path().to_path_buf());
        }
    }
    dirs.sort();
    Ok(dirs)
}

fn relative_dirs(root: &Path, dirs: &[PathBuf]) -> Result<HashSet<String>> {
    let mut result = HashSet::new();
    for dir in dirs {
        result.insert(relative_path(root, dir)?);
    }
    Ok(result)
}

fn sorted_dirs(dirs: &HashSet<String>) -> Vec<String> {
    let mut result: Vec<String> = dirs.iter().cloned().collect();
    result.sort();
    result
}

fn dir_changes(previous: &[String], current: &HashSet<String>) -> usize {
    let old: HashSet<&str> = previous.iter().map(String::as_str).collect();
    old.symmetric_difference(&current.iter().map(String::as_str).collect::<HashSet<&str>>())
        .count()
}

fn is_ignored(root: &Path, path: &Path) -> bool {
    let Ok(relative) = path.strip_prefix(root) else {
        return true;
    };
    relative.components().any(|component| {
        let name = component.as_os_str().to_string_lossy();
        name.starts_with('.') || name == "Marknotes Backups"
    })
}

fn relative_path(root: &Path, path: &Path) -> Result<String> {
    let relative = path.strip_prefix(root).map_err(|_| {
        CoreError::Backup(format!("File outside vault: {}", path.display()))
    })?;
    Ok(relative.to_string_lossy().replace('\\', "/"))
}

fn file_hashes(root: &Path, files: &[PathBuf]) -> Result<HashMap<String, String>> {
    let mut hashes = HashMap::new();
    for file in files {
        let bytes = fs::read(file)?;
        let mut hasher = Sha256::new();
        hasher.update(&bytes);
        hashes.insert(
            relative_path(root, file)?,
            hex_lower(&hasher.finalize()[..]),
        );
    }
    Ok(hashes)
}

fn changed_count(previous: &HashMap<String, String>, current: &HashMap<String, String>) -> usize {
    current
        .iter()
        .filter(|(path, hash)| previous.get(*path) != Some(*hash))
        .count()
        + previous
            .keys()
            .filter(|path| !current.contains_key(*path))
            .count()
}

fn pending_changes(root: &Path, settings: &BackupSettings) -> Result<usize> {
    let files = collect_files(root)?;
    let dirs = collect_dirs(root)?;
    let current = file_hashes(root, &files)?;
    let current_dirs = relative_dirs(root, &dirs)?;
    Ok(changed_count(&settings.hashes, &current) + dir_changes(&settings.dirs, &current_dirs))
}

fn count_archives(folder: &Path) -> (usize, usize) {
    let mut snapshots = 0;
    let mut batches = 0;
    let Ok(entries) = fs::read_dir(folder) else {
        return (0, 0);
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.ends_with(".tar.zst.age") {
            continue;
        }
        if name.starts_with("marknotes-snapshot-") {
            snapshots += 1;
        } else if name.starts_with("marknotes-batch-") {
            batches += 1;
        }
    }
    (snapshots, batches)
}

fn build_tar(
    root: &Path,
    files: &[PathBuf],
    dirs: &[PathBuf],
    manifest: Option<&BatchManifest>,
) -> Result<Vec<u8>> {
    let mut builder = tar::Builder::new(Vec::new());
    for dir in dirs {
        builder.append_dir(relative_path(root, dir)?, dir)?;
    }
    for file in files {
        let mut handle = fs::File::open(file)?;
        builder.append_file(relative_path(root, file)?, &mut handle)?;
    }
    if let Some(manifest) = manifest {
        let json = serde_json::to_vec(manifest)?;
        let mut header = tar::Header::new_gnu();
        header.set_size(json.len() as u64);
        header.set_mode(0o644);
        header.set_mtime(
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs(),
        );
        header.set_cksum();
        builder.append_data(&mut header, BATCH_MANIFEST, &json[..])?;
    }
    Ok(builder.into_inner()?)
}

fn write_archive(
    path: &Path,
    tar: &[u8],
    settings: &BackupSettings,
    passphrase: Option<&str>,
) -> Result<()> {
    let compressed = zstd::stream::encode_all(tar, 3)?;
    let encrypted = match settings.encryption {
        BackupEncryption::Identity => encrypt(&compressed, &settings.recipient)?,
        BackupEncryption::Passphrase => {
            encrypt_passphrase(&compressed, passphrase.unwrap_or_default())?
        }
    };
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(path, encrypted)?;
    Ok(())
}

#[allow(deprecated)]
fn encrypt(bytes: &[u8], recipient: &str) -> Result<Vec<u8>> {
    let recipient: age::x25519::Recipient = recipient
        .parse()
        .map_err(|error| CoreError::Backup(format!("Invalid backup recipient: {error}")))?;
    let recipients: Vec<&dyn age::Recipient> = vec![&recipient];
    let encryptor = age::Encryptor::with_recipients(recipients.into_iter())?;
    let mut output = Vec::new();
    {
        let mut writer = encryptor.wrap_output(&mut output)?;
        writer.write_all(bytes)?;
        writer.finish()?;
    }
    Ok(output)
}

fn encrypt_passphrase(bytes: &[u8], passphrase: &str) -> Result<Vec<u8>> {
    let secret = SecretString::from(passphrase.to_owned());
    let encryptor = age::Encryptor::with_user_passphrase(secret);
    let mut output = Vec::new();
    {
        let mut writer = encryptor.wrap_output(&mut output)?;
        writer.write_all(bytes)?;
        writer.finish()?;
    }
    Ok(output)
}

fn decrypt_bytes(
    bytes: &[u8],
    identity: Option<&str>,
    passphrase: Option<&str>,
) -> Result<Vec<u8>> {
    let decryptor = age::Decryptor::new(bytes)?;
    let mut output = Vec::new();
    if decryptor.is_scrypt() {
        let passphrase = passphrase
            .filter(|value| !value.is_empty())
            .ok_or_else(|| CoreError::Backup("Enter the backup passphrase".to_string()))?;
        let scrypt = age::scrypt::Identity::new(SecretString::from(passphrase.to_owned()));
        let identities: Vec<&dyn age::Identity> = vec![&scrypt];
        let mut reader = decryptor.decrypt(identities.into_iter())?;
        reader.read_to_end(&mut output)?;
    } else {
        let identity = identity.ok_or_else(|| {
            CoreError::Backup("Import the recovery identity to restore this backup".to_string())
        })?;
        let x25519: age::x25519::Identity = identity
            .parse()
            .map_err(|error| CoreError::Backup(format!("Invalid backup identity: {error}")))?;
        let identities: Vec<&dyn age::Identity> = vec![&x25519];
        let mut reader = decryptor.decrypt(identities.into_iter())?;
        reader.read_to_end(&mut output)?;
    }
    Ok(output)
}

fn apply_batch_deletes(archive: &[u8], target: &Path) -> Result<()> {
    let mut tar = tar::Archive::new(archive);
    for entry in tar.entries()? {
        let mut entry = entry?;
        let path = entry.path()?.into_owned();
        if path.file_name().and_then(|name| name.to_str()) != Some(BATCH_MANIFEST) {
            continue;
        }
        let mut json = String::new();
        entry.read_to_string(&mut json)?;
        let manifest: BatchManifest = serde_json::from_str(&json)?;
        for relative in manifest.deletes {
            let relative = Path::new(&relative);
            if relative
                .components()
                .any(|component| matches!(component, Component::ParentDir | Component::RootDir))
            {
                continue;
            }
            let path = target.join(relative);
            if path.is_file() {
                fs::remove_file(path)?;
            } else if path.is_dir() {
                let _ = fs::remove_dir(path);
            }
        }
    }
    Ok(())
}

fn timestamp() -> String {
    Local::now().format("%Y-%m-%dT%H%M%S%3f").to_string()
}

fn archive_timestamp(name: &str) -> &str {
    name.strip_prefix("marknotes-snapshot-")
        .or_else(|| name.strip_prefix("marknotes-batch-"))
        .and_then(|rest| rest.strip_suffix(".tar.zst.age"))
        .unwrap_or("")
}

#[cfg(test)]
mod tests {
    use super::*;
    use ulid::Ulid;

    fn temp_dir(name: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!("marknotes-backup-{name}-{}", Ulid::generate()));
        fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn encrypts_and_decrypts() {
        let message = b"marknotes backup payload";
        let settings = BackupSettings::default();
        let encrypted = encrypt(message, &settings.recipient).unwrap();
        assert_ne!(encrypted, message);
        let decrypted = decrypt_bytes(&encrypted, Some(&settings.identity), None).unwrap();
        assert_eq!(decrypted, message);

        let passphrase = "correct horse battery staple";
        let passphrase_encrypted = encrypt_passphrase(message, passphrase).unwrap();
        assert_ne!(passphrase_encrypted, message);
        assert!(decrypt_bytes(&passphrase_encrypted, Some(&settings.identity), None).is_err());
        assert_eq!(
            decrypt_bytes(&passphrase_encrypted, None, Some(passphrase)).unwrap(),
            message
        );
    }

    #[test]
    fn snapshot_then_batch_restores_latest_state() {
        let base = temp_dir("cycle");
        let vault = base.join("vault");
        let backups = base.join("backups");
        let restore = base.join("restore");
        let settings_file = base.join("backup.json");
        fs::create_dir_all(vault.join("Empty Folder")).unwrap();
        fs::create_dir_all(vault.join("Removed Folder")).unwrap();
        fs::write(vault.join("one.md"), "# One\n").unwrap();
        fs::write(vault.join("old.md"), "# Old\n").unwrap();
        fs::write(vault.join("Removed Folder").join("gone.md"), "# Gone\n").unwrap();

        configure_with(
            &vault,
            &settings_file,
            backups.to_string_lossy().to_string(),
            true,
            BackupMode::Continuous,
        )
        .unwrap();
        let mut configured = load_settings_from(&settings_file).unwrap();
        configured.kind = BackupKind::Encrypted;
        save_settings_to(&settings_file, &configured).unwrap();
        let snapshot = backup_now_with(&vault, &settings_file, BackupMode::Daily, None).unwrap();
        assert!(snapshot.created);
        let snapshot_path = PathBuf::from(&configured.folder).join(snapshot.path);

        fs::write(vault.join("one.md"), "# One updated\n").unwrap();
        fs::remove_file(vault.join("old.md")).unwrap();
        fs::write(vault.join("two.md"), "# Two\n").unwrap();
        fs::remove_dir_all(vault.join("Removed Folder")).unwrap();
        let batch = backup_now_with(&vault, &settings_file, BackupMode::Continuous, None).unwrap();
        assert!(batch.created);

        let message = restore_with(&settings_file, &snapshot_path, &restore, None).unwrap();
        assert!(message.starts_with("Restored"));
        assert_eq!(fs::read_to_string(restore.join("one.md")).unwrap(), "# One\n");
        assert!(restore.join("old.md").exists());
        assert!(restore.join("Empty Folder").is_dir());
        assert!(restore.join("Removed Folder").is_dir());

        let batch_path = PathBuf::from(configured.folder).join(batch.path);
        let restored_batch = base.join("restore-batch");
        let message = restore_with(&settings_file, &batch_path, &restored_batch, None).unwrap();
        assert!(message.starts_with("Restored"));
        assert_eq!(fs::read_to_string(restored_batch.join("one.md")).unwrap(), "# One updated\n");
        assert!(!restored_batch.join("old.md").exists());
        assert!(restored_batch.join("two.md").exists());
        assert!(!restored_batch.join("Removed Folder").exists());

        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn restore_latest_replays_snapshot_and_batches_and_rebuilds_baseline() {
        let base = temp_dir("restore-latest");
        let vault = base.join("vault");
        let backups = base.join("backups");
        let restore = base.join("restore");
        let settings_file = base.join("backup.json");
        fs::create_dir_all(vault.join("Empty Leaf")).unwrap();
        fs::write(vault.join("one.md"), "# One\n").unwrap();

        configure_with(
            &vault,
            &settings_file,
            backups.to_string_lossy().to_string(),
            true,
            BackupMode::Continuous,
        )
        .unwrap();
        let mut configured = load_settings_from(&settings_file).unwrap();
        configured.kind = BackupKind::Encrypted;
        save_settings_to(&settings_file, &configured).unwrap();
        let snapshot = backup_now_with(&vault, &settings_file, BackupMode::Daily, None).unwrap();
        assert!(snapshot.created);
        // Force distinct timestamped batch names.
        std::thread::sleep(std::time::Duration::from_millis(5));
        fs::write(vault.join("two.md"), "# Two\n").unwrap();
        let first_batch = backup_now_with(&vault, &settings_file, BackupMode::Continuous, None).unwrap();
        assert!(first_batch.created);
        std::thread::sleep(std::time::Duration::from_millis(5));
        fs::write(vault.join("two.md"), "# Two updated\n").unwrap();
        let second_batch = backup_now_with(&vault, &settings_file, BackupMode::Continuous, None).unwrap();
        assert!(second_batch.created);

        // Simulate a fresh device: only the identity is imported.
        let imported = base.join("fresh.json");
        import_identity_in(&imported, &load_settings_from(&settings_file).unwrap().identity).unwrap();
        let message = restore_latest_with(&imported, &backups, &restore, None).unwrap();
        assert!(message.contains("snapshot + 2 batches"), "message: {message}");
        assert_eq!(fs::read_to_string(restore.join("two.md")).unwrap(), "# Two updated\n");
        assert!(restore.join("Empty Leaf").is_dir());

        let restored_settings = load_settings_from(&imported).unwrap();
        assert_eq!(restored_settings.hashes.len(), 2);
        assert_eq!(restored_settings.last_batch, Some(second_batch.path));
        assert_eq!(
            pending_changes(&restore, &restored_settings).unwrap(),
            0
        );

        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn plain_mirror_backup_keeps_folder_structure_and_restores_latest() {
        let base = temp_dir("plain-mirror");
        let vault = base.join("vault");
        let backups = base.join("backups");
        let restore = base.join("restore");
        let settings_file = base.join("backup.json");
        fs::create_dir_all(vault.join("Projects").join("Empty")).unwrap();
        fs::write(vault.join("Home.md"), "# Home\n").unwrap();
        fs::write(vault.join("Projects").join("Plan.md"), "# Plan\n").unwrap();
        fs::write(vault.join("marknotes.json"), "{\"folderColors\":{\"Projects\":\"#4f6f52\"}}").unwrap();

        configure_with(
            &vault,
            &settings_file,
            backups.to_string_lossy().to_string(),
            true,
            BackupMode::Continuous,
        )
        .unwrap();
        let first = backup_now_with(&vault, &settings_file, BackupMode::Daily, None).unwrap();
        assert!(first.created);
        let mirror = backups.join("Marknotes Vault");
        assert!(mirror.join("Projects/Empty").is_dir());
        assert_eq!(fs::read_to_string(mirror.join("marknotes.json")).unwrap().contains("#4f6f52"), true);

        fs::remove_file(vault.join("Home.md")).unwrap();
        fs::create_dir_all(vault.join("New Empty")).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        let second = backup_now_with(&vault, &settings_file, BackupMode::Continuous, None).unwrap();
        assert!(second.created);
        assert!(!mirror.join("Home.md").exists());
        assert!(mirror.join("New Empty").is_dir());

        let message = restore_latest_with(&settings_file, &backups, &restore, None).unwrap();
        assert!(message.contains("Restored plain backup"));
        assert!(restore.join("Projects/Empty").is_dir());
        assert!(restore.join("New Empty").is_dir());
        assert!(!restore.join("Home.md").exists());
        assert_eq!(pending_changes(&restore, &load_settings_from(&settings_file).unwrap()).unwrap(), 0);

        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn plain_backup_keeps_replaced_and_deleted_versions() {
        let base = temp_dir("history");
        let vault = base.join("vault");
        let backups = base.join("backups");
        let settings_file = base.join("backup.json");
        fs::create_dir_all(vault.join("Sub")).unwrap();
        fs::write(vault.join("Sub/CPU.md"), "original\n").unwrap();
        fs::write(vault.join("Gone.md"), "gone\n").unwrap();
        let folder = backups.to_string_lossy().to_string();
        configure_with(&vault, &settings_file, folder, true, BackupMode::Daily).unwrap();
        assert!(backup_now_with(&vault, &settings_file, BackupMode::Daily, None).unwrap().created);

        fs::write(vault.join("Sub/CPU.md"), "damaged\n").unwrap();
        fs::remove_file(vault.join("Gone.md")).unwrap();
        // A second launch on the same day must leave the backup alone.
        assert!(!backup_now_with(&vault, &settings_file, BackupMode::Daily, None).unwrap().created);
        let mirror = backups.join("Marknotes Vault");
        assert_eq!(fs::read_to_string(mirror.join("Sub/CPU.md")).unwrap(), "original\n");

        for day in 1..=31 {
            fs::create_dir_all(backups.join(HISTORY_FOLDER).join(format!("2020-01-{day:02}"))).unwrap();
        }
        let mut settings = load_settings_from(&settings_file).unwrap();
        settings.last_snapshot = Some("2020-01-31T000000000".to_string());
        save_settings_to(&settings_file, &settings).unwrap();
        assert!(backup_now_with(&vault, &settings_file, BackupMode::Daily, None).unwrap().created);
        assert_eq!(fs::read_to_string(mirror.join("Sub/CPU.md")).unwrap(), "damaged\n");
        assert!(!mirror.join("Gone.md").exists());
        let today = backups
            .join(HISTORY_FOLDER)
            .join(Local::now().format("%Y-%m-%d").to_string());
        assert_eq!(fs::read_to_string(today.join("Sub/CPU.md")).unwrap(), "original\n");
        assert_eq!(fs::read_to_string(today.join("Gone.md")).unwrap(), "gone\n");
        assert_eq!(fs::read_dir(backups.join(HISTORY_FOLDER)).unwrap().count(), HISTORY_DAYS);

        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn passphrase_mode_restores_on_a_fresh_device() {
        let base = temp_dir("passphrase");
        let vault = base.join("vault");
        let backups = base.join("backups");
        let restore = base.join("restore");
        let settings_file = base.join("backup.json");
        fs::create_dir_all(&vault).unwrap();
        fs::write(vault.join("secret.md"), "# Secret\n").unwrap();
        let passphrase = "a-long-unique-passphrase";

        configure_with(
            &vault,
            &settings_file,
            backups.to_string_lossy().to_string(),
            true,
            BackupMode::Daily,
        )
        .unwrap();
        let mut settings = load_settings_from(&settings_file).unwrap();
        settings.kind = BackupKind::Encrypted;
        settings.encryption = BackupEncryption::Passphrase;
        save_settings_to(&settings_file, &settings).unwrap();
        assert!(backup_now_with(&vault, &settings_file, BackupMode::Daily, None).is_err());
        let snapshot = backup_now_with(&vault, &settings_file, BackupMode::Daily, Some(passphrase)).unwrap();
        assert!(snapshot.created);

        let message = restore_latest_with(&settings_file, &backups, &restore, Some(passphrase)).unwrap();
        assert!(message.contains("Restored"));
        assert_eq!(fs::read_to_string(restore.join("secret.md")).unwrap(), "# Secret\n");
        assert!(restore_latest_with(&settings_file, &backups, &base.join("wrong"), Some("wrong")).is_err());

        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn skips_second_daily_snapshot_same_day() {
        let base = temp_dir("daily");
        let vault = base.join("vault");
        let backups = base.join("backups");
        let settings_file = base.join("backup.json");
        fs::create_dir_all(&vault).unwrap();
        fs::write(vault.join("one.md"), "# One\n").unwrap();

        configure_with(
            &vault,
            &settings_file,
            backups.to_string_lossy().to_string(),
            true,
            BackupMode::Daily,
        )
        .unwrap();
        let mut settings = load_settings_from(&settings_file).unwrap();
        settings.kind = BackupKind::Encrypted;
        save_settings_to(&settings_file, &settings).unwrap();

        let first = backup_now_with(&vault, &settings_file, BackupMode::Daily, None).unwrap();
        assert!(first.created);
        assert!(first
            .path
            .contains(&Local::now().format("%Y-%m-%d").to_string()));

        let second = backup_now_with(&vault, &settings_file, BackupMode::Daily, None).unwrap();
        assert!(!second.created);
        assert_eq!(count_archives(&backups).0, 1);

        fs::remove_dir_all(base).unwrap();
    }
}
