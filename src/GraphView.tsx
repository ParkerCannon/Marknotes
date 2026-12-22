import { useEffect, useRef, useState, type PointerEvent, type WheelEvent } from 'react';
import { api } from './api';
import type { Theme } from './theme';
import type { GraphData, GraphNode } from './types';

interface GraphViewProps {
  root: string;
  focus: string | null;
  theme: Theme;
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
  node: string;
  nodeStrong: string;
  nodeHover: string;
  nodeRing: string;
  label: string;
}

const FALLBACK_PALETTE: GraphPalette = {
  background: '#f7f6f3',
  edge: 'rgba(79, 111, 82, 0.25)',
  node: '#879a87',
  nodeStrong: '#4f6f52',
  nodeHover: '#9c4a42',
  nodeRing: '#ffffff',
  label: '#262822',
};

function readPalette(canvas: HTMLCanvasElement | null): GraphPalette {
  if (!canvas) return FALLBACK_PALETTE;
  const styles = getComputedStyle(canvas);
  const token = (name: string, fallback: string) => styles.getPropertyValue(name).trim() || fallback;
  return {
    background: token('--graph-bg', FALLBACK_PALETTE.background),
    edge: token('--graph-edge', FALLBACK_PALETTE.edge),
    node: token('--graph-node', FALLBACK_PALETTE.node),
    nodeStrong: token('--graph-node-strong', FALLBACK_PALETTE.nodeStrong),
    nodeHover: token('--graph-node-hover', FALLBACK_PALETTE.nodeHover),
    nodeRing: token('--graph-node-ring', FALLBACK_PALETTE.nodeRing),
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

export default function GraphView({ root, focus, theme, onOpenNote, onStatus }: GraphViewProps) {
  const [graph, setGraph] = useState<GraphData>(EMPTY_GRAPH);
  const [scope, setScope] = useState<'local' | 'all'>(focus ? 'local' : 'all');
  const [depth, setDepth] = useState(1);
  const [loading, setLoading] = useState(true);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const positions = useRef(new Map<string, Point>());
  const transform = useRef({ panX: 0, panY: 0, scale: 1 });
  const hovered = useRef<string | null>(null);
  const dragging = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const palette = useRef<GraphPalette>(FALLBACK_PALETTE);
  const redraw = useRef<() => void>(() => {});

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .graphData(root, scope === 'local' ? focus : null, depth, scope === 'all' ? 600 : 1200)
      .then((data) => {
        if (!cancelled) {
          setGraph(data);
          setLoading(false);
          onStatus(
            data.truncated
              ? `Graph truncated to ${data.nodes.length} of ${data.totalNotes} notes`
              : `${data.nodes.length} notes · ${data.edges.length} links`,
          );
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
  }, [root, focus, scope, depth, onStatus]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;

    let frame = 0;
    let iteration = 0;
    let width = 0;
    let height = 0;
    const nodes = graph.nodes;
    const edges = graph.edges;
    const points = positions.current;
    palette.current = readPalette(canvas);

    points.clear();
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
      context.clearRect(0, 0, width, height);
      context.fillStyle = colors.background;
      context.fillRect(0, 0, width, height);

      const edgeByNode = new Map<string, number>();
      for (const node of nodes) edgeByNode.set(node.id, node.degree);

      context.lineWidth = 1;
      context.strokeStyle = colors.edge;
      for (const edge of edges) {
        const from = points.get(edge.source);
        const to = points.get(edge.target);
        if (!from || !to) continue;
        const a = toScreen(from);
        const b = toScreen(to);
        context.beginPath();
        context.moveTo(a.x, a.y);
        context.lineTo(b.x, b.y);
        context.stroke();
      }

      for (const node of nodes) {
        const point = points.get(node.id);
        if (!point) continue;
        const screen = toScreen(point);
        const radius = Math.max(4, Math.min(14, 4 + Math.sqrt(node.degree) * 2)) * transform.current.scale;
        const isHover = hovered.current === node.id;
        context.beginPath();
        context.arc(screen.x, screen.y, radius, 0, Math.PI * 2);
        context.fillStyle = isHover ? colors.nodeHover : node.degree > 4 ? colors.nodeStrong : colors.node;
        context.fill();
        context.strokeStyle = colors.nodeRing;
        context.lineWidth = 2;
        context.stroke();

        if (isHover || transform.current.scale > 0.85) {
          context.fillStyle = colors.label;
          context.font = `${Math.max(10, 11 * transform.current.scale)}px Inter, system-ui, sans-serif`;
          context.textAlign = 'center';
          context.fillText(node.title, screen.x, screen.y + radius + 14);
        }
      }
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
        const force = (distance - 130) * 0.006;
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
      if (iteration < 180) simulate();
      draw();
      if (iteration < 180) frame = requestAnimationFrame(tick);
    };

    redraw.current = draw;
    frame = requestAnimationFrame(tick);
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      redraw.current = () => {};
    };
  }, [graph]);

  useEffect(() => {
    palette.current = readPalette(canvasRef.current);
    redraw.current();
  }, [theme]);

  const findNode = (event: PointerEvent<HTMLCanvasElement> | WheelEvent<HTMLCanvasElement>): GraphNode | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const screenX = event.clientX - rect.left;
    const screenY = event.clientY - rect.top;
    const { panX, panY, scale } = transform.current;
    for (const node of graph.nodes) {
      const point = positions.current.get(node.id);
      if (!point) continue;
      const x = rect.width / 2 + (point.x + panX) * scale;
      const y = rect.height / 2 + (point.y + panY) * scale;
      const radius = Math.max(10, (4 + Math.sqrt(node.degree) * 2) * scale);
      if (Math.hypot(screenX - x, screenY - y) <= radius) return node;
    }
    return null;
  };

  return (
    <div className="graph-view">
      <div className="view-toolbar">
        <div className="segmented">
          <button className={scope === 'local' ? 'is-active' : ''} onClick={() => setScope('local')} disabled={!focus}>
            Local
          </button>
          <button className={scope === 'all' ? 'is-active' : ''} onClick={() => setScope('all')}>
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
        <span className="toolbar-note">{loading ? 'Building graph…' : `${graph.nodes.length} notes`}</span>
      </div>
      <canvas
        ref={canvasRef}
        className="graph-canvas"
        onPointerDown={(event) => {
          const node = findNode(event);
          if (node) {
            onOpenNote(node.path);
            return;
          }
          dragging.current = {
            x: event.clientX,
            y: event.clientY,
            panX: transform.current.panX,
            panY: transform.current.panY,
          };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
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
          dragging.current = null;
        }}
        onWheel={(event) => {
          event.preventDefault();
          const factor = event.deltaY > 0 ? 0.9 : 1.1;
          transform.current.scale = Math.min(2.5, Math.max(0.35, transform.current.scale * factor));
          redraw.current();
        }}
      />
      {graph.nodes.length === 0 && !loading && (
        <div className="graph-empty">
          <strong>No links yet</strong>
          <span>Add a wikilink like [[Another note]] to grow the graph.</span>
        </div>
      )}
    </div>
  );
}
