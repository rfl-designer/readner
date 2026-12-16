import type { DiffLine, Hunk } from "@shared/diff";

export type Row =
  | { t: "hunk"; key: string; header: string }
  | { t: "gap"; key: string; gap: number; hidden: number | null; up: boolean; down: boolean }
  | { t: "line"; key: string; line: DiffLine; extra: boolean };

export interface Expansion {
  top: number; // linhas reveladas logo abaixo do hunk anterior
  bottom: number; // linhas reveladas logo acima do próximo hunk
}

const endNew = (h: Hunk) => (h.newCount === 0 ? h.newStart : h.newStart + h.newCount - 1);
const endOld = (h: Hunk) => (h.oldCount === 0 ? h.oldStart : h.oldStart + h.oldCount - 1);
export const startNew = (h: Hunk) => (h.newCount === 0 ? h.newStart + 1 : h.newStart);

/** Junta hunks e linhas expandidas em uma lista plana de linhas da tabela. */
export function buildRows(hunks: Hunk[], exp: Record<number, Expansion>, fileLines: string[] | null): Row[] {
  const rows: Row[] = [];
  const total = fileLines?.length ?? null;

  const pushGap = (i: number) => {
    const prev = i === 0 ? null : hunks[i - 1];
    const next = i === hunks.length ? null : hunks[i];
    const from = prev ? endNew(prev) + 1 : 1;
    const offset = prev ? endNew(prev) - endOld(prev) : 0;
    const to = next ? startNew(next) - 1 : total; // null = tamanho desconhecido
    if (to !== null && to < from) return;
    const size = to === null ? null : to - from + 1;
    const e = exp[i] ?? { top: 0, bottom: 0 };
    const mk = (n: number): Row => ({
      t: "line",
      key: `x${n}`,
      extra: true,
      line: { type: "context", oldLine: n - offset, newLine: n, text: fileLines![n - 1] ?? "" },
    });

    if (size !== null && fileLines && e.top + e.bottom >= size) {
      for (let n = from; n <= to!; n++) rows.push(mk(n));
      return;
    }
    if (fileLines) for (let n = from; n < from + e.top; n++) rows.push(mk(n));
    const hiddenFrom = from + (fileLines ? e.top : 0);
    const hiddenTo = to === null ? null : to - (fileLines ? e.bottom : 0);
    rows.push({
      t: "gap",
      key: `g${i}`,
      gap: i,
      hidden: hiddenTo === null ? null : hiddenTo - hiddenFrom + 1,
      up: next !== null, // revelar linhas acima do próximo hunk
      down: prev !== null, // revelar linhas abaixo do hunk anterior
    });
    if (fileLines && to !== null) for (let n = to - e.bottom + 1; n <= to; n++) rows.push(mk(n));
  };

  hunks.forEach((h, i) => {
    pushGap(i);
    rows.push({ t: "hunk", key: `h${i}`, header: h.header });
    h.lines.forEach((line, j) => rows.push({ t: "line", key: `h${i}l${j}`, line, extra: false }));
  });
  pushGap(hunks.length);
  return rows;
}
