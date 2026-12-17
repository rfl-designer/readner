import Anthropic from "@anthropic-ai/sdk";
import type { AnalyzeMode, PrGraph, PullDetail, StoredGraph } from "../../shared/types.js";
import { RawGraphSchema, SUBMIT_GRAPH_INPUT_SCHEMA, normalizeGraph } from "../graph.js";
import type { PullProvider } from "../provider.js";
import {
  DEFAULT_SLICE_THRESHOLD, MIN_SLICES, RawSlicesSchema, SUBMIT_SLICES_INPUT_SCHEMA, assembleSlicedGraph, fallbackSliceGraph,
  normalizeSlicePlan, shouldSlice, type PlannedSlice, type SlicePlan, type SliceResult, type SliceThreshold,
} from "../slices.js";
import { SLICE_SYSTEM_PROMPT, SYSTEM_PROMPT, buildPlanMessage, buildUserMessage } from "./prompt.js";

export type Emit = (type: "info" | "tool" | "error", text: string) => void;

export interface AnalyzeOptions {
  provider: PullProvider;
  pr: PullDetail;
  apiKey: string;
  /** Só para testes: aponta o SDK para um servidor falso. */
  baseURL?: string;
  model: string;
  effort: "low" | "medium" | "high" | "xhigh" | "max";
  emit: Emit;
  /** "auto" divide só PRs grandes. Padrão: "auto". */
  mode?: AnalyzeMode;
  sliceThreshold?: SliceThreshold;
  /** Quantas fatias o agente analisa ao mesmo tempo. Padrão: 3. */
  concurrency?: number;
}

const MAX_TURNS = 24;
const PLAN_MAX_TURNS = 12;
const MAX_OUTPUT_TOKENS = 32_000;
const MAX_TOOL_RESULT_CHARS = 40_000;

const READ_TOOLS: Anthropic.Tool[] = [
  {
    name: "read_file",
    description:
      "Lê um arquivo do repositório na versão da PR (head). Retorna linhas numeradas. Use start_line e end_line para trechos grandes.",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Caminho relativo à raiz do repositório." },
        start_line: { type: "number" },
        end_line: { type: "number" },
      },
      required: ["path"],
    },
  },
  {
    name: "list_directory",
    description: "Lista arquivos e pastas de um diretório do repositório (versão da PR). Use '' para a raiz.",
    input_schema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
  },
  {
    name: "search_code",
    description:
      "Busca texto no código do repositório (branch padrão, índice do GitHub, pode estar atrasado). Útil para achar quem chama uma função ou onde uma rota é registrada.",
    input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  },
  {
    name: "read_diff",
    description: "Retorna o patch completo de um arquivo alterado na PR. Use quando o patch veio omitido ou truncado.",
    input_schema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
  },
];

const SUBMIT_GRAPH_TOOL: Anthropic.Tool = {
  name: "submit_graph",
  description: "Entrega o grafo final da PR (ou da fatia). Chame uma vez, quando terminar a análise.",
  input_schema: SUBMIT_GRAPH_INPUT_SCHEMA as unknown as Anthropic.Tool["input_schema"],
};

const SUBMIT_SLICES_TOOL: Anthropic.Tool = {
  name: "submit_slices",
  description: "Entrega a divisão da PR em fatias verticais. Chame uma vez, quando terminar a análise.",
  input_schema: SUBMIT_SLICES_INPUT_SCHEMA as unknown as Anthropic.Tool["input_schema"],
};

function cleanPath(p: unknown): string | null {
  if (typeof p !== "string") return null;
  const s = p.replace(/^\.?\/+/, "").replace(/\/+$/, "");
  if (s.split("/").some((seg) => seg === ".." )) return null;
  return s;
}

function numbered(text: string, start = 1, end?: number): string {
  const all = text.split("\n");
  const from = Math.max(1, Math.floor(start));
  const to = Math.min(all.length, end ? Math.floor(end) : from + 599);
  const body = all
    .slice(from - 1, to)
    .map((l, i) => `${from + i}\t${l}`)
    .join("\n");
  const more = to < all.length ? `\n… (${all.length - to} linhas a mais; peça start_line=${to + 1})` : "";
  return body + more;
}

