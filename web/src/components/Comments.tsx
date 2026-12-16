import { Pencil, Trash2 } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import type { DraftComment, ReviewComment } from "@shared/types";
import { Avatar } from "../App";
import { useDrafts } from "../lib/drafts";
import { timeAgo } from "../lib/format";

/** Markdown mínimo: blocos de código, `código` inline e **negrito**. Sem HTML cru. */
export function MarkdownLite({ text }: { text: string }) {
  const parts = text.split(/```[a-z]*\n?([\s\S]*?)```/g);
  return (
    <div className="md">
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <pre key={i} className="md-code">{part.replace(/\n$/, "")}</pre>
        ) : (
          <Fragment key={i}>{inline(part)}</Fragment>
        ),
      )}
    </div>
  );
}

function inline(text: string): ReactNode[] {
  return text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g).map((t, i) => {
    if (t.startsWith("`") && t.endsWith("`") && t.length > 2) return <code key={i}>{t.slice(1, -1)}</code>;
    if (t.startsWith("**") && t.endsWith("**") && t.length > 4) return <b key={i}>{t.slice(2, -2)}</b>;
    return <Fragment key={i}>{t}</Fragment>;
  });
}

export function Composer({
  placeholder = "Escreva um comentário…",
  submitLabel,
  hint,
  initial = "",
  busy,
  error,
  onSubmit,
  onCancel,
}: {
  placeholder?: string;
  submitLabel: string;
  hint?: string;
  initial?: string;
  busy?: boolean;
  error?: string;
  onSubmit: (text: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const ok = text.trim().length > 0 && !busy;
  return (
    <div className="composer">
      <textarea
        ref={ref}
        rows={3}
        value={text}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && ok) onSubmit(text.trim());
          if (e.key === "Escape") onCancel();
        }}
      />
      <div className="composer-foot">
        <span className="muted small">{hint ?? "Ctrl+Enter para enviar. Aceita `código` e ```blocos```."}</span>
        {error && <span className="error-text small">{error}</span>}
        <span className="spacer" />
        <button className="btn btn-sm" onClick={onCancel}>Cancelar</button>
        <button className="btn btn-sm btn-primary" disabled={!ok} onClick={() => onSubmit(text.trim())}>{submitLabel}</button>
      </div>
    </div>
  );
}

export function DraftView({ draft }: { draft: DraftComment }) {
  const { update, remove } = useDrafts();
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <Composer
        initial={draft.body}
        submitLabel="Salvar"
        onCancel={() => setEditing(false)}
        onSubmit={(t) => {
          update(draft.id, t);
          setEditing(false);
        }}
      />
    );
  }
  return (
    <div className="comment comment-draft">
      <div className="comment-head">
        <span className="pill pill-warn">pendente</span>
        <span className="muted small">entra na review quando você enviar</span>
        <span className="spacer" />
        <button className="icon-btn" title="Editar" onClick={() => setEditing(true)}><Pencil size={13} /></button>
        <button className="icon-btn" title="Excluir" onClick={() => remove(draft.id)}><Trash2 size={13} /></button>
      </div>
      <MarkdownLite text={draft.body} />
    </div>
  );
}

export function ThreadView({
  thread,
  onReply,
  replyBusy,
  replyError,
}: {
  thread: ReviewComment[];
  /** Retorna true se enviou. */
  onReply?: (parent: ReviewComment, text: string) => Promise<boolean>;
  replyBusy?: boolean;
  replyError?: string;
}) {
  const [replying, setReplying] = useState(false);
  const root = thread[0];
  return (
    <div className="thread">
      {thread.map((c) => (
        <div key={c.id} className="comment">
          <div className="comment-head">
            <Avatar name={c.author} src={c.authorAvatar} size={20} />
            <b>{c.author}</b>
            <a className="muted small" href={c.url} target="_blank" rel="noreferrer">{timeAgo(c.createdAt)}</a>
            {c.outdated && <span className="pill">desatualizado</span>}
          </div>
          <MarkdownLite text={c.body} />
        </div>
      ))}
      {onReply &&
        (replying ? (
          <Composer
            submitLabel="Responder"
            hint="Envia direto ao GitHub, sem esperar a review."
            busy={replyBusy}
            error={replyError}
            onCancel={() => setReplying(false)}
            onSubmit={async (t) => {
              if (await onReply(root, t)) setReplying(false);
            }}
          />
        ) : (
          <button className="btn btn-sm btn-ghost" onClick={() => setReplying(true)}>Responder</button>
        ))}
    </div>
  );
}
