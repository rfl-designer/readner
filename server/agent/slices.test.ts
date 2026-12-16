import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DemoProvider } from "../demo/index.js";
import { analyzePull } from "./analyze.js";

type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: unknown };
type Stop = "tool_use" | "end_turn" | "max_tokens";

function sse(blocks: Block[], stop: Stop): string {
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
let n = 0;

// A API falsa responde pelo que a requisição pede, não pela ordem (as fatias rodam em paralelo).
function respond(body: any): { blocks: Block[]; stop: Stop } {
  const tools: string[] = body.tools.map((t: any) => t.name);
  const first: string = typeof body.messages[0].content === "string" ? body.messages[0].content : "";
  const id = `tu_${++n}`;

  if (tools.includes("submit_slices")) {
    return {
      stop: "tool_use",
      blocks: [
        {
          type: "tool_use",
          id,
          name: "submit_slices",
          input: {
            title: "Pós-venda",
            overview: "Três fluxos.",
            slices: [
              { id: "reembolso", title: "Reembolso", summary: "Estorno.", files: ["routes/api.php", "app/Models/Order.php"] },
              { id: "quebra", title: "Fatia com falha", summary: "Vai falhar.", files: ["app/Events/OrderCancelled.php", "app/Models/Order.php"] },
              { id: "email", title: "E-mail", summary: "Aviso.", files: ["app/Jobs/SendCancellationEmail.php"] },
            ],
          },
        },
      ],
    };
  }

  // Passo de grafo de uma fatia.
  if (first.includes("Fatia 2 de")) return { blocks: [{ type: "text", text: "sem tokens" }], stop: "max_tokens" };
  const paths = [...first.matchAll(/^### (.+)$/gm)].map((m) => m[1]);
  return {
    stop: "tool_use",
    blocks: [
      {
        type: "tool_use",
        id,
        name: "submit_graph",
        input: {
          title: "x",
          overview: "y",
          nodes: [{ id: "n1", kind: "service", label: "Nó", summary: "s", changed: true, files: paths.map((path) => ({ path })) }],
          edges: [],
        },
      },
    ],
  };
}

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const parsed = JSON.parse(body);
      requests.push(parsed);
      const step = respond(parsed);
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(sse(step.blocks, step.stop));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

describe("analyzePull em fatias (API falsa)", () => {
  it("planeja, analisa cada fatia, repete arquivos compartilhados e usa grafo mínimo na que falha", async () => {
    const provider = new DemoProvider();
    const pr = await provider.getPull("acme/loja-api", 52);
    const events: string[] = [];

    const stored = await analyzePull({
      provider, pr, apiKey: "test", baseURL, model: "claude-opus-5-5", effort: "high",
      mode: "sliced", concurrency: 2, emit: (t, text) => events.push(`${t}:${text}`),
    });

    // 1 de plano + 3 fatias que funcionam + 2 tentativas da fatia que falha.
    const plan = requests.filter((r) => r.tools.some((t: any) => t.name === "submit_slices"));
    expect(plan).toHaveLength(1);
    expect(plan[0].tools.map((t: any) => t.name)).not.toContain("submit_graph");
    expect(plan[0].messages[0].content).not.toContain("```diff"); // o plano não leva patches
    expect(requests).toHaveLength(1 + 3 + 2);

    const g = stored.graph;
    expect(g.nodes).toEqual([]);
    expect(g.title).toBe("Pós-venda");
    // A fatia "outros" aparece porque o plano esqueceu arquivos do diff.
    expect(g.slices!.map((s) => s.id)).toEqual(["reembolso", "quebra", "email", "outros"]);

    // O prompt de cada fatia só traz os arquivos dela.
    const sliceMsg = requests.map((r) => r.messages[0].content as string).find((c) => c.includes("Fatia 1 de"))!;
    expect(sliceMsg).toContain("### routes/api.php");
    expect(sliceMsg).toContain("### app/Models/Order.php");
    expect(sliceMsg).not.toContain("### app/Jobs/SendCancellationEmail.php");

    // Arquivo compartilhado: Order.php está na fatia 1 e na fatia com falha.
    const paths = (i: number) => g.slices![i].nodes.flatMap((x) => x.files.map((f) => f.path));
    expect(paths(0)).toContain("app/Models/Order.php");
    expect(paths(1)).toContain("app/Models/Order.php");

    // A fatia 2 falhou: grafo mínimo com os arquivos dela.
    expect(g.slices![1].failed).toBe(true);
    expect(g.slices![1].nodes[0].id).toBe("arquivos");
    expect(g.slices![0].failed).toBeUndefined();

    expect(events.some((e) => e.includes("[1/4 Reembolso]"))).toBe(true);
    expect(events.some((e) => e.startsWith("error:[2/4 Fatia com falha]"))).toBe(true);
    expect(stored.usage!.turns).toBe(6);
  });
});
