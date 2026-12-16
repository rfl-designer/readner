import { z } from "zod";
import { NODE_KINDS, type PrGraph, type PullFile, type GraphNode, type GraphEdge } from "../shared/types.js";

const RiskSchema = z.enum(["low", "medium", "high"]);
const EdgeKindSchema = z.enum(["calls", "dispatches", "reads", "writes", "renders", "depends", "injects"]);

const NodeSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(NODE_KINDS as [string, ...string[]]).catch("other"),
  label: z.string().min(1),
  symbol: z.string().optional(),
  summary: z.string().default(""),
  changed: z.boolean().default(true),
  files: z
    .array(
      z.object({
        path: z.string().min(1),
        focus: z.array(z.object({ start: z.number(), end: z.number() })).optional(),
      }),
    )
    .default([]),
  notes: z
    .array(
      z.object({
        severity: RiskSchema.catch("low"),
        text: z.string(),
        path: z.string().optional(),
        line: z.number().optional(),
      }),
    )
    .default([]),
});

const EdgeSchema = z.object({
  source: z.string(),
  target: z.string(),
  label: z.string().optional(),
  kind: EdgeKindSchema.catch("calls"),
});

export const RawGraphSchema = z.object({
  title: z.string().default(""),
  overview: z.string().default(""),
  nodes: z.array(NodeSchema).min(1),
  edges: z.array(EdgeSchema).default([]),
});

/** JSON Schema da ferramenta `submit_graph`, enviado ao modelo. */
export const SUBMIT_GRAPH_INPUT_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string", description: "Título curto do que a PR faz (PT-BR)." },
    overview: {
      type: "string",
      description: "Resumo em 2 a 5 frases: o que muda, por que, e por onde o fluxo passa (PT-BR).",
    },
    nodes: {
      type: "array",
      description: "Unidades lógicas do fluxo, em ordem aproximada de execução (entrada primeiro).",
      items: {
        type: "object",
        properties: {
          id: { type: "string", description: "Identificador único e curto, por exemplo n1, n2." },
          kind: { type: "string", enum: NODE_KINDS },
          label: { type: "string", description: "Nome curto (até 40 caracteres). Ex.: POST /orders/{id}/cancel." },
          symbol: { type: "string", description: "Classe, função ou componente principal. Opcional." },
          summary: { type: "string", description: "O que mudou neste nó e por quê (PT-BR, 1 a 3 frases)." },
          changed: {
            type: "boolean",
            description: "true se algum arquivo do diff pertence ao nó. false para nós de contexto sem mudança.",
          },
          files: {
            type: "array",
            description: "Arquivos do nó. Use caminhos exatos. Nó com changed=true deve listar arquivos do diff.",
            items: {
              type: "object",
              properties: {
                path: { type: "string" },
                focus: {
                  type: "array",
                  description: "Intervalos de linhas (arquivo novo) mais relevantes. Opcional.",
                  items: {
                    type: "object",
                    properties: { start: { type: "number" }, end: { type: "number" } },
                    required: ["start", "end"],
                  },
                },
              },
              required: ["path"],
            },
          },
          notes: {
            type: "array",
            description: "Pontos de atenção para quem revisa: bugs, riscos, falta de teste, segurança.",
            items: {
              type: "object",
              properties: {
                severity: { type: "string", enum: ["low", "medium", "high"] },
                text: { type: "string" },
                path: { type: "string" },
                line: { type: "number" },
              },
              required: ["severity", "text"],
            },
          },
        },
        required: ["id", "kind", "label", "summary", "changed", "files"],
      },
    },
    edges: {
      type: "array",
      items: {
        type: "object",
        properties: {
          source: { type: "string", description: "id do nó de origem" },
          target: { type: "string", description: "id do nó de destino" },
          label: { type: "string", description: "Texto curto, por exemplo 'chama', 'dispara OrderCancelled' ou 'injeta no construtor'." },
          kind: { type: "string", enum: ["calls", "dispatches", "reads", "writes", "renders", "depends", "injects"] },
        },
        required: ["source", "target"],
      },
    },
  },
  required: ["title", "overview", "nodes", "edges"],
} as const;

/**
 * Limpa o grafo que veio do modelo:
 * - ids únicos; arestas só entre nós existentes; sem laços nem duplicatas
 * - caminhos de nós alterados precisam existir no diff (senão viram nó de contexto)
 * - todo arquivo do diff aparece em algum nó (senão entra em "Outros arquivos")
 */
export function normalizeGraph(raw: z.infer<typeof RawGraphSchema>, files: PullFile[]): PrGraph {
  const diffPaths = new Set(files.map((f) => f.path));
  const seen = new Set<string>();
  const nodes: GraphNode[] = [];

  for (const n of raw.nodes) {
    let id = n.id.trim();
    if (seen.has(id)) {
      let i = 2;
      while (seen.has(`${id}_${i}`)) i++;
      id = `${id}_${i}`;
    }
    seen.add(id);
    const filesSeen = new Set<string>();
    const nodeFiles = n.files.filter((f) => (filesSeen.has(f.path) ? false : (filesSeen.add(f.path), true)));
    const inDiff = nodeFiles.some((f) => diffPaths.has(f.path));
    nodes.push({
      id,
      kind: n.kind as GraphNode["kind"],
      label: n.label,
      symbol: n.symbol,
      summary: n.summary,
      changed: n.changed && inDiff,
      files: nodeFiles,
      notes: n.notes,
    });
  }

  // Remapeia ids duplicados nas arestas: mantém o primeiro com o id original.
  const ids = new Set(nodes.map((n) => n.id));
  const edgeSeen = new Set<string>();
  const edges: GraphEdge[] = [];
  for (const e of raw.edges) {
    if (!ids.has(e.source) || !ids.has(e.target) || e.source === e.target) continue;
    const key = `${e.source}->${e.target}:${e.label ?? ""}`;
    if (edgeSeen.has(key)) continue;
    edgeSeen.add(key);
    edges.push({ id: `e${edges.length + 1}`, source: e.source, target: e.target, label: e.label, kind: e.kind });
  }

  // Arquivos do diff que nenhum nó cobre.
  const covered = new Set(nodes.flatMap((n) => n.files.map((f) => f.path)));
  const orphans = files.filter((f) => !covered.has(f.path));
  if (orphans.length) {
    let id = "outros";
    while (ids.has(id)) id += "_";
    nodes.push({
      id,
      kind: "other",
      label: "Outros arquivos",
      summary: "Arquivos alterados que o agente não ligou a nenhum ponto do fluxo.",
      changed: true,
      files: orphans.map((f) => ({ path: f.path })),
      notes: [],
    });
  }

  return { title: raw.title, overview: raw.overview, nodes, edges };
}
