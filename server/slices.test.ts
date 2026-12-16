import { describe, expect, it } from "vitest";
import { sliceCoverage, sliceList, sliceView } from "../shared/slices.js";
import type { PullFile } from "../shared/types.js";
import { mapLimit } from "./agent/analyze.js";
import { RawSlicesSchema, assembleSlicedGraph, fallbackSliceGraph, normalizeSlicePlan, shouldSlice } from "./slices.js";

const file = (path: string, add = 1, del = 0): PullFile => ({ path, status: "modified", additions: add, deletions: del, patch: "@@ -1 +1 @@\n-a\n+b" });

describe("shouldSlice", () => {
  it("divide por número de arquivos ou por linhas", () => {
    const many = Array.from({ length: 40 }, (_, i) => file(`f${i}.php`));
    expect(shouldSlice(many)).toBe(true);
    expect(shouldSlice(many.slice(0, 39))).toBe(false);
    expect(shouldSlice([file("a.php", 2000, 1000)])).toBe(true);
    expect(shouldSlice([file("a.php", 2000, 999)])).toBe(false);
    expect(shouldSlice([file("a.php")], { files: 1, lines: 10 })).toBe(true);
  });
});

describe("normalizeSlicePlan", () => {
  const files = [file("a.php"), file("b.php"), file("c.php"), file("d.php")];

  it("mantém arquivo repetido em várias fatias, tira caminhos que não existem e junta os órfãos", () => {
    const raw = RawSlicesSchema.parse({
      title: "t",
      overview: "o",
      slices: [
        { id: "s1", title: "Um", files: ["a.php", "b.php", "b.php", "nao-existe.php"] },
        { id: "s1", title: "Dois", files: ["b.php", "c.php"] },
        { id: "s3", title: "Vazia", files: ["fantasma.php"] },
      ],
    });
    const plan = normalizeSlicePlan(raw, files);
    expect(plan.slices.map((s) => s.id)).toEqual(["s1", "s1_", "outros"]);
    expect(plan.slices[0].files).toEqual(["a.php", "b.php"]);
    expect(plan.slices[1].files).toEqual(["b.php", "c.php"]); // b.php também está na fatia 1
    expect(plan.slices[2].files).toEqual(["d.php"]);
  });

  it("exige de 2 a 8 fatias", () => {
    const slice = (i: number) => ({ id: `s${i}`, title: `S${i}`, files: ["a.php"] });
    expect(RawSlicesSchema.safeParse({ slices: [slice(1)] }).success).toBe(false);
    expect(RawSlicesSchema.safeParse({ slices: Array.from({ length: 9 }, (_, i) => slice(i)) }).success).toBe(false);
    expect(RawSlicesSchema.safeParse({ slices: [slice(1), slice(2)] }).success).toBe(true);
  });
});

describe("grafo em fatias", () => {
  it("monta as fatias, marca falhas e conta arquivos compartilhados", () => {
    const plan = {
      title: "T",
      overview: "O",
      slices: [
        { id: "a", title: "A", summary: "", files: ["x.php", "shared.php"] },
        { id: "b", title: "B", summary: "", files: ["y.php", "shared.php"] },
      ],
    };
    const ok = { graph: { nodes: [{ id: "n", kind: "service" as const, label: "N", summary: "", changed: true, files: [{ path: "x.php" }, { path: "shared.php" }], notes: [] }], edges: [] } };
    const bad = { graph: fallbackSliceGraph(plan.slices[1], "falhou"), failed: true };
    const g = assembleSlicedGraph(plan, [ok, bad]);

    expect(g.nodes).toEqual([]);
    expect(g.slices).toHaveLength(2);
    expect(g.slices![0].failed).toBeUndefined();
    expect(g.slices![1].failed).toBe(true);
    expect(g.slices![1].nodes[0].files.map((f) => f.path)).toEqual(["y.php", "shared.php"]);

    expect(sliceCoverage(g)).toEqual({ files: 3, shared: 1 });
    expect(sliceCoverage(g, new Set(["x.php", "shared.php"]))).toEqual({ files: 2, shared: 1 }); // y.php fora do diff
    expect(sliceView(g, "b").nodes[0].id).toBe("arquivos");
    expect(sliceView(g, "desconhecida").nodes[0].id).toBe("n"); // cai na primeira
  });

  it("trata o grafo sem fatias como uma fatia só", () => {
    const g = { title: "T", overview: "O", nodes: [], edges: [] };
    expect(sliceList(g)).toHaveLength(1);
    expect(sliceView(g, "qualquer")).toBe(g);
  });
});

describe("mapLimit", () => {
  it("respeita o limite e mantém a ordem", async () => {
    let running = 0;
    let peak = 0;
    const out = await mapLimit([30, 5, 20, 1, 10], 2, async (ms, i) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, ms));
      running--;
      return i;
    });
    expect(out).toEqual([0, 1, 2, 3, 4]);
    expect(peak).toBe(2);
  });
});
