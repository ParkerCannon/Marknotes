use crate::{
    error::{CoreError, Result},
    vault::normalize_vault_path,
};
use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf};

const MAX_RECENT: usize = 8;

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct VaultSettings {
    pub last_vault: Option<String>,
    pub recent: Vec<String>,
}

pub fn settings_path() -> Result<PathBuf> {
    let base = dirs::data_dir()
        .ok_or_else(|| CoreError::Backup("Could not find app data directory".to_string()))?;
    let directory = base.join("Marknotes");
    fs::create_dir_all(&directory)?;
    Ok(directory.join("vaults.json"))
}

pub fn load_from(path: &PathBuf) -> Result<VaultSettings> {
    if !path.exists() {
        return Ok(VaultSettings::default());
    }
    let raw = fs::read_to_string(path)?;
    Ok(serde_json::from_str(&raw)?)
}

pub fn save_to(path: &PathBuf, settings: &VaultSettings) -> Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let atomic = path.with_extension("json.tmp");
    fs::write(&atomic, serde_json::to_string_pretty(settings)?)?;
    fs::rename(atomic, path)?;
    Ok(())
}

pub fn load() -> Result<VaultSettings> {
    load_from(&settings_path()?)
}

pub fn remember(path: &str) -> Result<VaultSettings> {
    remember_in(&settings_path()?, path)
}

pub fn remember_in(path: &PathBuf, input: &str) -> Result<VaultSettings> {
    let normalized = normalize_vault_path(input)?;
    if !PathBuf::from(&normalized).is_dir() {
        return Err(CoreError::InvalidVaultPath(normalized));
    }
    let mut settings = load_from(path)?;
    settings.recent.retain(|item| item != &normalized);
    settings.recent.insert(0, normalized.clone());
    settings.recent.truncate(MAX_RECENT);
    settings.last_vault = Some(normalized);
    save_to(path, &settings)?;
    Ok(settings)
}

/// Returns the last opened vault if it still exists, or `None` on first run.
pub fn startup_path() -> Result<Option<String>> {
    startup_path_from(&settings_path()?)
}

pub fn startup_path_from(path: &PathBuf) -> Result<Option<String>> {
    let settings = load_from(path)?;
    for candidate_path in settings.last_vault.into_iter().chain(settings.recent) {
        let candidate = normalize_vault_path(&candidate_path)?;
        if PathBuf::from(&candidate).is_dir() {
            return Ok(Some(candidate));
        }
    }
    Ok(None)
}

/// Recent vaults that still exist on this device.
pub fn recent_vaults() -> Result<Vec<String>> {
    Ok(load()?
        .recent
        .into_iter()
        .filter(|path| PathBuf::from(path).is_dir())
        .collect())
}

/// Forgets a remembered vault path without touching files on disk.
pub fn forget(path: &str) -> Result<VaultSettings> {
    forget_in(&settings_path()?, path)
}

pub fn forget_in(path: &PathBuf, input: &str) -> Result<VaultSettings> {
    let normalized = normalize_vault_path(input)?;
    let mut settings = load_from(path)?;
    settings.recent.retain(|item| item != &normalized);
    if settings.last_vault.as_deref() == Some(normalized.as_str()) {
        settings.last_vault = None;
    }
    save_to(path, &settings)?;
    Ok(settings)
}

/// Clears all remembered vault paths without touching files on disk.
pub fn forget_all() -> Result<VaultSettings> {
    forget_all_in(&settings_path()?)
}

pub fn forget_all_in(path: &PathBuf) -> Result<VaultSettings> {
    let settings = VaultSettings::default();
    save_to(path, &settings)?;
    Ok(settings)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remembers_and_restores_recent_vaults() {
        let base = std::env::temp_dir().join(format!("marknotes-settings-{}", ulid::Ulid::generate()));
        fs::create_dir_all(base.join("Alpha")).unwrap();
        fs::create_dir_all(base.join("Beta")).unwrap();
        let file = base.join("vaults.json");

        assert_eq!(startup_path_from(&file).unwrap(), None);
        let first = remember_in(&file, &base.join("Alpha").to_string_lossy()).unwrap();
        assert_eq!(first.last_vault.as_deref(), Some(base.join("Alpha").to_string_lossy().as_ref()));
        remember_in(&file, &base.join("Beta\\").to_string_lossy()).unwrap();
        assert_eq!(
            startup_path_from(&file).unwrap().as_deref(),
            Some(base.join("Beta").to_string_lossy().as_ref())
        );
        assert_eq!(load_from(&file).unwrap().recent.len(), 2);

        fs::remove_dir_all(base.join("Beta")).unwrap();
        assert_eq!(
            startup_path_from(&file).unwrap().as_deref(),
            Some(base.join("Alpha").to_string_lossy().as_ref())
        );

        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn forgets_individual_and_all_vault_paths_without_deleting_files() {
        let base = std::env::temp_dir().join(format!("marknotes-forget-{}", ulid::Ulid::generate()));
        let alpha = base.join("Alpha");
        let beta = base.join("Beta");
        fs::create_dir_all(&alpha).unwrap();
        fs::create_dir_all(&beta).unwrap();
        fs::write(alpha.join("Note.md"), "# Keep\n").unwrap();
        let file = base.join("vaults.json");

        remember_in(&file, &alpha.to_string_lossy()).unwrap();
        remember_in(&file, &beta.to_string_lossy()).unwrap();
        assert_eq!(startup_path_from(&file).unwrap().as_deref(), Some(beta.to_string_lossy().as_ref()));

        // Forgetting the active path falls back to the next recent vault.
        forget_in(&file, &beta.to_string_lossy()).unwrap();
        assert_eq!(startup_path_from(&file).unwrap().as_deref(), Some(alpha.to_string_lossy().as_ref()));
        assert_eq!(load_from(&file).unwrap().recent.len(), 1);
        assert!(alpha.join("Note.md").is_file());

        forget_all_in(&file).unwrap();
        assert_eq!(startup_path_from(&file).unwrap(), None);
        assert!(load_from(&file).unwrap().recent.is_empty());
        assert!(alpha.join("Note.md").is_file());

        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn reopens_the_same_vault_with_its_folders_and_notes_after_restart() {
        let base = std::env::temp_dir().join(format!("marknotes-restart-{}", ulid::Ulid::generate()));
        let vault_dir = base.join("My Vault");
        let file = base.join("vaults.json");
        fs::create_dir_all(vault_dir.join("Projects").join("2026")).unwrap();
        fs::create_dir_all(vault_dir.join("Empty Folder")).unwrap();
        fs::write(vault_dir.join("Home.md"), "# Home\n").unwrap();
        fs::write(vault_dir.join("Projects").join("2026").join("Plan.md"), "# Plan\n").unwrap();

        remember_in(&file, &vault_dir.to_string_lossy()).unwrap();
        let reopened = startup_path_from(&file).unwrap().unwrap();
        assert_eq!(reopened, vault_dir.to_string_lossy().to_string());

        let vault = crate::Vault::open(&reopened).unwrap();
        let folders: Vec<String> = vault.list_folders().unwrap().into_iter().map(|f| f.path).collect();
        let notes: Vec<String> = vault.list_notes(None).unwrap().into_iter().map(|n| n.path).collect();
        assert_eq!(folders, vec!["Empty Folder", "Projects", "Projects/2026"]);
        assert_eq!(notes.len(), 2);
        assert!(notes.contains(&"Projects/2026/Plan.md".to_string()));

        fs::remove_dir_all(base).unwrap();
    }
}
