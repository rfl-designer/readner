import { z } from "zod";
import type { GraphSlice, PrGraph, PullFile } from "../shared/types.js";

export const MIN_SLICES = 2;
export const MAX_SLICES = 8;

/** Quando o modo é "auto", a PR é dividida a partir destes limites. */
export const DEFAULT_SLICE_THRESHOLD = { files: 40, lines: 3000 };

export interface SliceThreshold {
  files: number;
  lines: number;
}

export function shouldSlice(files: PullFile[], t: SliceThreshold = DEFAULT_SLICE_THRESHOLD): boolean {
  const lines = files.reduce((s, f) => s + f.additions + f.deletions, 0);
  return files.length >= t.files || lines >= t.lines;
}

export const RawSlicesSchema = z.object({
  title: z.string().default(""),
  overview: z.string().default(""),
  slices: z
    .array(
      z.object({
        id: z.string().min(1),
        title: z.string().min(1),
        summary: z.string().default(""),
        files: z.array(z.string()).min(1),
      }),
    )
    .min(MIN_SLICES)
    .max(MAX_SLICES),
});

/** JSON Schema da ferramenta `submit_slices`, enviado ao modelo. */
export const SUBMIT_SLICES_INPUT_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string", description: "Título curto do que a PR inteira faz (PT-BR)." },
    overview: { type: "string", description: "Resumo da PR em 2 a 5 frases e de como ela foi dividida (PT-BR)." },
    slices: {
      type: "array",
      description: `Fatias verticais, de ${MIN_SLICES} a ${MAX_SLICES}. Cada fatia é um fluxo de ponta a ponta.`,
      items: {
        type: "object",
        properties: {
          id: { type: "string", description: "Identificador curto, por exemplo s1, s2." },
          title: { type: "string", description: "Nome do fluxo ou da capacidade (até 50 caracteres, PT-BR)." },
          summary: { type: "string", description: "O que esta fatia entrega e por onde ela passa (1 a 3 frases, PT-BR)." },
          files: {
            type: "array",
            items: { type: "string" },
            description: "Caminhos exatos dos arquivos do diff que pertencem a este fluxo. Um arquivo pode estar em várias fatias.",
          },
        },
        required: ["id", "title", "summary", "files"],
      },
    },
  },
  required: ["title", "overview", "slices"],
} as const;

export interface PlannedSlice {
  id: string;
  title: string;
  summary: string;
  files: string[];
}

export interface SlicePlan {
  title: string;
  overview: string;
  slices: PlannedSlice[];
}

/**
 * Limpa o plano do modelo:
 * - ids únicos; só caminhos que existem no diff; sem repetição dentro da fatia; sem fatia vazia
 * - arquivo que nenhuma fatia cobre vai para a fatia "Outros arquivos"
 */
export function normalizeSlicePlan(raw: z.infer<typeof RawSlicesSchema>, files: PullFile[]): SlicePlan {
  const diffPaths = new Set(files.map((f) => f.path));
  const ids = new Set<string>();
  const slices: PlannedSlice[] = [];

  for (const s of raw.slices) {
    const seen = new Set<string>();
    const paths = s.files.map((p) => p.trim()).filter((p) => diffPaths.has(p) && !seen.has(p) && (seen.add(p), true));
    if (paths.length === 0) continue;
    let id = s.id.trim() || `s${slices.length + 1}`;
    while (ids.has(id)) id += "_";
    ids.add(id);
    slices.push({ id, title: s.title.trim(), summary: s.summary, files: paths });
  }

  const covered = new Set(slices.flatMap((s) => s.files));
  const orphans = files.filter((f) => !covered.has(f.path)).map((f) => f.path);
  if (orphans.length) {
    let id = "outros";
    while (ids.has(id)) id += "_";
    slices.push({
      id,
      title: "Outros arquivos",
      summary: "Arquivos alterados que o agente não ligou a nenhum fluxo.",
      files: orphans,
    });
  }
  return { title: raw.title, overview: raw.overview, slices };
}

/** Grafo mínimo de uma fatia que o agente não conseguiu analisar. */
export function fallbackSliceGraph(slice: PlannedSlice, reason: string): Pick<GraphSlice, "nodes" | "edges"> {
  return {
    nodes: [
      {
        id: "arquivos",
        kind: "other",
        label: "Arquivos da fatia",
        summary: `O agente não montou o grafo desta fatia (${reason}). Os arquivos estão aqui para você revisar. Use “Regenerar grafo” para tentar de novo.`,
        changed: true,
        files: slice.files.map((path) => ({ path })),
        notes: [],
      },
    ],
    edges: [],
  };
}

export interface SliceResult {
  graph: Pick<PrGraph, "nodes" | "edges">;
  failed?: boolean;
}

export function assembleSlicedGraph(plan: SlicePlan, results: SliceResult[]): PrGraph {
  return {
    title: plan.title,
    overview: plan.overview,
    nodes: [],
    edges: [],
    slices: plan.slices.map((s, i) => ({
      id: s.id,
      title: s.title,
      summary: s.summary,
      nodes: results[i].graph.nodes,
      edges: results[i].graph.edges,
      ...(results[i].failed ? { failed: true } : {}),
    })),
  };
}
