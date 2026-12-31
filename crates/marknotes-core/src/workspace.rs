use crate::{
    error::{CoreError, Result},
    vault::normalize_vault_path,
};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, fs, path::PathBuf};

const MAX_SAVED_VAULTS: usize = 20;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceTab {
    pub id: String,
    pub kind: String,
    pub path: Option<String>,
    pub color: Option<String>,
    pub pinned: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspacePane {
    pub id: String,
    pub tabs: Vec<WorkspaceTab>,
    pub active_tab_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceState {
    pub vault_path: String,
    pub panes: Vec<WorkspacePane>,
    pub active_pane_id: String,
    pub split_ratio: f64,
}

#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
struct WorkspaceStore {
    vaults: HashMap<String, WorkspaceState>,
}

fn store_path() -> Result<PathBuf> {
    let base = dirs::data_dir()
        .ok_or_else(|| CoreError::Backup("Could not find app data directory".to_string()))?;
    let directory = base.join("Marknotes");
    fs::create_dir_all(&directory)?;
    Ok(directory.join("workspaces.json"))
}

fn load_store(path: &PathBuf) -> Result<WorkspaceStore> {
    if !path.exists() {
        return Ok(WorkspaceStore::default());
    }
    let raw = fs::read_to_string(path)?;
    Ok(serde_json::from_str(&raw).unwrap_or_default())
}

fn save_store(path: &PathBuf, store: &WorkspaceStore) -> Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let atomic = path.with_extension("json.tmp");
    fs::write(&atomic, serde_json::to_string_pretty(store)?)?;
    fs::rename(atomic, path)?;
    Ok(())
}

pub fn load_workspace(vault_path: &str) -> Result<Option<WorkspaceState>> {
    let path = normalize_vault_path(vault_path)?;
    Ok(load_store(&store_path()?)?.vaults.remove(&path))
}

pub fn save_workspace(state: WorkspaceState) -> Result<()> {
    let path = store_path()?;
    let key = normalize_vault_path(&state.vault_path)?;
    let mut store = load_store(&path)?;
    store.vaults.insert(key, state);
    if store.vaults.len() > MAX_SAVED_VAULTS {
        let mut keys: Vec<String> = store.vaults.keys().cloned().collect();
        keys.sort();
        let excess = store.vaults.len() - MAX_SAVED_VAULTS;
        for key in keys.into_iter().take(excess) {
            store.vaults.remove(&key);
        }
    }
    save_store(&path, &store)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_and_loads_workspace_per_vault() {
        let base = std::env::temp_dir().join(format!("marknotes-workspace-{}", ulid::Ulid::generate()));
        let file = base.join("workspaces.json");
        let alpha = base.join("Alpha").to_string_lossy().to_string();
        let beta = base.join("Beta").to_string_lossy().to_string();
        let state = WorkspaceState {
            vault_path: alpha.clone(),
            panes: vec![WorkspacePane {
                id: "pane-1".to_string(),
                tabs: vec![
                    WorkspaceTab { id: "graph".to_string(), kind: "graph".to_string(), path: None, color: None, pinned: true },
                    WorkspaceTab { id: "note".to_string(), kind: "note".to_string(), path: Some("Projects/Plan.md".to_string()), color: Some("#4f6f52".to_string()), pinned: false },
                ],
                active_tab_id: Some("note".to_string()),
            }],
            active_pane_id: "pane-1".to_string(),
            split_ratio: 0.55,
        };
        let mut store = WorkspaceStore::default();
        store.vaults.insert(alpha.clone(), state);
        save_store(&file, &store).unwrap();
        let loaded = load_store(&file).unwrap();
        assert_eq!(loaded.vaults[&alpha].split_ratio, 0.55);
        assert_eq!(loaded.vaults[&alpha].panes[0].tabs.len(), 2);
        assert!(!loaded.vaults.contains_key(&beta));

        fs::remove_dir_all(base).unwrap();
    }
}
