use crate::{
    error::{CoreError, Result},
    hex_lower,
};
use age::secrecy::ExposeSecret;
use chrono::Local;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    io::{Read, Write},
    path::{Component, Path, PathBuf},
};
use walkdir::WalkDir;

const BATCH_MANIFEST: &str = ".marknotes-batch.json";

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum BackupMode {
    Daily,
    Continuous,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct BackupSettings {
    pub enabled: bool,
    pub folder: String,
    pub mode: BackupMode,
    pub identity: String,
    pub recipient: String,
    pub last_snapshot: Option<String>,
    pub last_batch: Option<String>,
    pub hashes: HashMap<String, String>,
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
            identity: identity.to_string().expose_secret().to_string(),
            recipient,
            last_snapshot: None,
            last_batch: None,
            hashes: HashMap::new(),
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupStatus {
    pub enabled: bool,
    pub folder: String,
    pub mode: BackupMode,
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

pub fn backup_now(root: &Path, mode: BackupMode) -> Result<BackupResult> {
    backup_now_with(root, &settings_path()?, mode)
}

pub fn restore(archive: &Path, target: &Path) -> Result<String> {
    restore_with(&settings_path()?, archive, target)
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
        recipient: settings.recipient,
        last_snapshot: settings.last_snapshot,
        last_batch: settings.last_batch,
        snapshot_count,
        batch_count,
        pending_changes,
    })
}

fn backup_now_with(root: &Path, path: &Path, mode: BackupMode) -> Result<BackupResult> {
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

    let folder = PathBuf::from(&settings.folder);
    fs::create_dir_all(&folder)?;
    let files = collect_files(root)?;
    let current = file_hashes(root, &files)?;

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
                    pending_changes: changed_count(&settings.hashes, &current),
                });
            }

            let name = format!("marknotes-snapshot-{}.tar.zst.age", timestamp());
            let archive = build_tar(root, &files, None)?;
            write_archive(&folder.join(&name), &archive, &settings.recipient)?;
            settings.last_snapshot = Some(name.clone());
            settings.last_batch = None;
            settings.hashes = current;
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
            let mut changed = Vec::new();
            for file in &files {
                let relative = relative_path(root, file)?;
                if settings.hashes.get(&relative) != current.get(&relative) {
                    changed.push(file.clone());
                }
            }
            let mut deletes = Vec::new();
            for old in settings.hashes.keys() {
                if !current.contains_key(old) {
                    deletes.push(old.clone());
                }
            }
            if changed.is_empty() && deletes.is_empty() {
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
            let archive = build_tar(root, &changed, Some(&manifest))?;
            write_archive(&folder.join(&name), &archive, &settings.recipient)?;
            settings.last_batch = Some(name.clone());
            settings.hashes = current;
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

fn restore_with(settings_path: &Path, archive: &Path, target: &Path) -> Result<String> {
    let settings = load_settings_from(settings_path)?;
    if target.exists() {
        if fs::read_dir(target)?.next().is_some() {
            return Err(CoreError::Backup(
                "Choose an empty folder to restore into".to_string(),
            ));
        }
    } else {
        fs::create_dir_all(target)?;
    }

    let encrypted = fs::read(archive)?;
    let compressed = decrypt(&encrypted, &settings.identity)?;
    let archive_bytes = zstd::stream::decode_all(&compressed[..])?;

    let mut tar = tar::Archive::new(&archive_bytes[..]);
    for entry in tar.entries()? {
        let mut entry = entry?;
        entry.unpack_in(target)?;
    }
    apply_batch_deletes(&archive_bytes, target)?;

    Ok(format!(
        "Restored {}",
        archive
            .file_name()
            .map(|name| name.to_string_lossy().to_string())
            .unwrap_or_else(|| "backup".to_string())
    ))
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
    let current = file_hashes(root, &files)?;
    Ok(changed_count(&settings.hashes, &current))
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

fn build_tar(root: &Path, files: &[PathBuf], manifest: Option<&BatchManifest>) -> Result<Vec<u8>> {
    let mut builder = tar::Builder::new(Vec::new());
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

fn write_archive(path: &Path, tar: &[u8], recipient: &str) -> Result<()> {
    let compressed = zstd::stream::encode_all(tar, 3)?;
    let encrypted = encrypt(&compressed, recipient)?;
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

fn decrypt(bytes: &[u8], identity: &str) -> Result<Vec<u8>> {
    let identity: age::x25519::Identity = identity
        .parse()
        .map_err(|error| CoreError::Backup(format!("Invalid backup identity: {error}")))?;
    let decryptor = age::Decryptor::new(&bytes[..])?;
    if decryptor.is_scrypt() {
        return Err(CoreError::Backup(
            "Backup is passphrase-encrypted, not recipient-encrypted".to_string(),
        ));
    }
    let identities: Vec<&dyn age::Identity> = vec![&identity];
    let mut reader = decryptor.decrypt(identities.into_iter())?;
    let mut output = Vec::new();
    reader.read_to_end(&mut output)?;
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
            }
        }
    }
    Ok(())
}

fn timestamp() -> String {
    Local::now().format("%Y-%m-%dT%H%M%S%3f").to_string()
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
        let decrypted = decrypt(&encrypted, &settings.identity).unwrap();
        assert_eq!(decrypted, message);
    }

    #[test]
    fn snapshot_then_batch_restores_latest_state() {
        let base = temp_dir("cycle");
        let vault = base.join("vault");
        let backups = base.join("backups");
        let restore = base.join("restore");
        let settings_file = base.join("backup.json");
        fs::create_dir_all(&vault).unwrap();
        fs::write(vault.join("one.md"), "# One\n").unwrap();
        fs::write(vault.join("old.md"), "# Old\n").unwrap();

        let configured = configure_with(
            &vault,
            &settings_file,
            backups.to_string_lossy().to_string(),
            true,
            BackupMode::Continuous,
        )
        .unwrap();
        let snapshot = backup_now_with(&vault, &settings_file, BackupMode::Daily).unwrap();
        assert!(snapshot.created);
        let snapshot_path = PathBuf::from(&configured.folder).join(snapshot.path);

        fs::write(vault.join("one.md"), "# One updated\n").unwrap();
        fs::remove_file(vault.join("old.md")).unwrap();
        fs::write(vault.join("two.md"), "# Two\n").unwrap();
        let batch = backup_now_with(&vault, &settings_file, BackupMode::Continuous).unwrap();
        assert!(batch.created);

        let message = restore_with(&settings_file, &snapshot_path, &restore).unwrap();
        assert!(message.starts_with("Restored"));
        assert_eq!(fs::read_to_string(restore.join("one.md")).unwrap(), "# One\n");
        assert!(restore.join("old.md").exists());

        let batch_path = PathBuf::from(configured.folder).join(batch.path);
        let restored_batch = base.join("restore-batch");
        let message = restore_with(&settings_file, &batch_path, &restored_batch).unwrap();
        assert!(message.starts_with("Restored"));
        assert_eq!(fs::read_to_string(restored_batch.join("one.md")).unwrap(), "# One updated\n");
        assert!(!restored_batch.join("old.md").exists());
        assert!(restored_batch.join("two.md").exists());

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

        let first = backup_now_with(&vault, &settings_file, BackupMode::Daily).unwrap();
        assert!(first.created);
        assert!(first
            .path
            .contains(&Local::now().format("%Y-%m-%d").to_string()));

        let second = backup_now_with(&vault, &settings_file, BackupMode::Daily).unwrap();
        assert!(!second.created);
        assert_eq!(count_archives(&backups).0, 1);

        fs::remove_dir_all(base).unwrap();
    }
}
