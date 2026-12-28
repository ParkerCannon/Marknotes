use marknotes_core::{
    backup::{self, BackupMode, BackupResult, BackupSettings, BackupStatus},
    links::GraphData,
    local_ai::{self, LocalAiProvider, LocalAiStatus},
    model::{CanvasMeta, FolderMeta, Note, NoteMeta, VaultInfo},
    query::{self, QueryResult, SavedQuery},
    vault::{self, Vault},
};
use std::path::Path;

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
fn open_vault(path: String) -> Result<VaultInfo, String> {
    let path = vault::normalize_vault_path(&path).map_err(|error| error.to_string())?;
    Vault::open(path)
        .and_then(|vault| vault.info())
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
fn write_note(root: String, path: String, content: String) -> Result<NoteMeta, String> {
    Vault::open(root)
        .and_then(|vault| vault.write_note(&path, &content))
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
fn backup_now(root: String, mode: String) -> Result<BackupResult, String> {
    let mode = parse_backup_mode(&mode)?;
    backup::backup_now(Path::new(&root), mode).map_err(|error| error.to_string())
}

#[tauri::command]
fn restore_backup(archive: String, target: String) -> Result<String, String> {
    backup::restore(Path::new(&archive), Path::new(&target)).map_err(|error| error.to_string())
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

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![
            default_vault_path,
            ensure_default_vault,
            open_vault,
            list_notes,
            list_folders,
            read_note,
            write_note,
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
            restore_backup,
            local_ai_status,
            configure_local_ai,
            local_ai_complete,
            delete_note
        ])
        .run(tauri::generate_context!())
        .expect("error while running Marknotes");
}
