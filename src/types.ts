export interface VaultInfo {
  path: string;
  name: string;
  noteCount: number;
}

export interface NoteMeta {
  path: string;
  title: string;
  modified: string;
  size: number;
  hash: string;
  tags: string[];
  color: string | null;
}

export interface Note {
  meta: NoteMeta;
  content: string;
}

export interface FolderMeta {
  path: string;
  name: string;
  parent: string | null;
  color: string | null;
}

export interface MoveResult {
  from: string;
  to: string;
  movedNotes: number;
}

export interface ConsolidatedSource {
  source: string;
  target: string;
  notes: number;
  folders: number;
}

export interface ConsolidateResult {
  mainVault: string;
  sources: ConsolidatedSource[];
  movedNotes: number;
  movedFolders: number;
}

export interface ExportResult {
  path: string;
  files: number;
  folders: number;
}

export interface VaultCandidate {
  path: string;
  name: string;
  noteCount: number;
  folderCount: number;
  hasObsidian: boolean;
}

export type GraphNodeKind = 'note' | 'folder';
export type GraphEdgeKind = 'link' | 'contains' | 'sibling';

export interface GraphNode {
  id: string;
  path: string;
  title: string;
  kind: GraphNodeKind;
  color: string | null;
  degree: number;
}

export interface GraphEdge {
  source: string;
  target: string;
  kind: GraphEdgeKind;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
  unresolved: string[];
  totalNotes: number;
  truncated: boolean;
}

export interface CanvasMeta {
  path: string;
  name: string;
}

export interface CanvasNode {
  id: string;
  type: 'text' | 'file' | 'link' | 'group';
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  text?: string;
  file?: string;
  subpath?: string;
  url?: string;
  label?: string;
  [key: string]: unknown;
}

export interface CanvasEdge {
  id: string;
  fromNode: string;
  toNode: string;
  fromSide?: string;
  toSide?: string;
  fromEnd?: string;
  toEnd?: string;
  label?: string;
  color?: string;
  [key: string]: unknown;
}

export interface CanvasDocument {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  [key: string]: unknown;
}

export interface SortSpec {
  field: string;
  direction: 'asc' | 'desc';
}

export interface MarknotesQuery {
  version: number;
  name?: string | null;
  where?: Record<string, unknown>;
  sort?: SortSpec[];
  columns?: string[];
  limit?: number;
}

export interface QueryCell {
  field: string;
  value: string;
}

export interface QueryRow {
  path: string;
  title: string;
  cells: QueryCell[];
}

export interface QueryResult {
  columns: string[];
  rows: QueryRow[];
  total: number;
  truncated: boolean;
}

export interface SavedQuery {
  path: string;
  noteTitle: string;
  name: string;
  query: MarknotesQuery;
}

export type BackupMode = 'daily' | 'continuous';
export type BackupKind = 'plain' | 'encrypted';
export type BackupEncryption = 'identity' | 'passphrase';

export interface BackupSettings {
  enabled: boolean;
  folder: string;
  mode: BackupMode;
  kind: BackupKind;
  encryption: BackupEncryption;
  identity: string;
  recipient: string;
  lastSnapshot: string | null;
  lastBatch: string | null;
}

export interface BackupStatus {
  enabled: boolean;
  folder: string;
  mode: BackupMode;
  kind: BackupKind;
  encryption: BackupEncryption;
  recipient: string;
  lastSnapshot: string | null;
  lastBatch: string | null;
  snapshotCount: number;
  batchCount: number;
  pendingChanges: number;
}

export interface BackupResult {
  created: boolean;
  kind: string;
  path: string;
  message: string;
  pendingChanges: number;
}

export type TabKind = 'note' | 'graph' | 'canvas' | 'query' | 'backup' | 'assistant' | 'blank';

export interface WorkspaceTab {
  id: string;
  kind: TabKind;
  path: string | null;
  color: string | null;
  pinned: boolean;
}

export interface WorkspacePane {
  id: string;
  tabs: WorkspaceTab[];
  activeTabId: string | null;
}

export interface WorkspaceState {
  vaultPath: string;
  panes: WorkspacePane[];
  activePaneId: string;
  splitRatio: number;
}

export type LocalAiProvider = 'ollama' | 'llamaCpp';

export interface LocalAiStatus {
  supported: boolean;
  reason: string | null;
  runtimeAvailable: boolean;
  models: string[];
  ramGb: number;
  cpuCores: number;
  enabled: boolean;
  provider: LocalAiProvider;
  endpoint: string;
  model: string;
}
