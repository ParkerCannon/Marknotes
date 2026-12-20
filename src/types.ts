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
}

export interface Note {
  meta: NoteMeta;
  content: string;
}

export interface GraphNode {
  id: string;
  path: string;
  title: string;
  degree: number;
}

export interface GraphEdge {
  source: string;
  target: string;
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
