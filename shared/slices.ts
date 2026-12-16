import type { GraphSlice, PrGraph } from "./types.js";

/** Fatias do grafo. Sem fatias, o grafo inteiro vira uma fatia só. */
export function sliceList(graph: PrGraph): GraphSlice[] {
  return graph.slices?.length ? graph.slices : [{ id: "all", title: graph.title, summary: graph.overview, nodes: graph.nodes, edges: graph.edges }];
}

export const isSliced = (graph: PrGraph): boolean => !!graph.slices?.length;

/** O grafo de uma fatia, no formato que o canvas espera. Id desconhecido cai na primeira fatia. */
export function sliceView(graph: PrGraph, sliceId: string | null): PrGraph {
  if (!isSliced(graph)) return graph;
  const list = sliceList(graph);
  const s = list.find((x) => x.id === sliceId) ?? list[0];
  return { title: s.title, overview: s.summary, nodes: s.nodes, edges: s.edges };
}

export interface Coverage {
  /** Arquivos distintos que aparecem em algum nó. */
  files: number;
  /** Arquivos que aparecem em mais de uma fatia. */
  shared: number;
}

/** Só conta arquivos do diff quando `diff` é dado (nós de contexto podem citar arquivos sem mudança). */
export function sliceCoverage(graph: PrGraph, diff?: Set<string>): Coverage {
  const count = new Map<string, number>();
  for (const s of sliceList(graph)) {
    const inSlice = new Set(s.nodes.flatMap((n) => n.files.map((f) => f.path)).filter((p) => !diff || diff.has(p)));
    for (const p of inSlice) count.set(p, (count.get(p) ?? 0) + 1);
  }
  return { files: count.size, shared: [...count.values()].filter((c) => c > 1).length };
}
