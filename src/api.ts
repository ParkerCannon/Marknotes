import { invoke } from '@tauri-apps/api/core';
import type {
  BackupMode,
  BackupResult,
  BackupSettings,
  BackupStatus,
  CanvasMeta,
  FolderMeta,
  GraphData,
  LocalAiProvider,
  LocalAiStatus,
  Note,
  NoteMeta,
  QueryResult,
  SavedQuery,
  VaultInfo,
} from './types';

export const api = {
  ensureDefaultVault: () => invoke<VaultInfo>('ensure_default_vault'),
  openVault: (path: string) => invoke<VaultInfo>('open_vault', { path }),
  listNotes: (root: string, query?: string) =>
    invoke<NoteMeta[]>('list_notes', { root, query: query ?? null }),
  listFolders: (root: string) => invoke<FolderMeta[]>('list_folders', { root }),
  readNote: (root: string, path: string) => invoke<Note>('read_note', { root, path }),
  writeNote: (root: string, path: string, content: string) =>
    invoke<NoteMeta>('write_note', { root, path, content }),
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
  restoreBackup: (archive: string, target: string) =>
    invoke<string>('restore_backup', { archive, target }),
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
};
