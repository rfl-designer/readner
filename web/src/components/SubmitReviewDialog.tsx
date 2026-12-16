import { useMutation, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useState } from "react";
import type { PullDetail, ReviewEvent } from "@shared/types";
import { api } from "../lib/api";
import { useDrafts } from "../lib/drafts";
import { plural } from "../lib/format";
import { MarkdownLite } from "./Comments";

const EVENTS: { value: ReviewEvent; label: string; hint: string }[] = [
  { value: "COMMENT", label: "Comentar", hint: "Feedback geral, sem aprovar nem bloquear." },
  { value: "APPROVE", label: "Aprovar", hint: "Aprova a PR." },
  { value: "REQUEST_CHANGES", label: "Pedir alterações", hint: "Bloqueia o merge até a pessoa corrigir." },
];

export function SubmitReviewDialog({ pr, onClose, onSent }: { pr: PullDetail; onClose: () => void; onSent: (url: string) => void }) {
  const qc = useQueryClient();
  const { drafts, clear, remove } = useDrafts();
  const [event, setEvent] = useState<ReviewEvent>("COMMENT");
  const [body, setBody] = useState("");
  const own = !!pr.viewer && pr.viewer === pr.author;

  const send = useMutation({
    mutationFn: () =>
      api.review(pr.repo, pr.number, {
        event,
        body,
        headSha: pr.headSha,
        comments: drafts.map(({ path, line, side, body }) => ({ path, line, side, body })),
      }),
    onSuccess: ({ url }) => {
      clear();
      qc.invalidateQueries({ queryKey: ["pr", pr.repo, pr.number] });
      onSent(url);
    },
  });

  const disabled = send.isPending || (event === "COMMENT" && !body.trim() && drafts.length === 0);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal modal-wide" role="dialog" aria-label="Enviar review">
        <div className="modal-head">
          <h2>Enviar review</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Fechar"><X size={16} /></button>
        </div>
        <div className="modal-body">
          <label className="field">
            <span>Resumo (opcional)</span>
            <textarea rows={4} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Visão geral da review" autoFocus />
          </label>
          <div className="radio-row">
            {EVENTS.map((e) => {
              const blocked = own && e.value !== "COMMENT";
              return (
                <label key={e.value} className={`radio${event === e.value ? " on" : ""}${blocked ? " off" : ""}`} title={blocked ? "O GitHub não deixa você aprovar ou bloquear a própria PR." : undefined}>
                  <input type="radio" name="event" disabled={blocked} checked={event === e.value} onChange={() => setEvent(e.value)} />
                  <b>{e.label}</b>
                  <span className="muted small">{e.hint}</span>
                </label>
              );
            })}
          </div>
          <h3 className="sub">{plural(drafts.length, "comentário pendente", "comentários pendentes")}</h3>
          {drafts.length === 0 && <p className="muted small">Nenhum. Clique no “+” ao lado de uma linha do diff para comentar.</p>}
          <ul className="draft-list">
            {drafts.map((d) => (
              <li key={d.id}>
                <div className="draft-meta small">
                  <span className="mono">{d.path}:{d.line}</span>
                  <span className="muted">{d.side === "LEFT" ? "lado antigo" : "lado novo"}</span>
                  <span className="spacer" />
                  <button className="link" onClick={() => remove(d.id)}>remover</button>
                </div>
                <MarkdownLite text={d.body} />
              </li>
            ))}
          </ul>
          {send.isError && <p className="banner banner-error">{(send.error as Error).message}</p>}
        </div>
        <div className="modal-foot">
          <span className="muted small">Vai para {pr.repo}#{pr.number} no GitHub.</span>
          <span className="spacer" />
          <button className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary" disabled={disabled} onClick={() => send.mutate()}>
            {send.isPending ? "Enviando…" : "Enviar review"}
          </button>
        </div>
      </div>
    </div>
  );
}
