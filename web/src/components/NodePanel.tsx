import { AlertTriangle, ChevronDown, ChevronRight, Info, Maximize2, Minimize2, ShieldAlert, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { GraphNode, PullDetail, PullFile, ReviewComment } from "@shared/types";
import { commentableLines, parsePatch } from "@shared/diff";
import { useDrafts } from "../lib/drafts";
import { KIND_META, RISK_META } from "../lib/kinds";
import { Composer } from "./Comments";
import { DiffView, PlainFileView } from "./DiffView";

export interface PanelTarget {
  title: string;
  subtitle?: string;
  kindColor?: string;
  node?: GraphNode;
  files: string[]; // caminhos
}

interface Props {
  pr: PullDetail;
  target: PanelTarget;
  maximized: boolean;
  onToggleMax: () => void;
  onClose: () => void;
  width: number;
  onResize: (w: number) => void;
}

export function NodePanel({ pr, target, maximized, onToggleMax, onClose, width, onResize }: Props) {
  const { drafts, add, summary, appendSummary } = useDrafts();
  const byPath = useMemo(() => new Map(pr.files.map((f) => [f.path, f])), [pr.files]);
  const commentsByPath = useMemo(() => {
    const m = new Map<string, ReviewComment[]>();
    for (const c of pr.comments) m.set(c.path, [...(m.get(c.path) ?? []), c]);
    return m;
  }, [pr.comments]);

  // Linhas do lado novo que aparecem no diff: só nelas o GitHub aceita comentário.
  const commentable = useMemo(
    () => new Map(pr.files.map((f) => [f.path, commentableLines(parsePatch(f.patch)).right])),
    [pr.files],
  );
  const [composing, setComposing] = useState<number | null>(null);

  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [focus, setFocus] = useState<{ path: string; line: number; nonce: number } | null>(null);

  // Ao trocar de nó, abre os arquivos (até 4) e fecha o resto.
  useEffect(() => {
    const init: Record<string, boolean> = {};
    target.files.forEach((p, i) => (init[p] = i < 4));
    setOpen(init);
    setFocus(null);
    setComposing(null);
  }, [target]);

  const goto = (path: string, line: number) => {
    setOpen((o) => ({ ...o, [path]: true }));
    setFocus({ path, line, nonce: Date.now() });
  };

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    const move = (ev: PointerEvent) => onResize(Math.min(window.innerWidth - 320, Math.max(380, startW + (startX - ev.clientX))));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const n = target.node;
  const allOpen = target.files.every((p) => open[p]);

  return (
    <aside className={`panel${maximized ? " panel-max" : ""}`} style={maximized ? undefined : { width }}>
      {!maximized && <div className="panel-resize" onPointerDown={startResize} title="Arraste para redimensionar" />}
      <div className="panel-head">
        <div className="panel-title">
          {n && <span className="kind-chip" style={{ ["--kc" as string]: KIND_META[n.kind].color }}>{KIND_META[n.kind].label}</span>}
          <h2>{target.title}</h2>
          {target.subtitle && <span className="mono muted small">{target.subtitle}</span>}
        </div>
        <button className="icon-btn" onClick={onToggleMax} title={maximized ? "Reduzir" : "Expandir"}>{maximized ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button>
        <button className="icon-btn" onClick={onClose} title="Fechar"><X size={16} /></button>
      </div>

      <div className="panel-body">
        {n && (
          <section className="panel-section">
            <p className="summary">{n.summary}</p>
            {!n.changed && <p className="muted small"><Info size={12} /> Este nó não tem mudanças na PR. Ele aparece porque faz parte do caminho.</p>}
            {n.notes.length > 0 && (
              <ul className="notes">
                {n.notes.map((note, i) => {
                  const risk = RISK_META[note.severity];
                  const Icon = note.severity === "high" ? ShieldAlert : AlertTriangle;
                  const canJump = note.path && note.line && byPath.has(note.path);
                  const canComment = !!(note.path && note.line && commentable.get(note.path)?.has(note.line));
                  const alreadyDrafted = canComment && drafts.some((d) => d.path === note.path && d.line === note.line && d.side === "RIGHT");
                  const summaryLine = `- ${note.path ? `\`${note.path.split("/").pop()}${note.line ? `:${note.line}` : ""}\`: ` : ""}${note.text}`;
                  const inSummary = summary.includes(summaryLine);
                  return (
                    <li key={i} className="note" style={{ ["--rc" as string]: risk.color }}>
                      <Icon size={14} />
                      <div>
                        <div className="note-meta small">
                          <b style={{ color: risk.color }}>{risk.label}</b>
                          {note.path && (
                            canJump ? (
                              <button className="link mono" onClick={() => goto(note.path!, note.line!)}>{note.path.split("/").pop()}:{note.line}</button>
                            ) : (
                              <span className="mono muted">{note.path.split("/").pop()}{note.line ? `:${note.line}` : ""}</span>
                            )
                          )}
                        </div>
                        <div>{note.text}</div>
                        {composing === i ? (
                          <div className="note-composer">
                            <Composer
                              initial={note.text}
                              submitLabel="Adicionar à review"
                              hint="Edite o texto antes de adicionar. Ele não vai ao GitHub até você enviar a review."
                              onCancel={() => setComposing(null)}
                              onSubmit={(text) => {
                                add({ path: note.path!, line: note.line!, side: "RIGHT", body: text });
                                setComposing(null);
                              }}
                            />
                          </div>
                        ) : (
                          <div className="note-actions">
                            {canComment ? (
                              alreadyDrafted ? (
                                <span className="muted small">Já há comentário pendente nesta linha</span>
                              ) : (
                                <button className="btn btn-sm" onClick={() => setComposing(i)}>Comentar na linha</button>
                              )
                            ) : null}
                            {inSummary ? (
                              <span className="muted small">No resumo da review</span>
                            ) : (
                              <button
                                className="btn btn-sm btn-ghost"
                                title={canComment ? "Em vez de comentar na linha, cita a nota no resumo" : "Esta nota não aponta para uma linha do diff. Ela só pode ir no resumo."}
                                onClick={() => appendSummary(summaryLine)}
                              >
                                Adicionar ao resumo
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        <div className="files-bar">
          <span className="muted small">{target.files.length} {target.files.length === 1 ? "arquivo" : "arquivos"}</span>
          <button className="btn btn-sm btn-ghost" onClick={() => setOpen(Object.fromEntries(target.files.map((p) => [p, !allOpen])))}>
            {allOpen ? "Recolher todos" : "Expandir todos"}
          </button>
        </div>

        {target.files.map((path) => {
          const file = byPath.get(path);
          const isOpen = !!open[path];
          const pending = drafts.filter((d) => d.path === path).length;
          const existing = (commentsByPath.get(path) ?? []).length;
          return (
            <section key={path} className="file" id={`file-${path}`}>
              <button className="file-head" onClick={() => setOpen((o) => ({ ...o, [path]: !isOpen }))}>
                {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                <span className="mono file-path" title={path}>
                  <span className="muted">{path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : ""}</span>
                  {path.split("/").pop()}
                </span>
                {file ? <FileBadges file={file} /> : <span className="pill">sem mudanças</span>}
                {existing > 0 && <span className="pill">{existing} 💬</span>}
                {pending > 0 && <span className="pill pill-warn">{pending} pendente{pending > 1 ? "s" : ""}</span>}
              </button>
              {isOpen &&
                (file ? (
                  <DiffView
                    repo={pr.repo}
                    number={pr.number}
                    headSha={pr.headSha}
                    file={file}
                    comments={commentsByPath.get(path) ?? []}
                    focus={focus?.path === path ? { line: focus.line, nonce: focus.nonce } : null}
                  />
                ) : (
                  <PlainFileView repo={pr.repo} number={pr.number} path={path} sha={pr.headSha} />
                ))}
            </section>
          );
        })}
        {target.files.length === 0 && <p className="muted pad">Este nó não lista arquivos.</p>}
      </div>
    </aside>
  );
}

export function FileBadges({ file }: { file: PullFile }) {
  const label: Record<string, string> = { added: "novo", removed: "removido", renamed: "renomeado", modified: "", copied: "copiado", changed: "", unchanged: "" };
  return (
    <>
      {label[file.status] && <span className={`pill pill-${file.status}`}>{label[file.status]}</span>}
      <span className="add small">+{file.additions}</span>
      <span className="del small">−{file.deletions}</span>
    </>
  );
}
