import { invoke } from '@tauri-apps/api/core';
import type {
  CanvasMeta,
  GraphData,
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
  readNote: (root: string, path: string) => invoke<Note>('read_note', { root, path }),
  writeNote: (root: string, path: string, content: string) =>
    invoke<NoteMeta>('write_note', { root, path, content }),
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
  deleteNote: (root: string, path: string) => invoke<void>('delete_note', { root, path }),
};