function clip(s: string): string {
  return s.length > MAX_TOOL_RESULT_CHARS ? s.slice(0, MAX_TOOL_RESULT_CHARS) + "\n… (resultado cortado)" : s;
}

export interface ToolCtx {
  provider: PullProvider;
  pr: PullDetail;
  emit: Emit;
}

export async function runTool(name: string, input: Record<string, unknown>, o: ToolCtx): Promise<string> {
  const { provider, pr } = o;
  switch (name) {
    case "read_file": {
      const p = cleanPath(input.path);
      if (!p) return "Erro: caminho inválido.";
      o.emit("tool", `Lendo ${p}`);
      const text = (await provider.getFile(pr.repo, p, pr.headSha)) ?? (await provider.getFile(pr.repo, p, pr.baseSha));
      if (text === null) return `Arquivo não encontrado: ${p}`;
      return clip(numbered(text, Number(input.start_line) || 1, Number(input.end_line) || undefined));
    }
    case "list_directory": {
      const p = cleanPath(input.path ?? "");
      if (p === null) return "Erro: caminho inválido.";
      o.emit("tool", `Listando ${p || "/"}`);
      const entries = await provider.listDir(pr.repo, p, pr.headSha);
      if (!entries) return `Diretório não encontrado: ${p || "/"}`;
      return entries.map((e) => (e.type === "dir" ? `${e.path}/` : e.path)).join("\n") || "(vazio)";
    }
    case "search_code": {
      const q = String(input.query ?? "").trim();
      if (!q) return "Erro: consulta vazia.";
      o.emit("tool", `Buscando “${q}”`);
      try {
        const hits = await provider.searchCode(pr.repo, q);
        if (!hits.length) return "Nenhum resultado.";
        return clip(hits.map((h) => `${h.path}\n${h.fragment}`).join("\n\n"));
      } catch (e) {
        return `Busca indisponível: ${(e as Error).message}`;
      }
    }
    case "read_diff": {
      const p = cleanPath(input.path);
      const f = pr.files.find((x) => x.path === p);
      if (!f) return "Esse arquivo não está no diff da PR.";
      o.emit("tool", `Lendo patch de ${f.path}`);
      return clip(f.patch ?? "(sem patch: arquivo binário ou grande demais)");
    }
    default:
      return `Ferramenta desconhecida: ${name}`;
  }
}

type Usage = { inputTokens: number; outputTokens: number; turns: number };

type Verdict<T> = { ok: true; value: T; info: string } | { ok: false; error: string };

interface LoopSpec<T> {
  system: string;
  user: string;
  tools: Anthropic.Tool[];
  /** Nome da ferramenta que entrega o resultado. */
  finalTool: string;
  maxTurns: number;
  /** Confere a entrega. Se falhar, o texto do erro volta ao modelo. */
  accept: (input: Record<string, unknown>) => Verdict<T>;
}

