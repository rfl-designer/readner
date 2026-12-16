import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DemoProvider } from "../demo/index.js";
import { analyzePull } from "./analyze.js";

type Block =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown };

/** Transforma uma resposta pronta no stream SSE da API de mensagens. */
function sse(blocks: Block[], stop: "tool_use" | "end_turn"): string {
  const ev = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
  let out = ev("message_start", {
    type: "message_start",
    message: { id: "msg_1", type: "message", role: "assistant", model: "fake", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } },
  });
  blocks.forEach((b, index) => {
    if (b.type === "text") {
      out += ev("content_block_start", { type: "content_block_start", index, content_block: { type: "text", text: "" } });
      out += ev("content_block_delta", { type: "content_block_delta", index, delta: { type: "text_delta", text: b.text } });
    } else {
      out += ev("content_block_start", { type: "content_block_start", index, content_block: { type: "tool_use", id: b.id, name: b.name, input: {} } });
      out += ev("content_block_delta", { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(b.input) } });
    }
    out += ev("content_block_stop", { type: "content_block_stop", index });
  });
  out += ev("message_delta", { type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 50 } });
  out += ev("message_stop", { type: "message_stop" });
  return out;
}

let server: http.Server;
let baseURL = "";
const requests: any[] = [];

const validGraph = {
  title: "Cancelamento",
  overview: "Resumo",
  nodes: [
    { id: "a", kind: "entrypoint", label: "POST /cancel", summary: "rota", changed: true, files: [{ path: "routes/api.php" }] },
    { id: "b", kind: "controller", label: "OrderController@cancel", summary: "ctrl", changed: true, files: [{ path: "app/Http/Controllers/OrderController.php" }] },
  ],
  edges: [{ source: "a", target: "b", kind: "calls" }],
};

const script: { blocks: Block[]; stop: "tool_use" | "end_turn" }[] = [
  {
    blocks: [
      { type: "text", text: "Vou ler o gateway." },
      { type: "tool_use", id: "tu_1", name: "read_file", input: { path: "app/Services/PaymentGateway.php" } },
      { type: "tool_use", id: "tu_2", name: "read_diff", input: { path: "routes/api.php" } },
      { type: "tool_use", id: "tu_3", name: "read_file", input: { path: "../../etc/passwd" } },
    ],
    stop: "tool_use",
  },
  { blocks: [{ type: "tool_use", id: "tu_4", name: "submit_graph", input: { title: "x", overview: "y", nodes: [], edges: [] } }], stop: "tool_use" },
  { blocks: [{ type: "tool_use", id: "tu_5", name: "submit_graph", input: validGraph }], stop: "tool_use" },
];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      requests.push(JSON.parse(body));
      const step = script[requests.length - 1];
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(sse(step.blocks, step.stop));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

describe("analyzePull (API falsa)", () => {
  it("roda ferramentas, pede correção de grafo inválido e normaliza o resultado", async () => {
    const provider = new DemoProvider();
    const pr = await provider.getPull("acme/loja-api", 52);
    const events: string[] = [];

    const stored = await analyzePull({
      provider, pr, apiKey: "test", baseURL, model: "claude-opus-5-5", effort: "high",
      emit: (t, text) => events.push(`${t}:${text}`),
    });

    expect(requests).toHaveLength(3);

    // Primeira chamada: parâmetros do modelo e ferramentas.
    const first = requests[0];
    expect(first.model).toBe("claude-opus-5-5");
    expect(first.thinking).toEqual({ type: "adaptive" });
    expect(first.output_config).toEqual({ effort: "high" });
    expect(first.tool_choice).toBeUndefined(); // modelos novos recusam tool_choice forçado
    expect(first.tools.map((t: any) => t.name)).toEqual(["read_file", "list_directory", "search_code", "read_diff", "submit_graph"]);
    expect(first.messages[0].content).toContain("routes/api.php");

    // Segunda chamada: todos os tool_result vão em UMA mensagem do usuário, na ordem.
    const second = requests[1].messages;
    expect(second.map((m: any) => m.role)).toEqual(["user", "assistant", "user"]);
    const results = second[2].content;
    expect(results.map((r: any) => r.tool_use_id)).toEqual(["tu_1", "tu_2", "tu_3"]);
    expect(results[0].content).toContain("class PaymentGateway");
    expect(results[1].content).toContain("@@");
    expect(results[2].content).toMatch(/inválido/);

    // Terceira chamada: o grafo vazio foi recusado.
    const third = requests[2].messages;
    expect(third[4].content[0].is_error).toBe(true);

    // Resultado: nós do modelo + nó para os arquivos que ele esqueceu.
    expect(stored.graph.nodes.map((n) => n.id)).toEqual(["a", "b", "outros"]);
    const orphan = stored.graph.nodes[2].files.map((f) => f.path);
    expect(orphan).toContain("app/Models/Order.php");
    expect(orphan).not.toContain("routes/api.php");
    expect(stored.graph.edges).toHaveLength(1);
    expect(stored.headSha).toBe(pr.headSha);
    expect(stored.usage?.turns).toBe(3);
    expect(events.some((e) => e.startsWith("tool:Lendo app/Services/PaymentGateway.php"))).toBe(true);
  });
});
