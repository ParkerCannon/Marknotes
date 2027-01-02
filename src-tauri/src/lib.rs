use marknotes_core::{
    backup::{self, BackupEncryption, BackupKind, BackupMode, BackupResult, BackupSettings, BackupStatus},
    discovery::{self, VaultCandidate},
    links::GraphData,
    local_ai::{self, LocalAiProvider, LocalAiStatus},
    model::{CanvasMeta, ConsolidateResult, ExportResult, FolderMeta, MoveResult, Note, NoteMeta, VaultInfo},
    query::{self, QueryResult, SavedQuery},
    settings,
    vault::{self, Vault},
    workspace::{self, WorkspaceState},
};
use std::{
    path::Path,
    sync::{Arc, Mutex},
};

/// Passphrase held only in memory while Marknotes runs; never written to disk.
struct BackupPassphrase(Arc<Mutex<Option<String>>>);

impl BackupPassphrase {
    fn new() -> Self {
        Self(Arc::new(Mutex::new(None)))
    }

    fn get(&self) -> Option<String> {
        self.0
            .lock()
            .ok()
            .and_then(|guard| guard.clone().filter(|value| !value.is_empty()))
    }

    fn set(&self, value: String) {
        if let Ok(mut guard) = self.0.lock() {
            *guard = Some(value);
        }
    }

    fn clear(&self) {
        if let Ok(mut guard) = self.0.lock() {
            *guard = None;
        }
    }
}

fn effective_passphrase(state: &tauri::State<BackupPassphrase>, explicit: Option<String>) -> Option<String> {
    let trimmed = explicit
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    trimmed.or_else(|| state.get())
}

fn parse_backup_mode(mode: &str) -> Result<BackupMode, String> {
    match mode {
        "daily" => Ok(BackupMode::Daily),
        "continuous" => Ok(BackupMode::Continuous),
        other => Err(format!("Unknown backup mode: {other}")),
    }
}

fn parse_local_ai_provider(provider: &str) -> Result<LocalAiProvider, String> {
    match provider {
        "ollama" => Ok(LocalAiProvider::Ollama),
        "llamaCpp" => Ok(LocalAiProvider::LlamaCpp),
        other => Err(format!("Unknown local AI provider: {other}")),
    }
}