/** Laço do agente: roda ferramentas de leitura até o modelo chamar a ferramenta final. */
async function runLoop<T>(o: AnalyzeOptions, ctx: ToolCtx, spec: LoopSpec<T>, usage: Usage): Promise<T> {
  const client = new Anthropic({ apiKey: o.apiKey, baseURL: o.baseURL });
  const { emit } = ctx;
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: spec.user }];
  let result: { value: T } | null = null;
  let nudges = 0;

  for (let turn = 1; turn <= spec.maxTurns && !result; turn++) {
    const stream = client.messages.stream({
      model: o.model,
      max_tokens: MAX_OUTPUT_TOKENS,
      system: spec.system,
      tools: spec.tools,
      messages,
      thinking: { type: "adaptive" },
      output_config: { effort: o.effort },
      cache_control: { type: "ephemeral" },
    });
    const message = await stream.finalMessage();
    usage.turns++;
    usage.inputTokens += message.usage.input_tokens + (message.usage.cache_read_input_tokens ?? 0) + (message.usage.cache_creation_input_tokens ?? 0);
    usage.outputTokens += message.usage.output_tokens;

    if (message.stop_reason === "refusal") {
      throw new Error("O modelo recusou a análise desta PR (filtro de segurança da Anthropic).");
    }
    if (message.stop_reason === "max_tokens") {
      throw new Error("A resposta do agente passou do limite de tokens. Tente de novo ou use uma PR menor.");
    }

    for (const block of message.content) {
      if (block.type === "text" && block.text.trim()) emit("info", block.text.trim().slice(0, 300));
    }

    // Devolve o turno do assistente sem alterações (preserva blocos de raciocínio).
    messages.push({ role: "assistant", content: message.content });

    const calls = message.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    if (calls.length === 0) {
      if (++nudges > 2) throw new Error(`O agente terminou sem chamar ${spec.finalTool}.`);
      messages.push({ role: "user", content: `Você ainda não chamou ${spec.finalTool}. Chame agora com o resultado final.` });
      continue;
    }

    const results: Anthropic.ToolResultBlockParam[] = await Promise.all(
      calls.map(async (call): Promise<Anthropic.ToolResultBlockParam> => {
        const input = (call.input ?? {}) as Record<string, unknown>;
        if (call.name === spec.finalTool) {
          const verdict = spec.accept(input);
          if (!verdict.ok) {
            emit("error", "Entrega inválida; pedindo correção ao agente");
            return { type: "tool_result", tool_use_id: call.id, is_error: true, content: `${verdict.error}\nCorrija e chame ${spec.finalTool} de novo.` };
          }
          result = { value: verdict.value };
          emit("info", verdict.info);
          return { type: "tool_result", tool_use_id: call.id, content: "Recebido. Pode encerrar." };
        }
        try {
          return { type: "tool_result", tool_use_id: call.id, content: await runTool(call.name, input, ctx) };
        } catch (e) {
          return { type: "tool_result", tool_use_id: call.id, is_error: true, content: `Erro: ${(e as Error).message}` };
        }
      }),
    );

    if (result) break;

    const content: Anthropic.ContentBlockParam[] = [...results];
    if (turn === spec.maxTurns - 1) {
      content.push({ type: "text", text: `Este é o penúltimo turno. Chame ${spec.finalTool} agora com o que você já sabe.` });
    }
    messages.push({ role: "user", content });
  }

  if (!result) throw new Error("O agente não entregou o resultado dentro do limite de turnos.");
  return (result as { value: T }).value;
}

/** Grafo de um conjunto de arquivos: a PR inteira ou uma fatia. */
function graphSpec(pr: PullDetail, files: PullDetail["files"], slice?: { index: number; total: number; planned: PlannedSlice }): LoopSpec<PrGraph> {
  return {
    system: SYSTEM_PROMPT,
    user: buildUserMessage(
      pr,
      slice ? { index: slice.index, total: slice.total, title: slice.planned.title, summary: slice.planned.summary, files } : undefined,
    ),
    tools: [...READ_TOOLS, SUBMIT_GRAPH_TOOL],
    finalTool: "submit_graph",
    maxTurns: MAX_TURNS,
    accept: (input) => {
      const parsed = RawGraphSchema.safeParse(input);
      if (!parsed.success) {
        const issues = parsed.error.issues.slice(0, 8).map((i) => `${i.path.join(".")}: ${i.message}`).join("\n");
        return { ok: false, error: `Grafo inválido:\n${issues}` };
      }
      const graph = normalizeGraph(parsed.data, files);
      return { ok: true, value: graph, info: `Grafo recebido: ${graph.nodes.length} nós, ${graph.edges.length} arestas` };
    },
  };
}

