import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronsUpDown, MoveDown, MoveUp, Plus } from "lucide-react";
import { Fragment, memo, useEffect, useMemo, useRef, useState } from "react";
import type { DraftComment, PullFile, ReviewComment } from "@shared/types";
import { parsePatch, type DiffLine } from "@shared/diff";
import { api } from "../lib/api";
import { useDrafts } from "../lib/drafts";
import { highlightLine, languageOf } from "../lib/highlight";
import { buildRows, startNew, type Expansion } from "../lib/rows";
import { Composer, DraftView, ThreadView } from "./Comments";

const CHUNK = 20;

const sideLine = (l: DiffLine): { side: "LEFT" | "RIGHT"; line: number } =>
  l.type === "del" ? { side: "LEFT", line: l.oldLine! } : { side: "RIGHT", line: l.newLine! };

const Code = memo(function Code({ text, lang }: { text: string; lang: ReturnType<typeof languageOf> }) {
  // `highlightLine` devolve HTML já escapado pelo highlight.js.
  return <span className="code" dangerouslySetInnerHTML={{ __html: highlightLine(text, lang) || "&nbsp;" }} />;
});

export interface DiffViewProps {
  repo: string;
  number: number;
  headSha: string;
  file: PullFile;
  comments: ReviewComment[];
  focus?: { line: number; nonce: number } | null;
}

