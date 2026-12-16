import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { DraftComment } from "@shared/types";

interface DraftsApi {
  drafts: DraftComment[];
  /** Texto do resumo da review (campo "Resumo" do envio). */
  summary: string;
  setSummary: (text: string) => void;
  /** Acrescenta um item ao resumo, em uma nova linha. */
  appendSummary: (line: string) => void;
  add: (d: Omit<DraftComment, "id">) => void;
  update: (id: string, body: string) => void;
  remove: (id: string) => void;
  clear: () => void;
}

const Ctx = createContext<DraftsApi | null>(null);
const keyOf = (repo: string, n: number) => `readner:drafts:${repo}#${n}`;
const summaryKeyOf = (repo: string, n: number) => `readner:summary:${repo}#${n}`;

/** Comentários pendentes da review, guardados no navegador por PR. */
export function DraftsProvider({ repo, number, children }: { repo: string; number: number; children: ReactNode }) {
  const key = keyOf(repo, number);
  const [drafts, setDrafts] = useState<DraftComment[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "[]") as DraftComment[];
    } catch {
      return [];
    }
  });
  useEffect(() => localStorage.setItem(key, JSON.stringify(drafts)), [key, drafts]);

  const summaryKey = summaryKeyOf(repo, number);
  const [summary, setSummary] = useState(() => localStorage.getItem(summaryKey) ?? "");
  useEffect(() => localStorage.setItem(summaryKey, summary), [summaryKey, summary]);
  const appendSummary = useCallback((line: string) => setSummary((cur) => (cur.trim() ? `${cur.replace(/\s+$/, "")}\n${line}` : line)), []);

  const add = useCallback(
    (d: Omit<DraftComment, "id">) => setDrafts((cur) => [...cur, { ...d, id: crypto.randomUUID() }]),
    [],
  );
  const update = useCallback((id: string, body: string) => setDrafts((cur) => cur.map((d) => (d.id === id ? { ...d, body } : d))), []);
  const remove = useCallback((id: string) => setDrafts((cur) => cur.filter((d) => d.id !== id)), []);
  const clear = useCallback(() => {
    setDrafts([]);
    setSummary("");
  }, []);
  const value = useMemo(
    () => ({ drafts, summary, setSummary, appendSummary, add, update, remove, clear }),
    [drafts, summary, appendSummary, add, update, remove, clear],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDrafts(): DraftsApi {
  const v = useContext(Ctx);
  if (!v) throw new Error("useDrafts fora do DraftsProvider");
  return v;
}
