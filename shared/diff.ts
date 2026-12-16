// Parser de patch unificado (formato do campo `patch` da API do GitHub).

export type DiffLineType = "context" | "add" | "del";

export interface DiffLine {
  type: DiffLineType;
  /** Número da linha no arquivo antigo (null em linhas adicionadas). */
  oldLine: number | null;
  /** Número da linha no arquivo novo (null em linhas removidas). */
  newLine: number | null;
  text: string;
}

export interface Hunk {
  header: string;
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: DiffLine[];
}

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

export function parsePatch(patch: string | undefined | null): Hunk[] {
  if (!patch) return [];
  const hunks: Hunk[] = [];
  let current: Hunk | null = null;
  let oldLine = 0;
  let newLine = 0;

  for (const raw of patch.split("\n")) {
    const m = HUNK_RE.exec(raw);
    if (m) {
      current = {
        header: raw,
        oldStart: Number(m[1]),
        oldCount: m[2] === undefined ? 1 : Number(m[2]),
        newStart: Number(m[3]),
        newCount: m[4] === undefined ? 1 : Number(m[4]),
        lines: [],
      };
      oldLine = current.oldStart;
      newLine = current.newStart;
      hunks.push(current);
      continue;
    }
    if (!current) continue;
    const marker = raw[0];
    const text = raw.slice(1);
    if (marker === "+") {
      current.lines.push({ type: "add", oldLine: null, newLine: newLine++, text });
    } else if (marker === "-") {
      current.lines.push({ type: "del", oldLine: oldLine++, newLine: null, text });
    } else if (marker === " ") {
      current.lines.push({ type: "context", oldLine: oldLine++, newLine: newLine++, text });
    } else if (raw === "") {
      // Linha vazia no fim do patch: ignora. Dentro do hunk, trata como contexto vazio.
      continue;
    }
    // "\ No newline at end of file" cai aqui e é ignorado.
  }
  return hunks;
}

/** Linhas (lado novo) que aparecem no diff: apenas nelas o GitHub aceita comentário. */
export function commentableLines(hunks: Hunk[]): { right: Set<number>; left: Set<number> } {
  const right = new Set<number>();
  const left = new Set<number>();
  for (const h of hunks) {
    for (const l of h.lines) {
      if (l.newLine !== null) right.add(l.newLine);
      if (l.oldLine !== null && l.type === "del") left.add(l.oldLine);
    }
  }
  return { right, left };
}

export function countChanges(hunks: Hunk[]): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const h of hunks) {
    for (const l of h.lines) {
      if (l.type === "add") additions++;
      else if (l.type === "del") deletions++;
    }
  }
  return { additions, deletions };
}