export function DiffView({ repo, number, headSha, file, comments, focus }: DiffViewProps) {
  const qc = useQueryClient();
  const { drafts, add } = useDrafts();
  const hunks = useMemo(() => parsePatch(file.patch), [file.patch]);
  const lang = useMemo(() => languageOf(file.path), [file.path]);
  const tableRef = useRef<HTMLTableElement>(null);

  const [exp, setExp] = useState<Record<number, Expansion>>({});
  const [wantContent, setWantContent] = useState(false);
  const [composer, setComposer] = useState<{ side: "LEFT" | "RIGHT"; line: number } | null>(null);
  const [pending, setPending] = useState<{ line: number; nonce: number } | null>(null);
  const triedReveal = useRef<number>(-1);

  const canExpand = file.status !== "added" && file.status !== "removed" && hunks.length > 0;
  const content = useQuery({
    queryKey: ["file", repo, number, file.path, headSha],
    queryFn: () => api.file(repo, number, file.path, headSha),
    enabled: wantContent && canExpand,
    staleTime: Infinity,
  });
  const fileLines = useMemo(() => {
    if (content.data === undefined) return null;
    const l = content.data.split("\n");
    if (l[l.length - 1] === "") l.pop();
    return l;
  }, [content.data]);

  const rows = useMemo(() => buildRows(hunks, exp, fileLines), [hunks, exp, fileLines]);

  // Comentários do GitHub agrupados em threads por posição.
  const { threads, outdated } = useMemo(() => {
    const byId = new Map(comments.map((c) => [c.id, c]));
    const rootOf = (c: ReviewComment): ReviewComment => {
      let cur = c;
      for (let i = 0; i < 20 && cur.inReplyToId && byId.has(cur.inReplyToId); i++) cur = byId.get(cur.inReplyToId)!;
      return cur;
    };
    const groups = new Map<number, ReviewComment[]>();
    for (const c of comments) {
      const r = rootOf(c);
      groups.set(r.id, [...(groups.get(r.id) ?? []), c]);
    }
    const threads = new Map<string, ReviewComment[][]>();
    const outdated: ReviewComment[][] = [];
    for (const [rootId, list] of groups) {
      const root = byId.get(rootId) ?? list[0];
      list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      if (root.line === null) outdated.push(list);
      else {
        const k = `${root.side}:${root.line}`;
        threads.set(k, [...(threads.get(k) ?? []), list]);
      }
    }
    return { threads, outdated };
  }, [comments]);

  const draftsHere = useMemo(() => {
    const m = new Map<string, DraftComment[]>();
    for (const d of drafts) {
      if (d.path !== file.path) continue;
      const k = `${d.side}:${d.line}`;
      m.set(k, [...(m.get(k) ?? []), d]);
    }
    return m;
  }, [drafts, file.path]);

  const reply = useMutation({
    mutationFn: ({ parent, text }: { parent: ReviewComment; text: string }) => api.reply(repo, number, parent.id, text),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["pr", repo, number] }),
  });

  const reveal = (gap: number, dir: "up" | "down" | "all") => {
    setWantContent(true);
    setExp((cur) => {
      const e = cur[gap] ?? { top: 0, bottom: 0 };
      const big = 1_000_000;
      if (dir === "all") return { ...cur, [gap]: { top: big, bottom: big } };
      return { ...cur, [gap]: dir === "down" ? { ...e, top: e.top + CHUNK } : { ...e, bottom: e.bottom + CHUNK } };
    });
  };

  // Rola até uma linha (clicada numa nota do agente). Abre o trecho oculto se precisar.
  useEffect(() => {
    if (focus) setPending(focus);
  }, [focus]);
  useEffect(() => {
    if (!pending) return;
    const el = tableRef.current?.querySelector<HTMLElement>(`[data-ln="RIGHT:${pending.line}"]`);
    if (el) {
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      el.classList.add("flash");
      setTimeout(() => el.classList.remove("flash"), 1800);
      setPending(null);
      return;
    }
    if (triedReveal.current === pending.nonce || !canExpand) {
      setPending(null);
      return;
    }
    triedReveal.current = pending.nonce;
    // Descobre o trecho oculto que contém a linha.
    let gap = hunks.length;
    for (let i = 0; i < hunks.length; i++) {
      if (pending.line < startNew(hunks[i])) {
        gap = i;
        break;
      }
    }
    reveal(gap, "all");
  }, [pending, rows]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!file.patch) {
    return <div className="diff-empty muted">Sem diff disponível. O arquivo é binário ou grande demais para a API do GitHub.</div>;
  }

  return (
    <div className="diff">
      {outdated.map((t) => (
        <div key={t[0].id} className="diff-outdated">
          <div className="muted small">Comentário em código que mudou</div>
          <ThreadView thread={t} />
        </div>
      ))}
      <table className="diff-table" ref={tableRef}>
        <colgroup>
          <col className="c-num" />
          <col className="c-num" />
          <col />
        </colgroup>
        <tbody>
          {rows.map((r) => {
            if (r.t === "hunk") {
              return (
                <tr key={r.key} className="row-hunk">
                  <td colSpan={3}>{r.header}</td>
                </tr>
              );
            }
            if (r.t === "gap") {
              return (
                <tr key={r.key} className="row-gap">
                  <td colSpan={3}>
                    <div className="gap-bar">
                      {r.down && <button className="gap-btn" title={`Mostrar ${CHUNK} linhas abaixo`} onClick={() => reveal(r.gap, "down")}><MoveDown size={12} /></button>}
                      {r.up && <button className="gap-btn" title={`Mostrar ${CHUNK} linhas acima`} onClick={() => reveal(r.gap, "up")}><MoveUp size={12} /></button>}
                      <button className="gap-btn gap-all" onClick={() => reveal(r.gap, "all")}>
                        <ChevronsUpDown size={12} />
                        {r.hidden === null ? "Mostrar o resto do arquivo" : `Mostrar ${r.hidden} ${r.hidden === 1 ? "linha oculta" : "linhas ocultas"}`}
                      </button>
                      {content.isFetching && <span className="muted small">carregando…</span>}
                      {content.isError && <span className="error-text small">{(content.error as Error).message}</span>}
                    </div>
                  </td>
                </tr>
              );
            }
            const { line } = r;
            const sl = sideLine(line);
            const key = `${sl.side}:${sl.line}`;
            const lineThreads = threads.get(key) ?? [];
            const lineDrafts = draftsHere.get(key) ?? [];
            const composing = composer?.side === sl.side && composer.line === sl.line;
            return (
              <Fragment key={r.key}>
                <tr className={`row-line row-${line.type}${r.extra ? " row-extra" : ""}`} data-ln={key}>
                  <td className="num">
                    {!r.extra && (
                      <button className="add-comment" title="Comentar esta linha" onClick={() => setComposer(sl)}>
                        <Plus size={12} />
                      </button>
                    )}
                    {line.oldLine ?? ""}
                  </td>
                  <td className="num">{line.newLine ?? ""}</td>
                  <td className="src">
                    <span className="sign">{line.type === "add" ? "+" : line.type === "del" ? "−" : " "}</span>
                    <Code text={line.text} lang={lang} />
                  </td>
                </tr>
                {(lineThreads.length > 0 || lineDrafts.length > 0 || composing) && (
                  <tr className="row-thread">
                    <td colSpan={3}>
                      <div className="thread-wrap">
                        {lineThreads.map((t) => (
                          <ThreadView
                            key={t[0].id}
                            thread={t}
                            replyBusy={reply.isPending}
                            replyError={reply.isError ? (reply.error as Error).message : undefined}
                            onReply={async (parent, text) => {
                              try {
                                await reply.mutateAsync({ parent, text });
                                return true;
                              } catch {
                                return false;
                              }
                            }}
                          />
                        ))}
                        {lineDrafts.map((d) => <DraftView key={d.id} draft={d} />)}
                        {composing && (
                          <Composer
                            submitLabel="Adicionar à review"
                            onCancel={() => setComposer(null)}
                            onSubmit={(text) => {
                              add({ path: file.path, line: sl.line, side: sl.side, body: text });
                              setComposer(null);
                            }}
                          />
                        )}
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Arquivo sem alterações na PR (nó de contexto): só leitura, sem comentários. */
export function PlainFileView({ repo, number, path, sha }: { repo: string; number: number; path: string; sha: string }) {
  const q = useQuery({ queryKey: ["file", repo, number, path, sha], queryFn: () => api.file(repo, number, path, sha), staleTime: Infinity });
  const lang = useMemo(() => languageOf(path), [path]);
  if (q.isLoading) return <div className="diff-empty muted">Carregando arquivo…</div>;
  if (q.isError) return <div className="diff-empty error-text">{(q.error as Error).message}</div>;
  const lines = q.data!.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return (
    <div className="diff">
      <table className="diff-table">
        <colgroup><col className="c-num" /><col /></colgroup>
        <tbody>
          {lines.map((text, i) => (
            <tr key={i} className="row-line row-context">
              <td className="num">{i + 1}</td>
              <td className="src"><span className="sign"> </span><Code text={text} lang={lang} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
