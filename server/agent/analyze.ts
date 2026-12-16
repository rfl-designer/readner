import Anthropic from "@anthropic-ai/sdk";
import type { PrGraph, PullDetail, StoredGraph } from "../../shared/types.js";
import { RawGraphSchema, SUBMIT_GRAPH_INPUT_SCHEMA, normalizeGraph } from "../graph.js";
import type { PullProvider } from "../provider.js";
import { SYSTEM_PROMPT, buildUserMessage } from "./prompt.js";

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
}

const MAX_TURNS = 24;
const MAX_OUTPUT_TOKENS = 32_000;
const MAX_TOOL_RESULT_CHARS = 40_000;

const TOOLS: Anthropic.Tool[] = [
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
  {
    name: "submit_graph",
    description: "Entrega o grafo final da PR. Chame uma vez, quando terminar a análise.",
    input_schema: SUBMIT_GRAPH_INPUT_SCHEMA as unknown as Anthropic.Tool["input_schema"],
  },
];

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

async function runTool(name: string, input: Record<string, unknown>, o: AnalyzeOptions): Promise<string> {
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

export async function analyzePull(o: AnalyzeOptions): Promise<StoredGraph> {
  const client = new Anthropic({ apiKey: o.apiKey, baseURL: o.baseURL });
  const { pr, emit } = o;

  const messages: Anthropic.MessageParam[] = [{ role: "user", content: buildUserMessage(pr) }];
  const usage = { inputTokens: 0, outputTokens: 0, turns: 0 };
  let graph: PrGraph | null = null;
  let nudges = 0;

  emit("info", `Agente iniciado (${o.model}) · ${pr.files.length} arquivos no diff`);

  for (let turn = 1; turn <= MAX_TURNS && !graph; turn++) {
    const stream = client.messages.stream({
      model: o.model,
      max_tokens: MAX_OUTPUT_TOKENS,
      system: SYSTEM_PROMPT,
      tools: TOOLS,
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
      if (++nudges > 2) throw new Error("O agente terminou sem entregar o grafo.");
      messages.push({ role: "user", content: "Você ainda não chamou submit_graph. Chame agora com o grafo final." });
      continue;
    }

    const results: Anthropic.ToolResultBlockParam[] = await Promise.all(
      calls.map(async (call): Promise<Anthropic.ToolResultBlockParam> => {
        const input = (call.input ?? {}) as Record<string, unknown>;
        if (call.name === "submit_graph") {
          const parsed = RawGraphSchema.safeParse(input);
          if (!parsed.success) {
            const issues = parsed.error.issues.slice(0, 8).map((i) => `${i.path.join(".")}: ${i.message}`).join("\n");
            emit("error", "Grafo inválido; pedindo correção ao agente");
            return { type: "tool_result", tool_use_id: call.id, is_error: true, content: `Grafo inválido:\n${issues}\nCorrija e chame submit_graph de novo.` };
          }
          graph = normalizeGraph(parsed.data, pr.files);
          emit("info", `Grafo recebido: ${graph.nodes.length} nós, ${graph.edges.length} arestas`);
          return { type: "tool_result", tool_use_id: call.id, content: "Grafo recebido. Pode encerrar." };
        }
        try {
          return { type: "tool_result", tool_use_id: call.id, content: await runTool(call.name, input, o) };
        } catch (e) {
          return { type: "tool_result", tool_use_id: call.id, is_error: true, content: `Erro: ${(e as Error).message}` };
        }
      }),
    );

    if (graph) break;

    const content: Anthropic.ContentBlockParam[] = [...results];
    if (turn === MAX_TURNS - 1) {
      content.push({ type: "text", text: "Este é o penúltimo turno. Chame submit_graph agora com o que você já sabe." });
    }
    messages.push({ role: "user", content });
  }

  if (!graph) throw new Error("O agente não entregou o grafo dentro do limite de turnos.");

  return {
    graph,
    headSha: pr.headSha,
    model: o.model,
    createdAt: new Date().toISOString(),
    usage,
  };
}
