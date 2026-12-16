import dagre from "@dagrejs/dagre";
import type { PrGraph } from "@shared/types";

export const NODE_W = 260;
export const NODE_H = 108;

export type Direction = "LR" | "TB";

export interface Pt {
  x: number;
  y: number;
}

export interface Route {
  /** Pontos de passagem calculados pelo dagre. Contornam os nós. */
  points: Pt[];
  /** Centro reservado para o rótulo da aresta, sem sobrepor nós. */
  label?: Pt;
}

export interface Layout {
  positions: Map<string, Pt>; // canto superior esquerdo de cada nó
  routes: Map<string, Route>; // por id de aresta
}

const labelSize = (text: string) => ({ width: Math.min(220, text.length * 6.6 + 16), height: 20 });

/** Posições dos nós e rotas das arestas, calculadas com dagre. */
export function layoutGraph(graph: PrGraph, dir: Direction): Layout {
  const g = new dagre.graphlib.Graph({ multigraph: true });
  g.setGraph({
    rankdir: dir,
    nodesep: dir === "LR" ? 48 : 64,
    ranksep: dir === "LR" ? 96 : 72,
    edgesep: 28,
    marginx: 32,
    marginy: 32,
  });
  g.setDefaultEdgeLabel(() => ({}));
  for (const n of graph.nodes) g.setNode(n.id, { width: NODE_W, height: NODE_H });
  for (const e of graph.edges) {
    g.setEdge(e.source, e.target, { minlen: 1, labelpos: "c", ...(e.label ? labelSize(e.label) : {}) }, e.id);
  }
  dagre.layout(g);

  const positions = new Map<string, Pt>();
  for (const n of graph.nodes) {
    const p = g.node(n.id);
    positions.set(n.id, { x: p.x - NODE_W / 2, y: p.y - NODE_H / 2 });
  }
  const routes = new Map<string, Route>();
  for (const e of graph.edges) {
    const d = g.edge(e.source, e.target, e.id);
    if (!d?.points) continue;
    routes.set(e.id, { points: d.points.map((p: Pt) => ({ x: p.x, y: p.y })), label: e.label && d.x !== undefined ? { x: d.x, y: d.y } : undefined });
  }
  return { positions, routes };
}

/**
 * Caminho SVG suave que passa pelos pontos do dagre.
 * O primeiro e o último ponto vão para as alças reais dos nós, com uma saída reta antes e depois.
 */
export function routedPath(points: Pt[], start: Pt, end: Pt, dir: Direction): string {
  const lead = 22;
  const out = dir === "LR" ? { x: start.x + lead, y: start.y } : { x: start.x, y: start.y + lead };
  const inn = dir === "LR" ? { x: end.x - lead, y: end.y } : { x: end.x, y: end.y - lead };
  const mid = points.slice(1, -1);
  const pts = [start, out, ...mid, inn, end];
  let d = `M${start.x},${start.y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
    const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
    d += `C${c1.x},${c1.y} ${c2.x},${c2.y} ${p2.x},${p2.y}`;
  }
  return d;
}

/** Viewport inicial: mostra o grafo todo se ficar legível. Senão, ancora no início do fluxo. */
export function initialViewport(
  positions: Map<string, { x: number; y: number }>,
  dir: Direction,
  W: number,
  H: number,
): { x: number; y: number; zoom: number } {
  const pts = [...positions.values()];
  if (pts.length === 0) return { x: 0, y: 0, zoom: 1 };
  const minX = Math.min(...pts.map((p) => p.x));
  const maxX = Math.max(...pts.map((p) => p.x)) + NODE_W;
  const minY = Math.min(...pts.map((p) => p.y));
  const maxY = Math.max(...pts.map((p) => p.y)) + NODE_H;
  const pad = 48;
  const fit = Math.min((W - pad * 2) / (maxX - minX), (H - pad * 2) / (maxY - minY), 1);
  const MIN_READABLE = 0.62;
  if (fit >= MIN_READABLE) {
    const zoom = fit;
    return { zoom, x: (W - (maxX - minX) * zoom) / 2 - minX * zoom, y: (H - (maxY - minY) * zoom) / 2 - minY * zoom };
  }
  const zoom = MIN_READABLE;
  // Primeiro nó do fluxo: o mais à esquerda (LR) ou mais alto (TB), perto do centro do eixo cruzado.
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;
  const first = pts
    .filter((p) => (dir === "LR" ? p.x - minX < 1 : p.y - minY < 1))
    .sort((a, b) => (dir === "LR" ? Math.abs(a.y - midY) - Math.abs(b.y - midY) : Math.abs(a.x - midX) - Math.abs(b.x - midX)))[0];
  if (dir === "LR") return { zoom, x: pad - first.x * zoom, y: H / 2 - (first.y + NODE_H / 2) * zoom };
  return { zoom, x: W / 2 - (first.x + NODE_W / 2) * zoom, y: pad - first.y * zoom };
}
