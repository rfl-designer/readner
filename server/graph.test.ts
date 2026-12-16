import { describe, expect, it } from "vitest";
import { RawGraphSchema, normalizeGraph } from "./graph.js";
import { SYSTEM_PROMPT } from "./agent/prompt.js";
import type { PullFile } from "../shared/types.js";

const file = (path: string): PullFile => ({ path, status: "modified", additions: 1, deletions: 0, patch: "@@ -1 +1 @@\n-a\n+b" });

describe("normalizeGraph", () => {
  it("remove arestas inválidas e cria nó para arquivos órfãos", () => {
    const raw = RawGraphSchema.parse({
      title: "t",
      overview: "o",
      nodes: [
        { id: "a", kind: "controller", label: "A", files: [{ path: "a.php" }] },
        { id: "a", kind: "invalido", label: "A2", files: [{ path: "ctx.php" }], changed: true },
      ],
      edges: [
        { source: "a", target: "a" },
        { source: "a", target: "zzz" },
        { source: "a", target: "a_2", label: "x" },
        { source: "a", target: "a_2", label: "x" },
      ],
    });
    const g = normalizeGraph(raw, [file("a.php"), file("b.php")]);
    expect(g.nodes.map((n) => n.id)).toEqual(["a", "a_2", "outros"]);
    expect(g.nodes[1].kind).toBe("other");
    expect(g.nodes[1].changed).toBe(false); // ctx.php não está no diff
    expect(g.edges).toHaveLength(1);
    expect(g.nodes[2].files[0].path).toBe("b.php");
  });

  it("mantém o tipo de ligação de injeção de dependência", () => {
    const raw = RawGraphSchema.parse({
      nodes: [
        { id: "svc", kind: "service", label: "Service", files: [{ path: "s.php" }] },
        { id: "req", kind: "request", label: "Request", files: [{ path: "r.php" }] },
        { id: "ctrl", kind: "controller", label: "Controller", files: [{ path: "c.php" }] },
      ],
      edges: [
        { source: "req", target: "svc", kind: "injects", label: "usa (método)" },
        { source: "ctrl", target: "req", kind: "calls" },
      ],
    });
    const g = normalizeGraph(raw, [file("s.php"), file("r.php"), file("c.php")]);
    expect(g.edges.map((e) => `${e.source}->${e.target}:${e.kind}`)).toEqual(["req->svc:injects", "ctrl->req:calls"]);
  });

  it("o prompt do agente traz a regra de injeção de dependência", () => {
    expect(SYSTEM_PROMPT).toContain('kind="injects"');
    expect(SYSTEM_PROMPT).toContain("UMA linha principal");
    expect(SYSTEM_PROMPT).toContain("FormRequest → Service");
    expect(SYSTEM_PROMPT).toContain("NÃO ligue esse Service ao controller");
  });
});
