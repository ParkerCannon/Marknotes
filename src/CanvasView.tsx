import { useCallback, useEffect, useRef, useState, type PointerEvent, type WheelEvent } from 'react';
import { api } from './api';
import type { CanvasDocument, CanvasEdge, CanvasMeta, CanvasNode, NoteMeta } from './types';

interface CanvasViewProps {
  root: string;
  notes: NoteMeta[];
  onOpenNote: (path: string) => void;
  onStatus: (status: string) => void;
}

const EMPTY_DOCUMENT: CanvasDocument = { nodes: [], edges: [] };

function parseCanvas(raw: string): CanvasDocument {
  const parsed = JSON.parse(raw) as Partial<CanvasDocument>;
  return {
    ...parsed,
    nodes: Array.isArray(parsed.nodes) ? parsed.nodes : [],
    edges: Array.isArray(parsed.edges) ? parsed.edges : [],
  };
}

function randomId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function nodeLabel(node: CanvasNode, notes: NoteMeta[]): string {
  if (node.type === 'file' && node.file) {
    const path = node.file;
    return (
      notes.find((note) => note.path === path)?.title
      ?? path.split('/').pop()?.replace(/\.md$/i, '')
      ?? path
    );
  }
  if (node.type === 'text') return node.text?.split('\n')[0] || 'Text card';
  if (node.type === 'link') return node.url ?? 'Link';
  return node.label ?? 'Group';
}

