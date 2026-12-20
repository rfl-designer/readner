/* Dados e peças comuns aos protótipos. Nada do código de produção importa este arquivo. */
import { Check, FileDiff, MessageSquare, X } from "lucide-react";
import { useState } from "react";
import type { GraphNode, PrGraph, PullDetail, Risk, StoredGraph } from "@shared/types";
import { KIND_META, RISK_META } from "../../src/lib/kinds";
import { layoutGraph } from "../../src/lib/layout";
import type { NodeStats } from "../../src/components/GraphCanvas";
import fixture from "./fixture.json";

export const pull = fixture.pull as unknown as PullDetail;
export const stored = fixture.stored as unknown as StoredGraph;
export const graph: PrGraph = stored.graph;

/** Nós na ordem do fluxo: de cima para baixo no layout TB, depois da esquerda para a direita. */
export const orderedNodes: GraphNode[] = (() => {
  const { positions } = layoutGraph(graph, "TB");
  return [...graph.nodes].sort((a, b) => {
    const pa = positions.get(a.id)!;
    const pb = positions.get(b.id)!;
    return pa.y - pb.y || pa.x - pb.x;
  });
})();

export const stats: Map<string, NodeStats> = (() => {
  const files = new Map(pull.files.map((f) => [f.path, f]));
  const m = new Map<string, NodeStats>();
  for (const n of graph.nodes) {
    let additions = 0, deletions = 0, count = 0, comments = 0;
    for (const nf of n.files) {
      const f = files.get(nf.path);
      if (f) {
        count++;
        additions += f.additions;
        deletions += f.deletions;
      }
      comments += pull.comments.filter((c) => c.path === nf.path && !c.inReplyToId).length;
    }
    m.set(n.id, { files: count, additions, deletions, comments });
  }
  return m;
})();

const ORDER: Risk[] = ["high", "medium", "low"];
export const riskCounts = (() => {
  const c: Record<Risk, number> = { high: 0, medium: 0, low: 0 };
  for (const n of graph.nodes) for (const x of n.notes) c[x.severity]++;
  return c;
})();

export const topRisk = (n: GraphNode): Risk | null => ORDER.find((r) => n.notes.some((x) => x.severity === r)) ?? null;

export function RiskChips({ compact = false }: { compact?: boolean }) {
  return (
    <span className="p-risks">
      {ORDER.map((r) => riskCounts[r] > 0 && (
        <span key={r} className="p-risk" style={{ ["--rc" as string]: RISK_META[r].color }}>
          <i />{riskCounts[r]}{compact ? "" : ` ${RISK_META[r].label.toLowerCase()}`}
        </span>
      ))}
    </span>
  );
}

export function KindTag({ n }: { n: GraphNode }) {
  const meta = KIND_META[n.kind];
  const Icon = meta.icon;
  return (
    <span className="p-kind" style={{ color: meta.color }}>
      <Icon size={12} /> {meta.label}
    </span>
  );
}

/** Conteúdo do nó: resumo, notas do agente e arquivos. Cada variante decide onde mostrar. */
export function NodeFacts({ n }: { n: GraphNode }) {
  const files = new Map(pull.files.map((f) => [f.path, f]));
  return (
    <div className="p-facts">
      <p>{n.summary}</p>
      {n.notes.length > 0 && (
        <ul className="p-notes">
          {n.notes.map((x, i) => (
            <li key={i} style={{ ["--rc" as string]: RISK_META[x.severity].color }}>
              <span className="p-note-sev">{RISK_META[x.severity].label}</span>
              <span>{x.text}{x.path && <code className="p-note-path">{x.path.split("/").pop()}{x.line ? `:${x.line}` : ""}</code>}</span>
            </li>
          ))}
        </ul>
      )}
      <ul className="p-files">
        {n.files.map((nf) => {
          const f = files.get(nf.path);
          return (
            <li key={nf.path}>
              <FileDiff size={13} />
              <span className="p-file-path" title={nf.path}>{nf.path}</span>
              {f ? (
                <span className="p-file-n"><span className="add">+{f.additions}</span>{f.deletions > 0 && <span className="del"> −{f.deletions}</span>}</span>
              ) : (
                <span className="p-file-n muted">contexto</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Lista de todos os arquivos da PR. */
export function AllFiles() {
  return (
    <ul className="p-files p-files-all">
      {pull.files.map((f) => (
        <li key={f.path}>
          <FileDiff size={13} />
          <span className="p-file-path" title={f.path}>{f.path}</span>
          <span className="p-file-n"><span className="add">+{f.additions}</span>{f.deletions > 0 && <span className="del"> −{f.deletions}</span>}</span>
        </li>
      ))}
    </ul>
  );
}

type Verdict = "COMMENT" | "APPROVE" | "REQUEST_CHANGES";
const VERDICTS: { v: Verdict; label: string }[] = [
  { v: "COMMENT", label: "Comentar" },
  { v: "APPROVE", label: "Aprovar" },
  { v: "REQUEST_CHANGES", label: "Pedir alterações" },
];

/** Formulário de envio da review (simulado: não fala com o GitHub). */
export function SubmitForm({ onDone }: { onDone: () => void }) {
  const [verdict, setVerdict] = useState<Verdict>("COMMENT");
  const [text, setText] = useState("");
  const [sent, setSent] = useState(false);
  if (sent) {
    return (
      <div className="p-sent">
        <Check size={22} />
        <b>Review enviada</b>
        <span className="muted small">No app real, ela vai para o GitHub com os comentários pendentes.</span>
        <button className="btn" onClick={onDone}>Fechar</button>
      </div>
    );
  }
  return (
    <form className="p-submit" onSubmit={(e) => { e.preventDefault(); setSent(true); }}>
      <div className="p-seg" role="radiogroup" aria-label="Tipo de review">
        {VERDICTS.map((x) => (
          <button type="button" key={x.v} role="radio" aria-checked={verdict === x.v} className={verdict === x.v ? "on" : ""} onClick={() => setVerdict(x.v)}>
            {x.label}
          </button>
        ))}
      </div>
      <textarea rows={3} placeholder="Resumo da review (opcional)" value={text} onChange={(e) => setText(e.target.value)} />
      <span className="muted small"><MessageSquare size={12} /> 1 comentário na PR · 0 pendentes</span>
      <button className="btn btn-primary p-block" type="submit">Enviar review</button>
    </form>
  );
}

/** Folha que sobe de baixo, com fundo escurecido. Usada pelo envio e pela lista de arquivos. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="p-sheet-wrap" onClick={onClose}>
      <div className="p-sheet" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="p-sheet-head">
          <b>{title}</b>
          <button className="icon-btn" onClick={onClose} aria-label="Fechar"><X size={16} /></button>
        </div>
        <div className="p-sheet-body">{children}</div>
      </div>
    </div>
  );
}
