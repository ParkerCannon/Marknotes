use crate::{
    error::{CoreError, Result},
    vault::{default_vault_path, normalize_vault_path},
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

/// Returns the last opened vault if it still exists, otherwise the default vault.
pub fn startup_path() -> Result<String> {
    startup_path_from(&settings_path()?)
}

pub fn startup_path_from(path: &PathBuf) -> Result<String> {
    let settings = load_from(path)?;
    for candidate_path in settings.last_vault.into_iter().chain(settings.recent) {
        let candidate = normalize_vault_path(&candidate_path)?;
        if PathBuf::from(&candidate).is_dir() {
            return Ok(candidate);
        }
    }
    Ok(default_vault_path()
        .map_err(|_| CoreError::InvalidVaultPath("Could not find default vault".to_string()))?
        .to_string_lossy()
        .to_string())
}

/// Recent vaults that still exist on this device.
pub fn recent_vaults() -> Result<Vec<String>> {
    Ok(load()?
        .recent
        .into_iter()
        .filter(|path| PathBuf::from(path).is_dir())
        .collect())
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

        let first = remember_in(&file, &base.join("Alpha").to_string_lossy()).unwrap();
        assert_eq!(first.last_vault.as_deref(), Some(base.join("Alpha").to_string_lossy().as_ref()));
        remember_in(&file, &base.join("Beta\\").to_string_lossy()).unwrap();
        assert_eq!(
            startup_path_from(&file).unwrap(),
            base.join("Beta").to_string_lossy().to_string()
        );
        assert_eq!(load_from(&file).unwrap().recent.len(), 2);

        fs::remove_dir_all(base.join("Beta")).unwrap();
        assert_eq!(
            startup_path_from(&file).unwrap(),
            base.join("Alpha").to_string_lossy().to_string()
        );
        assert_eq!(recent_vaults().is_ok(), true);

        fs::remove_dir_all(base).unwrap();
    }
}