function nodePreview(node: CanvasNode): string {
  if (node.type === 'text') return node.text?.replace(/^#+\s*/, '') ?? '';
  if (node.type === 'link') return node.url ?? '';
  return node.subpath ?? '';
}

export default function CanvasView({ root, notes, onOpenNote, onStatus }: CanvasViewProps) {
  const [canvases, setCanvases] = useState<CanvasMeta[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [document, setDocument] = useState<CanvasDocument>(EMPTY_DOCUMENT);
  const [selected, setSelected] = useState<string[]>([]);
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 80, y: 60 });

  const docRef = useRef(document);
  const activeRef = useRef<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const dragRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    nodeX: number;
    nodeY: number;
  } | null>(null);
  const panRef = useRef<{ startX: number; startY: number; panX: number; panY: number } | null>(null);

  const refreshCanvases = useCallback(async () => {
    const items = await api.listCanvases(root);
    setCanvases(items);
    return items;
  }, [root]);

  const save = useCallback(
    async (path: string, doc: CanvasDocument) => {
      try {
        await api.writeCanvas(root, path, JSON.stringify(doc, null, 2));
        onStatus('Canvas saved');
      } catch (error) {
        onStatus(`Canvas save failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
    [onStatus, root],
  );

  const flush = useCallback(() => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    const path = activeRef.current;
    if (path) void save(path, docRef.current);
  }, [save]);

  const queueSave = useCallback(
    (doc: CanvasDocument) => {
      docRef.current = doc;
      setDocument(doc);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        const path = activeRef.current;
        if (path) void save(path, doc);
      }, 450);
    },
    [save],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        let items = await refreshCanvases();
        if (items.length === 0) {
          const created = await api.createCanvas(root, 'Canvas 1');
          items = await refreshCanvases();
          if (!items.some((item) => item.path === created.path)) items = [...items, created];
        }
        if (!cancelled && items[0]) setActivePath(items[0].path);
      } catch (error) {
        if (!cancelled) onStatus(`Canvas failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [onStatus, refreshCanvases, root]);

  useEffect(() => {
    if (!activePath) return;
    let cancelled = false;
    activeRef.current = activePath;
    api
      .readCanvas(root, activePath)
      .then((raw) => {
        if (cancelled) return;
        const doc = parseCanvas(raw);
        docRef.current = doc;
        setDocument(doc);
        setSelected([]);
      })
      .catch((error: unknown) => {
        if (!cancelled) onStatus(`Could not open canvas: ${error instanceof Error ? error.message : String(error)}`);
      });
    return () => {
      cancelled = true;
    };
  }, [activePath, onStatus, root]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      if (activeRef.current) void save(activeRef.current, docRef.current);
    };
  }, [save]);

  const selectCanvas = async (path: string) => {
    flush();
    setActivePath(path);
  };

  const newCanvas = async () => {
    const title = window.prompt('Canvas name', 'Canvas');
    if (title === null) return;
    try {
      flush();
      const created = await api.createCanvas(root, title);
      await refreshCanvases();
      setActivePath(created.path);
    } catch (error) {
      onStatus(`Could not create canvas: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const addCard = async () => {
    const title = window.prompt('Card title', 'New idea');
    if (title === null) return;
    try {
      const note = await api.createNote(root, null, title);
      const node: CanvasNode = {
        id: randomId(),
        type: 'file',
        file: note.meta.path,
        x: Math.round(-pan.x + 40 + document.nodes.length * 24),
        y: Math.round(-pan.y + 40 + document.nodes.length * 18),
        width: 260,
        height: 170,
      };
      queueSave({ ...document, nodes: [...document.nodes, node] });
      onStatus(`Card created from ${note.meta.path}`);
    } catch (error) {
      onStatus(`Could not create card: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const connectSelected = () => {
    if (selected.length !== 2) return;
    const edge: CanvasEdge = {
      id: randomId(),
      fromNode: selected[0],
      toNode: selected[1],
      toEnd: 'arrow',
    };
    queueSave({ ...document, edges: [...document.edges, edge] });
    setSelected([]);
  };

  const deleteSelected = () => {
    if (selected.length === 0) return;
    const nextNodes = document.nodes.filter((node) => !selected.includes(node.id));
    const nextEdges = document.edges.filter(
      (edge) => !selected.includes(edge.fromNode) && !selected.includes(edge.toNode),
    );
    queueSave({ ...document, nodes: nextNodes, edges: nextEdges });
    setSelected([]);
  };

  const nodeCenter = (node: CanvasNode) => ({ x: node.x + node.width / 2, y: node.y + node.height / 2 });

  const onNodePointerDown = (event: PointerEvent<HTMLDivElement>, node: CanvasNode) => {
    event.stopPropagation();
    if (event.shiftKey) {
      setSelected((current) =>
        current.includes(node.id) ? current.filter((id) => id !== node.id) : [...current, node.id],
      );
      return;
    }
    setSelected([node.id]);
    dragRef.current = {
      id: node.id,
      startX: event.clientX,
      startY: event.clientY,
      nodeX: node.x,
      nodeY: node.y,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current) {
      const drag = dragRef.current;
      const next = document.nodes.map((node) =>
        node.id === drag.id
          ? {
              ...node,
              x: Math.round(drag.nodeX + (event.clientX - drag.startX) / scale),
              y: Math.round(drag.nodeY + (event.clientY - drag.startY) / scale),
            }
          : node,
      );
      queueSave({ ...document, nodes: next });
      return;
    }
    if (panRef.current) {
      setPan({
        x: panRef.current.panX + event.clientX - panRef.current.startX,
        y: panRef.current.panY + event.clientY - panRef.current.startY,
      });
    }
  };

  const onPointerUp = () => {
    dragRef.current = null;
    panRef.current = null;
  };

  const onWheel = (event: WheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    setScale((current) => Math.min(2, Math.max(0.35, current * (event.deltaY > 0 ? 0.92 : 1.08))));
  };

  return (
    <div className="canvas-view">
      <div className="view-toolbar">
        <select
          className="canvas-select"
          value={activePath ?? ''}
          onChange={(event) => void selectCanvas(event.target.value)}
          aria-label="Canvas"
        >
          {canvases.map((canvas) => (
            <option key={canvas.path} value={canvas.path}>{canvas.name}</option>
          ))}
        </select>
        <button className="button subtle" onClick={() => void newCanvas()}>New canvas</button>
        <button className="button subtle" onClick={() => void addCard()}>Add card</button>
        <button className="button subtle" onClick={connectSelected} disabled={selected.length !== 2}>
          Connect
        </button>
        <button className="button subtle" onClick={deleteSelected} disabled={selected.length === 0}>
          Delete
        </button>
        <span className="toolbar-note">Shift-click to select two cards, then Connect.</span>
      </div>
      <div
        className="canvas-viewport"
        onPointerDown={(event) => {
          panRef.current = {
            startX: event.clientX,
            startY: event.clientY,
            panX: pan.x,
            panY: pan.y,
          };
          setSelected([]);
        }}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerUp}
        onWheel={onWheel}
      >
        <div
          className="canvas-layer"
          style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})` }}
        >
          <svg
            className="canvas-edges"
            viewBox="-10000 -10000 20000 20000"
            width="20000"
            height="20000"
            style={{ position: 'absolute', left: -10000, top: -10000, overflow: 'visible' }}
            aria-hidden="true"
          >
            {document.edges.map((edge) => {
              const from = document.nodes.find((node) => node.id === edge.fromNode);
              const to = document.nodes.find((node) => node.id === edge.toNode);
              if (!from || !to) return null;
              const a = nodeCenter(from);
              const b = nodeCenter(to);
              return (
                <line
                  key={edge.id}
                  className="canvas-edge"
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  strokeWidth={2}
                  markerEnd="url(#arrow)"
                />
              );
            })}
            <defs>
              <marker id="arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path className="canvas-arrow" d="M0,0 L8,4 L0,8 z" />
              </marker>
            </defs>
          </svg>

          {document.nodes.map((node) => (
            <div
              key={node.id}
              className={`canvas-node ${selected.includes(node.id) ? 'is-selected' : ''} type-${node.type}`}
              style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
              onPointerDown={(event) => onNodePointerDown(event, node)}
              onDoubleClick={() => {
                if (node.type === 'file' && node.file) onOpenNote(node.file);
              }}
            >
              <span className="canvas-node-type">{node.type}</span>
              <strong>{nodeLabel(node, notes)}</strong>
              {nodePreview(node) && <p>{nodePreview(node)}</p>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
