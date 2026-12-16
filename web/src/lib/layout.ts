import dagre from "@dagrejs/dagre";
import type { PrGraph } from "@shared/types";

export const NODE_W = 260;
export const NODE_H = 108;

export type Direction = "LR" | "TB";

/** Posições dos nós (canto superior esquerdo) calculadas com dagre. */
export function layoutGraph(graph: PrGraph, dir: Direction): Map<string, { x: number; y: number }> {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: dir, nodesep: dir === "LR" ? 36 : 48, ranksep: dir === "LR" ? 84 : 64, marginx: 24, marginy: 24 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const n of graph.nodes) g.setNode(n.id, { width: NODE_W, height: NODE_H });
  for (const e of graph.edges) g.setEdge(e.source, e.target, { minlen: 1 });
  dagre.layout(g);
  const out = new Map<string, { x: number; y: number }>();
  for (const n of graph.nodes) {
    const p = g.node(n.id);
    out.set(n.id, { x: p.x - NODE_W / 2, y: p.y - NODE_H / 2 });
  }
  return out;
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
