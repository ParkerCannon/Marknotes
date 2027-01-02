import { invoke } from '@tauri-apps/api/core';
import type {
  BackupMode,
  BackupResult,
  BackupSettings,
  BackupStatus,
  BackupEncryption,
  BackupKind,
  CanvasMeta,
  ConsolidateResult,
  ExportResult,
  FolderMeta,
  MoveResult,
  VaultCandidate,
  GraphData,
  LocalAiProvider,
  LocalAiStatus,
  Note,
  NoteMeta,
  QueryResult,
  SavedQuery,
  VaultInfo,
  WorkspaceState,
} from './types';

export const api = {
  ensureDefaultVault: () => invoke<VaultInfo>('ensure_default_vault'),
  startupVault: () => invoke<VaultInfo | null>('startup_vault'),
  recentVaults: () => invoke<string[]>('recent_vaults'),
  forgetVaultPath: (path: string) => invoke<void>('forget_vault_path', { path }),
  forgetAllVaultPaths: () => invoke<void>('forget_all_vault_paths'),
  findVaults: () => invoke<VaultCandidate[]>('find_vaults'),
  openVault: (path: string) => invoke<VaultInfo>('open_vault', { path }),
  exportVault: (root: string, target: string) =>
    invoke<ExportResult>('export_vault', { root, target }),
  moveFolder: (root: string, from: string, toParent: string | null) =>
    invoke<MoveResult>('move_folder', { root, from, toParent }),
  setFolderColor: (root: string, folder: string, color: string | null) =>
    invoke<FolderMeta>('set_folder_color', { root, folder, color }),
  consolidateFolders: (root: string, sources: string[]) =>
    invoke<ConsolidateResult>('consolidate_folders', { root, sources }),
  loadWorkspace: (vaultPath: string) => invoke<WorkspaceState | null>('load_workspace', { vaultPath }),
  saveWorkspace: (state: WorkspaceState) => invoke<void>('save_workspace', { state }),
  listNotes: (root: string, query?: string) =>
    invoke<NoteMeta[]>('list_notes', { root, query: query ?? null }),
  listFolders: (root: string) => invoke<FolderMeta[]>('list_folders', { root }),
  readNote: (root: string, path: string) => invoke<Note>('read_note', { root, path }),
  writeNote: (root: string, path: string, content: string, expectedHash: string) =>
    invoke<NoteMeta>('write_note', { root, path, content, expectedHash }),
  saveNoteCopy: (root: string, path: string, content: string) =>
    invoke<NoteMeta>('save_note_copy', { root, path, content }),
  setNoteColor: (root: string, path: string, color: string | null) =>
    invoke<NoteMeta>('set_note_color', { root, path, color }),
  createNote: (root: string, folder: string | null, title: string | null) =>
    invoke<Note>('create_note', { root, folder, title }),
  renameNote: (root: string, from: string, to: string) =>
    invoke<NoteMeta>('rename_note', { root, from, to }),
  graphData: (root: string, focus: string | null, depth: number, maxNodes: number) =>
    invoke<GraphData>('graph_data', { root, focus, depth, maxNodes }),
  listCanvases: (root: string) => invoke<CanvasMeta[]>('list_canvases', { root }),
  readCanvas: (root: string, path: string) => invoke<string>('read_canvas', { root, path }),
  writeCanvas: (root: string, path: string, content: string) =>
    invoke<CanvasMeta>('write_canvas', { root, path, content }),
  createCanvas: (root: string, title: string | null) =>
    invoke<CanvasMeta>('create_canvas', { root, title }),
  runQuery: (root: string, query: string) =>
    invoke<QueryResult>('run_query', { root, query }),
  savedQueries: (root: string) => invoke<SavedQuery[]>('saved_queries', { root }),
  backupSettings: () => invoke<BackupSettings>('backup_settings'),
  configureBackup: (root: string, folder: string, enabled: boolean, mode: BackupMode) =>
    invoke<BackupSettings>('configure_backup', { root, folder, enabled, mode }),
  backupStatus: (root: string) => invoke<BackupStatus>('backup_status', { root }),
  backupNow: (root: string, mode: BackupMode) =>
    invoke<BackupResult>('backup_now', { root, mode }),
  unlockBackupPassphrase: (passphrase: string) =>
    invoke<void>('unlock_backup_passphrase', { passphrase }),
  lockBackupPassphrase: () => invoke<void>('lock_backup_passphrase'),
  backupPassphraseStatus: () => invoke<boolean>('backup_passphrase_status'),
  setBackupKind: (kind: BackupKind) =>
    invoke<BackupSettings>('set_backup_kind', { kind }),
  setBackupEncryption: (mode: BackupEncryption) =>
    invoke<BackupSettings>('set_backup_encryption', { mode }),
  importRecoveryIdentity: (identity: string) =>
    invoke<BackupSettings>('import_recovery_identity', { identity }),
  restoreBackup: (archive: string, target: string, passphrase: string | null) =>
    invoke<string>('restore_backup', { archive, target, passphrase }),
  restoreLatestBackup: (folder: string, target: string, passphrase: string | null) =>
    invoke<string>('restore_latest_backup', { folder, target, passphrase }),
  localAiStatus: () => invoke<LocalAiStatus>('local_ai_status'),
  configureLocalAi: (
    provider: LocalAiProvider,
    endpoint: string,
    model: string,
    enabled: boolean,
  ) => invoke<LocalAiStatus>('configure_local_ai', { provider, endpoint, model, enabled }),
  localAiComplete: (prompt: string, context: string | null) =>
    invoke<string>('local_ai_complete', { prompt, context }),
  deleteNote: (root: string, path: string) => invoke<void>('delete_note', { root, path }),
  deleteFolder: (root: string, path: string) => invoke<void>('delete_folder', { root, path }),
  openNoteExternally: (root: string, path: string) =>
    invoke<void>('open_note_externally', { root, path }),
};
