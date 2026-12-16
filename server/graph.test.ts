import { describe, expect, it } from "vitest";
import { RawGraphSchema, normalizeGraph } from "./graph.js";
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
});