async function planSlices(o: AnalyzeOptions, usage: Usage): Promise<SlicePlan> {
  const { pr } = o;
  const ctx: ToolCtx = { provider: o.provider, pr, emit: o.emit };
  return runLoop<SlicePlan>(o, ctx, {
    system: SLICE_SYSTEM_PROMPT,
    user: buildPlanMessage(pr),
    tools: [...READ_TOOLS, SUBMIT_SLICES_TOOL],
    finalTool: "submit_slices",
    maxTurns: PLAN_MAX_TURNS,
    accept: (input) => {
      const parsed = RawSlicesSchema.safeParse(input);
      if (!parsed.success) {
        const issues = parsed.error.issues.slice(0, 8).map((i) => `${i.path.join(".")}: ${i.message}`).join("\n");
        return { ok: false, error: `Divisão inválida:\n${issues}` };
      }
      const plan = normalizeSlicePlan(parsed.data, pr.files);
      return { ok: true, value: plan, info: `Divisão recebida: ${plan.slices.length} fatias` };
    },
  }, usage);
}

/** Roda `fn` sobre os itens, com no máximo `limit` ao mesmo tempo. A ordem do resultado é a da entrada. */
export async function mapLimit<A, B>(items: A[], limit: number, fn: (item: A, index: number) => Promise<B>): Promise<B[]> {
  const out = new Array<B>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker));
  return out;
}

async function analyzeSliced(o: AnalyzeOptions, plan: SlicePlan, usage: Usage): Promise<PrGraph> {
  const { pr } = o;
  const byPath = new Map(pr.files.map((f) => [f.path, f]));
  const total = plan.slices.length;
  let failures = 0;

  const results = await mapLimit(plan.slices, o.concurrency ?? 3, async (planned, i): Promise<SliceResult> => {
    const tag = `[${i + 1}/${total} ${planned.title}] `;
    const emit: Emit = (type, text) => o.emit(type, tag + text);
    const files = planned.files.map((p) => byPath.get(p)!).filter(Boolean);
    const ctx: ToolCtx = { provider: o.provider, pr, emit };
    emit("info", `Analisando a fatia (${files.length} arquivos)`);
    let lastError = "";
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const graph = await runLoop(o, ctx, graphSpec(pr, files, { index: i + 1, total, planned }), usage);
        return { graph };
      } catch (e) {
        lastError = (e as Error).message;
        emit("error", attempt === 1 ? `Falhou (${lastError}); tentando de novo` : `Falhou (${lastError}); usando grafo mínimo`);
      }
    }
    failures++;
    return { graph: fallbackSliceGraph(planned, lastError), failed: true };
  });

  if (failures === total) throw new Error("O agente não conseguiu montar o grafo de nenhuma fatia.");
  return assembleSlicedGraph(plan, results);
}

export async function analyzePull(o: AnalyzeOptions): Promise<StoredGraph> {
  const { pr, emit } = o;
  const mode = o.mode ?? "auto";
  const usage: Usage = { inputTokens: 0, outputTokens: 0, turns: 0 };
  const slice = mode === "sliced" || (mode === "auto" && shouldSlice(pr.files, o.sliceThreshold ?? DEFAULT_SLICE_THRESHOLD));

  emit("info", `Agente iniciado (${o.model}) · ${pr.files.length} arquivos no diff`);

  let graph: PrGraph | null = null;
  if (slice) {
    emit("info", mode === "auto" ? "PR grande: dividindo em fatias verticais" : "Dividindo em fatias verticais");
    let plan: SlicePlan | null = null;
    try {
      plan = await planSlices(o, usage);
    } catch (e) {
      emit("error", `Não consegui dividir a PR (${(e as Error).message}); montando um grafo só`);
    }
    if (plan && plan.slices.length >= MIN_SLICES) {
      graph = await analyzeSliced(o, plan, usage);
    } else if (plan) {
      emit("info", "O agente propôs menos de duas fatias; montando um grafo só");
    }
  }
  if (!graph) {
    const ctx: ToolCtx = { provider: o.provider, pr, emit };
    graph = await runLoop(o, ctx, graphSpec(pr, pr.files), usage);
  }

  return {
    graph,
    headSha: pr.headSha,
    model: o.model,
    createdAt: new Date().toISOString(),
    usage,
  };
}
