import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type WheelEvent } from 'react';
import { api } from './api';
import { isNoteColor, normalizeNoteColor } from './noteColors';
import {
  normalizeSelection,
  selectionKey,
  toggleSelection,
  type SelectionItem,
} from './selection';
import type { Theme } from './theme';
import type { GraphData, GraphEdge, GraphNode } from './types';

interface GraphViewProps {
  root: string;
  focus: string | null;
  theme: Theme;
  revision?: number;
  selection: readonly SelectionItem[];
  onSelect: (items: SelectionItem[]) => void;
  onContextMenu: (x: number, y: number, item: SelectionItem) => void;
  focusRequest?: { path: string; token: number } | null;
  onOpenNote: (path: string) => void;
  onStatus: (status: string) => void;
}

interface Point {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

interface GraphPalette {
  background: string;
  edge: string;
  folderEdge: string;
  siblingEdge: string;
  node: string;
  nodeStrong: string;
  nodeHover: string;
  nodeRing: string;
  folder: string;
  folderStrong: string;
  label: string;
}

const FALLBACK_PALETTE: GraphPalette = {
  background: '#f7f6f3',
  edge: 'rgba(79, 111, 82, 0.35)',
  folderEdge: 'rgba(79, 111, 82, 0.55)',
  siblingEdge: 'rgba(79, 111, 82, 0.18)',
  node: '#879a87',
  nodeStrong: '#4f6f52',
  nodeHover: '#9c4a42',
  nodeRing: '#ffffff',
  folder: '#66826a',
  folderStrong: '#3c5c41',
  label: '#262822',
};

function readPalette(canvas: HTMLCanvasElement | null): GraphPalette {
  if (!canvas) return FALLBACK_PALETTE;
  const styles = getComputedStyle(canvas);
  const token = (name: string, fallback: string) => styles.getPropertyValue(name).trim() || fallback;
  return {
    background: token('--graph-bg', FALLBACK_PALETTE.background),
    edge: token('--graph-edge', FALLBACK_PALETTE.edge),
    folderEdge: token('--graph-folder-edge', FALLBACK_PALETTE.folderEdge),
    siblingEdge: token('--graph-sibling-edge', FALLBACK_PALETTE.siblingEdge),
    node: token('--graph-node', FALLBACK_PALETTE.node),
    nodeStrong: token('--graph-node-strong', FALLBACK_PALETTE.nodeStrong),
    nodeHover: token('--graph-node-hover', FALLBACK_PALETTE.nodeHover),
    nodeRing: token('--graph-node-ring', FALLBACK_PALETTE.nodeRing),
    folder: token('--graph-folder', FALLBACK_PALETTE.folder),
    folderStrong: token('--graph-folder-strong', FALLBACK_PALETTE.folderStrong),
    label: token('--graph-label', FALLBACK_PALETTE.label),
  };
}

const EMPTY_GRAPH: GraphData = {
  nodes: [],
  edges: [],
  unresolved: [],
  totalNotes: 0,
  truncated: false,
};

const EDGE_ORDER: Record<GraphEdge['kind'], number> = {
  contains: 0,
  sibling: 1,
  link: 2,
};

function nodeRadius(node: GraphNode, scale: number): number {
  return Math.max(4, Math.min(14, 4 + Math.sqrt(node.degree) * 2)) * scale;
}

function folderSize(node: GraphNode, scale: number): number {
  return Math.max(11, Math.min(20, 12 + Math.sqrt(node.degree) * 2)) * scale;
}

function parentOf(path: string): string | null {
  const slash = path.lastIndexOf('/');
  return slash > 0 ? path.slice(0, slash) : null;
}

function hierarchyPositions(
  nodes: GraphNode[],
  contains: GraphEdge[],
  allFolderPaths: Set<string>,
): Map<string, Point> {
  const parents = new Map<string, string>();
  for (const edge of contains) {
    if (allFolderPaths.has(edge.target)) parents.set(edge.target, edge.source);
  }

  const depthOf = (path: string, seen = new Set<string>()): number => {
    if (seen.has(path)) return 0;
    seen.add(path);
    const parent = parents.get(path) ?? parentOf(path);
    if (!parent || !allFolderPaths.has(parent)) return 0;
    return depthOf(parent, seen) + 1;
  };

  const groups = new Map<number, GraphNode[]>();
  for (const node of nodes) {
    const parent = parentOf(node.path);
    const depth = node.kind === 'folder'
      ? depthOf(node.path)
      : parent && allFolderPaths.has(parent) ? depthOf(parent) + 1 : 0;
    const list = groups.get(depth) ?? [];
    list.push(node);
    groups.set(depth, list);
  }

  const maxDepth = Math.max(0, ...groups.keys());
  const points = new Map<string, Point>();
  for (const [depth, list] of groups) {
    list.sort((a, b) => a.path.localeCompare(b.path));
    const spacing = depth === 0 ? 110 : 82;
    list.forEach((node, index) => {
      points.set(node.id, {
        x: (index - (list.length - 1) / 2) * spacing,
        y: (depth - maxDepth / 2) * 95,
        vx: 0,
        vy: 0,
      });
    });
  }
  return points;
}

export default function GraphView({
  root,
  focus,
  theme,
  revision = 0,
  selection,
  onSelect,
  onContextMenu,
  focusRequest,
  onOpenNote,
  onStatus,
}: GraphViewProps) {
  const [graph, setGraph] = useState<GraphData>(EMPTY_GRAPH);
  const [scope, setScope] = useState<'local' | 'all'>('all');
  const [depth, setDepth] = useState(1);
  const [layout, setLayout] = useState<'force' | 'hierarchy'>('force');
  const [showFolders, setShowFolders] = useState(true);
  const [showSiblings, setShowSiblings] = useState(true);
  const [showLinks, setShowLinks] = useState(true);
  const [focusPath, setFocusPath] = useState<string | null>(focus);
  const [loading, setLoading] = useState(true);
  const [reloadToken, setReloadToken] = useState(0);
  const [canvasMenu, setCanvasMenu] = useState<{ x: number; y: number } | null>(null);
  const [marquee, setMarquee] = useState<{
    startX: number; startY: number; x: number; y: number; additive: boolean;
  } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const positions = useRef(new Map<string, Point>());
  const transform = useRef({ panX: 0, panY: 0, scale: 1 });
  const hovered = useRef<string | null>(null);
  const dragging = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const palette = useRef<GraphPalette>(FALLBACK_PALETTE);
  const redraw = useRef<() => void>(() => {});
  const selectedRef = useRef<Set<string>>(new Set());
  const adjacencyRef = useRef<{ children: Map<string, string[]>; neighbors: Map<string, Set<string>> }>({
    children: new Map(),
    neighbors: new Map(),
  });

  useEffect(() => {
    setFocusPath(focus);
  }, [focus, root]);

  useEffect(() => {
    if (!focusRequest) return;
    setFocusPath(focusRequest.path);
    setScope('local');
  }, [focusRequest?.token]);

  useEffect(() => {
    selectedRef.current = new Set(selection.map(selectionKey));
    redraw.current();
  }, [selection]);

  const visibleNodes = useMemo(
    () => graph.nodes.filter((node) => showFolders || node.kind === 'note'),
    [graph.nodes, showFolders],
  );
  const visibleIds = useMemo(
    () => new Set(visibleNodes.map((node) => node.id)),
    [visibleNodes],
  );
  const visibleEdges = useMemo(
    () =>
      graph.edges.filter((edge) => {
        if (!visibleIds.has(edge.source) || !visibleIds.has(edge.target)) return false;
        if (edge.kind === 'contains') return showFolders;
        if (edge.kind === 'sibling') return showSiblings;
        return showLinks;
      }),
    [graph.edges, visibleIds, showFolders, showSiblings, showLinks],
  );
  const allFolderPaths = useMemo(
    () => new Set(graph.nodes.filter((node) => node.kind === 'folder').map((node) => node.path)),
    [graph.nodes],
  );
  const adjacency = useMemo(() => {
    const children = new Map<string, string[]>();
    const neighbors = new Map<string, Set<string>>();
    const addNeighbor = (a: string, b: string) => {
      const set = neighbors.get(a) ?? new Set<string>();
      set.add(b);
      neighbors.set(a, set);
    };
    for (const edge of visibleEdges) {
      addNeighbor(edge.source, edge.target);
      addNeighbor(edge.target, edge.source);
      if (edge.kind === 'contains') {
        const list = children.get(edge.source) ?? [];
        list.push(edge.target);
        children.set(edge.source, list);
      }
    }
    return { children, neighbors };
  }, [visibleEdges]);
  adjacencyRef.current = adjacency;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .graphData(root, scope === 'local' ? focusPath : null, depth, scope === 'all' ? 600 : 1200)
      .then((data) => {
        if (!cancelled) {
          setGraph(data);
          setLoading(false);
          const notes = data.nodes.filter((node) => node.kind === 'note').length;
          const folders = data.nodes.length - notes;
          const links = data.edges.filter((edge) => edge.kind === 'link').length;
          const summary = `${notes} notes · ${folders} folders · ${links} links`;
          onStatus(data.truncated ? `Graph truncated · ${summary}` : summary);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setLoading(false);
          onStatus(`Graph failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [root, focusPath, scope, depth, revision, reloadToken, onStatus]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;

    let frame = 0;
    let iteration = 0;
    let width = 0;
    let height = 0;
    const nodes = visibleNodes;
    const edges = [...visibleEdges].sort((a, b) => EDGE_ORDER[a.kind] - EDGE_ORDER[b.kind]);
    const points = positions.current;
    palette.current = readPalette(canvas);

    const contains = edges.filter((edge) => edge.kind === 'contains');
    points.clear();
    if (layout === 'hierarchy') {
      const initial = hierarchyPositions(nodes, contains, allFolderPaths);
      for (const [id, point] of initial) points.set(id, point);
      transform.current = { panX: 0, panY: 0, scale: Math.min(1, transform.current.scale) };
    } else {
      nodes.forEach((node, index) => {
        const angle = (index / Math.max(1, nodes.length)) * Math.PI * 2;
        const radius = 80 + Math.sqrt(index + 1) * 18;
        points.set(node.id, {
          x: Math.cos(angle) * radius,
          y: Math.sin(angle) * radius,
          vx: 0,
          vy: 0,
        });
      });
    }

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const ratio = window.devicePixelRatio || 1;
      width = rect.width;
      height = rect.height;
      canvas.width = Math.max(1, Math.floor(width * ratio));
      canvas.height = Math.max(1, Math.floor(height * ratio));
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
    };

    const toScreen = (point: Point) => {
      const { panX, panY, scale } = transform.current;
      return {
        x: width / 2 + (point.x + panX) * scale,
        y: height / 2 + (point.y + panY) * scale,
      };
    };

    const draw = () => {
      const colors = palette.current;
      const scale = transform.current.scale;
      const hoverId = hovered.current;
      const bold = new Set<string>();
      const medium = new Set<string>();
      if (hoverId) {
        bold.add(hoverId);
        const { children, neighbors } = adjacencyRef.current;
        const queue = [hoverId];
        while (queue.length > 0) {
          const current = queue.shift()!;
          for (const child of children.get(current) ?? []) {
            if (!bold.has(child)) {
              bold.add(child);
              queue.push(child);
            }
          }
        }
        for (const neighbor of neighbors.get(hoverId) ?? []) {
          if (!bold.has(neighbor)) medium.add(neighbor);
        }
      }
      const tierOf = (id: string): 'bold' | 'medium' | 'faded' =>
        !hoverId ? 'bold' : bold.has(id) ? 'bold' : medium.has(id) ? 'medium' : 'faded';

      context.clearRect(0, 0, width, height);
      context.fillStyle = colors.background;
      context.fillRect(0, 0, width, height);

      const edgeOrder = { faded: 0, medium: 1, bold: 2 };
      const orderedEdges = [...edges].sort((a, b) => {
        const ta = Math.min(edgeOrder[tierOf(a.source)], edgeOrder[tierOf(a.target)]);
        const tb = Math.min(edgeOrder[tierOf(b.source)], edgeOrder[tierOf(b.target)]);
        return ta - tb;
      });
      for (const edge of orderedEdges) {
        const from = points.get(edge.source);
        const to = points.get(edge.target);
        if (!from || !to) continue;
        const tier = bold.has(edge.source) && bold.has(edge.target)
          ? 'bold'
          : (bold.has(edge.source) || bold.has(edge.target) || (medium.has(edge.source) && medium.has(edge.target)))
            ? 'medium'
            : 'faded';
        const a = toScreen(from);
        const b = toScreen(to);
        context.globalAlpha = tier === 'bold' ? 1 : tier === 'medium' ? 0.55 : 0.12;
        context.beginPath();
        if (edge.kind === 'contains') {
          context.setLineDash([5, 4]);
          context.lineWidth = tier === 'bold' ? 2 : 1.25;
          context.strokeStyle = colors.folderEdge;
        } else if (edge.kind === 'sibling') {
          context.setLineDash([1.5, 4]);
          context.lineWidth = tier === 'bold' ? 1.75 : 1;
          context.strokeStyle = colors.siblingEdge;
        } else {
          context.setLineDash([]);
          context.lineWidth = tier === 'bold' ? 2 : 1.1;
          context.strokeStyle = colors.edge;
        }
        context.moveTo(a.x, a.y);
        context.lineTo(b.x, b.y);
        context.stroke();
      }
      context.setLineDash([]);

      const orderedNodes = [...nodes].sort((a, b) => {
        const order = { faded: 0, medium: 1, bold: 2 };
        return order[tierOf(a.id)] - order[tierOf(b.id)];
      });
      for (const node of orderedNodes) {
        const point = points.get(node.id);
        if (!point) continue;
        const screen = toScreen(point);
        const tier = tierOf(node.id);
        const isBold = tier === 'bold' && hoverId !== null;
        const isSelected = selectedRef.current.has(node.id);
        context.globalAlpha = tier === 'bold' ? 1 : tier === 'medium' ? 0.72 : 0.22;

        if (node.kind === 'folder') {
          const size = folderSize(node, scale) * (isBold ? 1.12 : 1);
          const half = size / 2;
          const radius = Math.max(2, size * 0.22);
          const folderColor = isNoteColor(node.color) ? normalizeNoteColor(node.color) : null;
          context.beginPath();
          context.roundRect(screen.x - half, screen.y - half, size, size, radius);
          context.fillStyle = folderColor ?? (isBold ? colors.folderStrong : colors.folder);
          context.fill();
          context.strokeStyle = isBold ? colors.nodeHover : colors.nodeRing;
          context.lineWidth = isBold ? 3.5 : 2;
          context.stroke();
          if (isSelected) {
            context.globalAlpha = 1;
            context.beginPath();
            context.roundRect(screen.x - half - 3, screen.y - half - 3, size + 6, size + 6, radius + 2);
            context.strokeStyle = colors.nodeHover;
            context.lineWidth = 2.5;
            context.stroke();
            context.globalAlpha = tier === 'bold' ? 1 : tier === 'medium' ? 0.72 : 0.22;
          }
        } else {
          const radius = nodeRadius(node, scale) * (isBold ? 1.15 : 1);
          const chosen = isNoteColor(node.color) ? normalizeNoteColor(node.color) : null;
          context.beginPath();
          context.arc(screen.x, screen.y, radius, 0, Math.PI * 2);
          context.fillStyle = chosen ?? (isBold ? colors.nodeStrong : node.degree > 4 ? colors.nodeStrong : colors.node);
          context.fill();
          context.strokeStyle = isBold ? colors.nodeHover : colors.nodeRing;
          context.lineWidth = isBold ? 3.5 : 2;
          context.stroke();
          if (isSelected) {
            context.globalAlpha = 1;
            context.beginPath();
            context.arc(screen.x, screen.y, radius + 4, 0, Math.PI * 2);
            context.strokeStyle = colors.nodeHover;
            context.lineWidth = 2.5;
            context.stroke();
            context.globalAlpha = tier === 'bold' ? 1 : tier === 'medium' ? 0.72 : 0.22;
          }
        }

        if (tier !== 'faded' || node.kind === 'folder' || scale > 0.85) {
          context.fillStyle = colors.label;
          context.font = `${isBold ? '700 ' : node.kind === 'folder' ? '600 ' : ''}${Math.max(10, (isBold ? 12 : 11) * scale)}px Inter, system-ui, sans-serif`;
          context.textAlign = 'center';
          const offset = node.kind === 'folder'
            ? folderSize(node, scale) / 2 + 13
            : nodeRadius(node, scale) + 14;
          context.fillText(node.title, screen.x, screen.y + offset);
        }
      }
      context.globalAlpha = 1;
    };

    const simulate = () => {
      iteration += 1;
      const count = nodes.length;
      for (let i = 0; i < count; i += 1) {
        const a = points.get(nodes[i].id);
        if (!a) continue;
        for (let j = i + 1; j < count; j += 1) {
          const b = points.get(nodes[j].id);
          if (!b) continue;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const distanceSq = Math.max(36, dx * dx + dy * dy);
          const force = 2600 / distanceSq;
          const distance = Math.sqrt(distanceSq);
          const fx = (dx / distance) * force;
          const fy = (dy / distance) * force;
          a.vx -= fx;
          a.vy -= fy;
          b.vx += fx;
          b.vy += fy;
        }
      }

      for (const edge of edges) {
        const a = points.get(edge.source);
        const b = points.get(edge.target);
        if (!a || !b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distance = Math.max(1, Math.hypot(dx, dy));
        const target = edge.kind === 'contains' ? 105 : edge.kind === 'sibling' ? 145 : 130;
        const stiffness = edge.kind === 'contains' ? 0.009 : edge.kind === 'sibling' ? 0.0025 : 0.006;
        const force = (distance - target) * stiffness;
        const fx = (dx / distance) * force;
        const fy = (dy / distance) * force;
        a.vx += fx;
        a.vy += fy;
        b.vx -= fx;
        b.vy -= fy;
      }

      for (const point of points.values()) {
        point.vx -= point.x * 0.0015;
        point.vy -= point.y * 0.0015;
        point.vx *= 0.84;
        point.vy *= 0.84;
        point.x += point.vx;
        point.y += point.vy;
      }
    };

    const tick = () => {
      resize();
      if (layout === 'force' && iteration < 180) simulate();
      draw();
      if (layout === 'force' && iteration < 180) frame = requestAnimationFrame(tick);
    };

    resize();
    draw();
    redraw.current = draw;
    frame = requestAnimationFrame(tick);
    const observer = new ResizeObserver(() => {
      resize();
      draw();
    });
    observer.observe(canvas);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      redraw.current = () => {};
    };
  }, [visibleNodes, visibleEdges, layout, allFolderPaths]);

  useEffect(() => {
    palette.current = readPalette(canvasRef.current);
    redraw.current();
  }, [theme]);

  const findNode = (event: PointerEvent<HTMLCanvasElement> | MouseEvent<HTMLCanvasElement> | WheelEvent<HTMLCanvasElement>): GraphNode | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const screenX = event.clientX - rect.left;
    const screenY = event.clientY - rect.top;
    const { panX, panY, scale } = transform.current;
    for (const node of visibleNodes) {
      const point = positions.current.get(node.id);
      if (!point) continue;
      const x = rect.width / 2 + (point.x + panX) * scale;
      const y = rect.height / 2 + (point.y + panY) * scale;
      const radius = (node.kind === 'folder' ? folderSize(node, scale) / 2 : nodeRadius(node, scale)) + 3;
      if (Math.hypot(screenX - x, screenY - y) <= radius) return node;
    }
    return null;
  };

  const noteCount = visibleNodes.filter((node) => node.kind === 'note').length;
  const folderCount = visibleNodes.length - noteCount;

  useEffect(() => {
    if (!canvasMenu) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setCanvasMenu(null);
    };
    const onDown = () => setCanvasMenu(null);
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [canvasMenu]);

  const nodesInRect = (left: number, top: number, right: number, bottom: number): SelectionItem[] => {
    const canvas = canvasRef.current;
    if (!canvas) return [];
    const bounds = canvas.getBoundingClientRect();
    const { panX, panY, scale } = transform.current;
    const hits: SelectionItem[] = [];
    for (const node of visibleNodes) {
      const point = positions.current.get(node.id);
      if (!point) continue;
      const x = bounds.left + bounds.width / 2 + (point.x + panX) * scale;
      const y = bounds.top + bounds.height / 2 + (point.y + panY) * scale;
      if (x >= left && x <= right && y >= top && y <= bottom) {
        hits.push({ kind: node.kind, path: node.path });
      }
    }
    return hits;
  };

  return (
    <div className="graph-view">
      <div className="view-toolbar graph-toolbar">
        <div className="segmented">
          <button
            className={scope === 'local' ? 'is-active' : ''}
            onClick={() => setScope('local')}
            disabled={!focus && !focusPath}
          >
            Local
          </button>
          <button
            className={scope === 'all' ? 'is-active' : ''}
            onClick={() => {
              setFocusPath(null);
              setScope('all');
            }}
          >
            All
          </button>
        </div>
        {scope === 'local' && (
          <label className="inline-control">
            Depth
            <input
              type="range"
              min={1}
              max={3}
              value={depth}
              onChange={(event) => setDepth(Number(event.target.value))}
            />
            {depth}
          </label>
        )}
        <div className="segmented" aria-label="Graph layout">
          <button
            className={layout === 'force' ? 'is-active' : ''}
            aria-pressed={layout === 'force'}
            onClick={() => setLayout('force')}
          >
            Force
          </button>
          <button
            className={layout === 'hierarchy' ? 'is-active' : ''}
            aria-pressed={layout === 'hierarchy'}
            onClick={() => setLayout('hierarchy')}
          >
            Hierarchy
          </button>
        </div>
        <div className="graph-toggles" aria-label="Graph elements">
          <button
            className={`graph-toggle ${showFolders ? 'is-active' : ''}`}
            aria-pressed={showFolders}
            onClick={() => setShowFolders((value) => !value)}
          >
            Folders
          </button>
          <button
            className={`graph-toggle ${showSiblings ? 'is-active' : ''}`}
            aria-pressed={showSiblings}
            onClick={() => setShowSiblings((value) => !value)}
          >
            Siblings
          </button>
          <button
            className={`graph-toggle ${showLinks ? 'is-active' : ''}`}
            aria-pressed={showLinks}
            onClick={() => setShowLinks((value) => !value)}
          >
            Links
          </button>
        </div>
        <span className="toolbar-note">
          {loading ? 'Building graph…' : `${noteCount} notes · ${folderCount} folders`}
        </span>
        <span className="graph-hint">Ctrl+click / drag-select · right-click for menu</span>
      </div>
      <canvas
        ref={canvasRef}
        className="graph-canvas"
        onPointerDown={(event) => {
          setCanvasMenu(null);
          const node = findNode(event);
          const modifier = event.ctrlKey || event.metaKey || event.shiftKey;
          if (node && modifier) {
            const item: SelectionItem = { kind: node.kind, path: node.path };
            onSelect(event.shiftKey && !event.ctrlKey && !event.metaKey
              ? normalizeSelection([...selection, item])
              : toggleSelection(selection, item));
            return;
          }
          if (node) {
            onSelect([{ kind: node.kind, path: node.path }]);
            if (node.kind === 'folder') {
              setFocusPath(node.path);
              setScope('local');
              onStatus(`Focused folder ${node.title}`);
            } else {
              onOpenNote(node.path);
            }
            return;
          }
          if (modifier) {
            setMarquee({
              startX: event.clientX,
              startY: event.clientY,
              x: event.clientX,
              y: event.clientY,
              additive: event.shiftKey,
            });
            event.currentTarget.setPointerCapture(event.pointerId);
            return;
          }
          onSelect([]);
          dragging.current = {
            x: event.clientX,
            y: event.clientY,
            panX: transform.current.panX,
            panY: transform.current.panY,
          };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (marquee) {
            setMarquee((current) => (current ? { ...current, x: event.clientX, y: event.clientY } : null));
            return;
          }
          if (dragging.current) {
            transform.current.panX = dragging.current.panX + (event.clientX - dragging.current.x) / transform.current.scale;
            transform.current.panY = dragging.current.panY + (event.clientY - dragging.current.y) / transform.current.scale;
            redraw.current();
            return;
          }
          const nextHover = findNode(event)?.id ?? null;
          if (nextHover !== hovered.current) {
            hovered.current = nextHover;
            redraw.current();
          }
        }}
        onPointerUp={() => {
          if (marquee) {
            const left = Math.min(marquee.startX, marquee.x);
            const right = Math.max(marquee.startX, marquee.x);
            const top = Math.min(marquee.startY, marquee.y);
            const bottom = Math.max(marquee.startY, marquee.y);
            const hits = nodesInRect(left, top, right, bottom);
            onSelect(normalizeSelection([...(marquee.additive ? selection : []), ...hits]));
            setMarquee(null);
          }
          dragging.current = null;
        }}
        onWheel={(event) => {
          event.preventDefault();
          const factor = event.deltaY > 0 ? 0.9 : 1.1;
          transform.current.scale = Math.min(2.5, Math.max(0.35, transform.current.scale * factor));
          redraw.current();
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          const node = findNode(event);
          if (node) onContextMenu(event.clientX, event.clientY, { kind: node.kind, path: node.path });
          else setCanvasMenu({ x: event.clientX, y: event.clientY });
        }}
      />
      {marquee && (
        <div
          className="graph-marquee"
          style={{
            left: Math.min(marquee.startX, marquee.x),
            top: Math.min(marquee.startY, marquee.y),
            width: Math.abs(marquee.x - marquee.startX),
            height: Math.abs(marquee.y - marquee.startY),
          }}
        />
      )}
      {canvasMenu && (
        <div
          className="graph-canvas-menu"
          role="menu"
          aria-label="Graph view options"
          style={{
            top: Math.min(canvasMenu.y + 4, Math.max(8, window.innerHeight - 120)),
            left: Math.min(canvasMenu.x, Math.max(8, window.innerWidth - 180)),
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              transform.current = { panX: 0, panY: 0, scale: 1 };
              redraw.current();
              setCanvasMenu(null);
            }}
          >
            Reset view
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setReloadToken((value) => value + 1);
              setCanvasMenu(null);
            }}
          >
            Refresh graph
          </button>
        </div>
      )}
      <div className="graph-legend" aria-hidden="true">
        <span><i className="legend-line is-contains" />Folder</span>
        <span><i className="legend-line is-sibling" />Sibling</span>
        <span><i className="legend-line is-link" />Link</span>
        <span><i className="legend-square" />Folder node</span>
      </div>
      {visibleNodes.length === 0 && !loading && (
        <div className="graph-empty">
          <strong>Nothing to show</strong>
          <span>Add notes, folders, or wikilinks to grow the graph.</span>
        </div>
      )}
    </div>
  );
}