#[tauri::command]
fn default_vault_path() -> Result<String, String> {
    vault::default_vault_path()
        .map(|path| path.to_string_lossy().to_string())
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn ensure_default_vault() -> Result<VaultInfo, String> {
    let path = vault::default_vault_path().map_err(|error| error.to_string())?;
    Vault::open(path)
        .and_then(|vault| vault.info())
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn startup_vault() -> Result<Option<VaultInfo>, String> {
    let Some(path) = settings::startup_path().map_err(|error| error.to_string())? else {
        return Ok(None);
    };
    let info = Vault::open(&path)
        .and_then(|vault| vault.info())
        .map_err(|error| error.to_string())?;
    // Keep the active vault recorded even if the user never picks a folder manually.
    if let Err(error) = settings::remember(&path) {
        eprintln!("Could not remember startup vault: {error}");
    }
    Ok(Some(info))
}

#[tauri::command]
fn recent_vaults() -> Result<Vec<String>, String> {
    settings::recent_vaults().map_err(|error| error.to_string())
}

#[tauri::command]
fn forget_vault_path(path: String) -> Result<(), String> {
    settings::forget(&path).map(|_| ()).map_err(|error| error.to_string())
}

#[tauri::command]
fn forget_all_vault_paths() -> Result<(), String> {
    settings::forget_all().map(|_| ()).map_err(|error| error.to_string())
}

#[tauri::command]
fn find_vaults() -> Result<Vec<VaultCandidate>, String> {
    discovery::find_vaults().map_err(|error| error.to_string())
}

#[tauri::command]
fn open_vault(path: String) -> Result<VaultInfo, String> {
    let path = vault::normalize_vault_path(&path).map_err(|error| error.to_string())?;
    let info = Vault::open(&path)
        .and_then(|vault| vault.info())
        .map_err(|error| error.to_string())?;
    if let Err(error) = settings::remember(&path) {
        eprintln!("Could not remember vault: {error}");
    }
    Ok(info)
}

#[tauri::command]
fn move_folder(root: String, from: String, to_parent: Option<String>) -> Result<MoveResult, String> {
    Vault::open(root)
        .and_then(|vault| vault.move_folder(&from, to_parent.as_deref()))
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn set_folder_color(
    root: String,
    folder: String,
    color: Option<String>,
) -> Result<FolderMeta, String> {
    Vault::open(root)
        .and_then(|vault| vault.set_folder_color(&folder, color.as_deref()))
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn consolidate_folders(root: String, sources: Vec<String>) -> Result<ConsolidateResult, String> {
    Vault::open(&root)
        .and_then(|vault| vault.consolidate_sources(&sources))
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn load_workspace(vault_path: String) -> Result<Option<WorkspaceState>, String> {
    workspace::load_workspace(&vault_path).map_err(|error| error.to_string())
}

#[tauri::command]
fn save_workspace(state: WorkspaceState) -> Result<(), String> {
    workspace::save_workspace(state).map_err(|error| error.to_string())
}

#[tauri::command]
fn export_vault(root: String, target: String) -> Result<ExportResult, String> {
    Vault::open(root)
        .and_then(|vault| vault.export_to(Path::new(&target)))
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn list_notes(root: String, query: Option<String>) -> Result<Vec<NoteMeta>, String> {
    Vault::open(root)
        .and_then(|vault| vault.list_notes(query.as_deref()))
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn list_folders(root: String) -> Result<Vec<FolderMeta>, String> {
    Vault::open(root)
        .and_then(|vault| vault.list_folders())
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn read_note(root: String, path: String) -> Result<Note, String> {
    Vault::open(root)
        .and_then(|vault| vault.read_note(&path))
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn write_note(
    root: String,
    path: String,
    content: String,
    expected_hash: Option<String>,
) -> Result<NoteMeta, String> {
    Vault::open(root)
        .and_then(|vault| vault.write_note(&path, &content, expected_hash.as_deref()))
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn save_note_copy(root: String, path: String, content: String) -> Result<NoteMeta, String> {
    Vault::open(root)
        .and_then(|vault| vault.save_note_copy(&path, &content))
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn set_note_color(root: String, path: String, color: Option<String>) -> Result<NoteMeta, String> {
    Vault::open(root)
        .and_then(|vault| vault.set_note_color(&path, color.as_deref()))
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn create_note(
    root: String,
    folder: Option<String>,
    title: Option<String>,
) -> Result<Note, String> {
    Vault::open(root)
        .and_then(|vault| vault.create_note(folder.as_deref(), title.as_deref()))
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn rename_note(root: String, from: String, to: String) -> Result<NoteMeta, String> {
    Vault::open(root)
        .and_then(|vault| vault.rename_note(&from, &to))
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn graph_data(
    root: String,
    focus: Option<String>,
    depth: Option<usize>,
    max_nodes: Option<usize>,
) -> Result<GraphData, String> {
    Vault::open(root)
        .and_then(|vault| {
            vault.graph(
                focus.as_deref(),
                depth.unwrap_or(1),
                max_nodes.unwrap_or(1200),
            )
        })
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn list_canvases(root: String) -> Result<Vec<CanvasMeta>, String> {
    Vault::open(root)
        .and_then(|vault| vault.list_canvases())
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn read_canvas(root: String, path: String) -> Result<String, String> {
    Vault::open(root)
        .and_then(|vault| vault.read_canvas(&path))
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn write_canvas(root: String, path: String, content: String) -> Result<CanvasMeta, String> {
    Vault::open(root)
        .and_then(|vault| vault.write_canvas(&path, &content))
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn create_canvas(root: String, title: Option<String>) -> Result<CanvasMeta, String> {
    Vault::open(root)
        .and_then(|vault| vault.create_canvas(title.as_deref()))
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn run_query(root: String, query: String) -> Result<QueryResult, String> {
    let parsed = query::parse_query(&query).map_err(|error| error.to_string())?;
    Vault::open(root)
        .and_then(|vault| vault.run_query(&parsed))
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn saved_queries(root: String) -> Result<Vec<SavedQuery>, String> {
    Vault::open(root)
        .and_then(|vault| vault.saved_queries())
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn backup_settings() -> Result<BackupSettings, String> {
    backup::load_settings().map_err(|error| error.to_string())
}

#[tauri::command]
fn configure_backup(
    root: String,
    folder: String,
    enabled: bool,
    mode: String,
) -> Result<BackupSettings, String> {
    let mode = parse_backup_mode(&mode)?;
    backup::configure(Path::new(&root), folder, enabled, mode).map_err(|error| error.to_string())
}

#[tauri::command]
fn backup_status(root: String) -> Result<BackupStatus, String> {
    backup::status(Path::new(&root)).map_err(|error| error.to_string())
}

#[tauri::command]
fn backup_now(
    root: String,
    mode: String,
    state: tauri::State<BackupPassphrase>,
) -> Result<BackupResult, String> {
    let mode = parse_backup_mode(&mode)?;
    let passphrase = state.get();
    backup::backup_now(Path::new(&root), mode, passphrase.as_deref())
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn unlock_backup_passphrase(passphrase: String, state: tauri::State<BackupPassphrase>) -> Result<(), String> {
    let trimmed = passphrase.trim();
    if trimmed.is_empty() {
        return Err("Passphrase cannot be empty".to_string());
    }
    state.set(trimmed.to_string());
    Ok(())
}

#[tauri::command]
fn lock_backup_passphrase(state: tauri::State<BackupPassphrase>) -> Result<(), String> {
    state.clear();
    Ok(())
}

#[tauri::command]
fn backup_passphrase_status(state: tauri::State<BackupPassphrase>) -> Result<bool, String> {
    Ok(state.get().is_some())
}

#[tauri::command]
fn set_backup_kind(kind: String) -> Result<BackupSettings, String> {
    let parsed = match kind.as_str() {
        "plain" => BackupKind::Plain,
        "encrypted" => BackupKind::Encrypted,
        other => return Err(format!("Unknown backup kind: {other}")),
    };
    backup::set_backup_kind(parsed).map_err(|error| error.to_string())
}

#[tauri::command]
fn set_backup_encryption(
    mode: String,
    state: tauri::State<BackupPassphrase>,
) -> Result<BackupSettings, String> {
    let encryption = match mode.as_str() {
        "identity" => BackupEncryption::Identity,
        "passphrase" => BackupEncryption::Passphrase,
        other => return Err(format!("Unknown encryption mode: {other}")),
    };
    if encryption == BackupEncryption::Passphrase && state.get().is_none() {
        return Err("Enter a passphrase before switching to passphrase encryption".to_string());
    }
    backup::set_encryption(encryption).map_err(|error| error.to_string())
}

#[tauri::command]
fn import_recovery_identity(identity: String) -> Result<BackupSettings, String> {
    backup::import_identity(&identity).map_err(|error| error.to_string())
}

#[tauri::command]
fn restore_backup(
    archive: String,
    target: String,
    passphrase: Option<String>,
    state: tauri::State<BackupPassphrase>,
) -> Result<String, String> {
    let passphrase = effective_passphrase(&state, passphrase);
    let archive_path = Path::new(&archive);
    let message = if archive_path.is_dir() {
        backup::restore_plain(archive_path, Path::new(&target)).map_err(|error| error.to_string())?
    } else {
        backup::restore(archive_path, Path::new(&target), passphrase.as_deref())
            .map_err(|error| error.to_string())?
    };
    if let Some(ref value) = passphrase {
        state.set(value.clone());
    }
    Ok(message)
}

#[tauri::command]
fn restore_latest_backup(
    folder: String,
    target: String,
    passphrase: Option<String>,
    state: tauri::State<BackupPassphrase>,
) -> Result<String, String> {
    let passphrase = effective_passphrase(&state, passphrase);
    let message = backup::restore_latest(
        Path::new(&folder),
        Path::new(&target),
        passphrase.as_deref(),
    )
    .map_err(|error| error.to_string())?;
    if let Some(ref value) = passphrase {
        state.set(value.clone());
    }
    Ok(message)
}

#[tauri::command]
fn local_ai_status() -> Result<LocalAiStatus, String> {
    local_ai::status().map_err(|error| error.to_string())
}

#[tauri::command]
fn configure_local_ai(
    provider: String,
    endpoint: String,
    model: String,
    enabled: bool,
) -> Result<LocalAiStatus, String> {
    let provider = parse_local_ai_provider(&provider)?;
    local_ai::configure(provider, endpoint, model, enabled).map_err(|error| error.to_string())
}

#[tauri::command]
fn local_ai_complete(prompt: String, context: Option<String>) -> Result<String, String> {
    local_ai::complete(&prompt, context.as_deref().unwrap_or(""))
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn delete_note(root: String, path: String) -> Result<(), String> {
    Vault::open(root)
        .and_then(|vault| vault.delete_note(&path))
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn delete_folder(root: String, path: String) -> Result<(), String> {
    Vault::open(root)
        .and_then(|vault| vault.delete_folder(&path))
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn open_note_externally(root: String, path: String) -> Result<(), String> {
    let resolved = Vault::open(root)
        .and_then(|vault| vault.resolve_path(&path))
        .map_err(|error| error.to_string())?;
    if !resolved.is_file() {
        return Err(format!("Note not found: {path}"));
    }
    tauri_plugin_opener::open_path(resolved, None::<&str>).map_err(|error| error.to_string())
}

pub fn run() {
    tauri::Builder::default()
        .manage(BackupPassphrase::new())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![
            default_vault_path,
            ensure_default_vault,
            startup_vault,
            recent_vaults,
            forget_vault_path,
            forget_all_vault_paths,
            find_vaults,
            open_vault,
            move_folder,
            set_folder_color,
            consolidate_folders,
            load_workspace,
            save_workspace,
            export_vault,
            list_notes,
            list_folders,
            read_note,
            write_note,
            save_note_copy,
            set_note_color,
            create_note,
            rename_note,
            graph_data,
            list_canvases,
            read_canvas,
            write_canvas,
            create_canvas,
            run_query,
            saved_queries,
            backup_settings,
            configure_backup,
            backup_status,
            backup_now,
            set_backup_kind,
            unlock_backup_passphrase,
            lock_backup_passphrase,
            backup_passphrase_status,
            set_backup_encryption,
            import_recovery_identity,
            restore_backup,
            restore_latest_backup,
            local_ai_status,
            configure_local_ai,
            local_ai_complete,
            delete_note,
            delete_folder,
            open_note_externally
        ])
        .run(tauri::generate_context!())
        .expect("error while running Marknotes");
}
