import { describe, expect, it } from "vitest";
import { parsePatch, commentableLines, countChanges } from "./diff.js";

const patch = [
  "@@ -1,4 +1,5 @@ function x",
  " a",
  "-b",
  "+B",
  "+C",
  " d",
  "\\ No newline at end of file",
  "@@ -20 +21,2 @@",
  " z",
  "+y",
].join("\n");

describe("parsePatch", () => {
  it("numera linhas dos dois lados", () => {
    const hunks = parsePatch(patch);
    expect(hunks).toHaveLength(2);
    const l = hunks[0].lines;
    expect(l.map((x) => [x.type, x.oldLine, x.newLine])).toEqual([
      ["context", 1, 1],
      ["del", 2, null],
      ["add", null, 2],
      ["add", null, 3],
      ["context", 3, 4],
    ]);
    expect(hunks[1].oldStart).toBe(20);
    expect(hunks[1].oldCount).toBe(1);
    expect(hunks[1].lines[1].newLine).toBe(22);
  });
  it("conta alterações e linhas comentáveis", () => {
    const hunks = parsePatch(patch);
    expect(countChanges(hunks)).toEqual({ additions: 3, deletions: 1 });
    const { right, left } = commentableLines(hunks);
    expect(right.has(3)).toBe(true);
    expect(right.has(10)).toBe(false);
    expect(left.has(2)).toBe(true);
  });
  it("aceita patch vazio", () => {
    expect(parsePatch(undefined)).toEqual([]);
  });
});
