import { describe, expect, it } from "vitest";
import { parsePatch } from "@shared/diff";
import { buildRows } from "./rows";

// Arquivo de 40 linhas. Muda a linha 10 e a linha 30.
const file = Array.from({ length: 40 }, (_, i) => `l${i + 1}`);
const patch = [
  "@@ -7,7 +7,7 @@",
  " l7", " l8", " l9", "-l10", "+L10", " l11", " l12", " l13",
  "@@ -27,7 +27,7 @@",
  " l27", " l28", " l29", "-l30", "+L30", " l31", " l32", " l33",
].join("\n");
const hunks = parsePatch(patch);

const summary = (rows: ReturnType<typeof buildRows>) =>
  rows.map((r) => (r.t === "line" ? `${r.line.oldLine ?? "-"}/${r.line.newLine ?? "-"}${r.extra ? "x" : ""}` : r.t === "gap" ? `gap${r.gap}(${r.hidden})` : "hunk"));

describe("buildRows", () => {
  it("mostra lacunas com a contagem certa antes de carregar o arquivo", () => {
    const gaps = buildRows(hunks, {}, null).filter((r) => r.t === "gap");
    expect(gaps.map((g) => (g.t === "gap" ? [g.gap, g.hidden, g.up, g.down] : null))).toEqual([
      [0, 6, true, false], // linhas 1 a 6
      [1, 13, true, true], // linhas 14 a 26
      [2, null, false, true], // depois do último hunk: tamanho ainda desconhecido
    ]);
  });

  it("revela linhas acima do próximo hunk e numera o lado antigo", () => {
    const rows = buildRows(hunks, { 1: { top: 0, bottom: 5 } }, file);
    const s = summary(rows);
    const i = s.indexOf("gap1(8)");
    expect(i).toBeGreaterThan(0);
    expect(s.slice(i + 1, i + 6)).toEqual(["22/22x", "23/23x", "24/24x", "25/25x", "26/26x"]);
  });

  it("revela tudo e usa deslocamento correto quando o hunk mudou o tamanho", () => {
    const shifted = parsePatch(["@@ -1,3 +1,4 @@", " a", "+b", " c", " d", "@@ -10,2 +11,2 @@", " x", "-y", "+z"].join("\n"));
    const f = Array.from({ length: 20 }, (_, i) => `n${i + 1}`);
    const rows = buildRows(shifted, { 1: { top: 100, bottom: 100 } }, f);
    const lines = rows.filter((r) => r.t === "line" && r.extra).map((r) => (r.t === "line" ? [r.line.oldLine, r.line.newLine] : []));
    expect(lines[0]).toEqual([4, 5]);
    expect(lines[lines.length - 1]).toEqual([9, 10]);
    expect(rows.some((r) => r.t === "gap" && r.gap === 1)).toBe(false);
  });

  it("não cria lacuna quando o hunk começa na linha 1 e cobre o arquivo", () => {
    const h = parsePatch(["@@ -0,0 +1,2 @@", "+a", "+b"].join("\n"));
    expect(buildRows(h, {}, ["a", "b"]).filter((r) => r.t === "gap")).toHaveLength(0);
  });
});
