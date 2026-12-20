/* Tela de review no celular: o grafo vira uma lista vertical dos passos (o "fluxo"), e o grafo fica numa aba. */
import { ArrowLeft, ChevronDown, CornerDownRight, ExternalLink, FileDiff, Layers, MessageSquare, MoreHorizontal, RefreshCw, Send } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import type { GraphNode, PrGraph, PullDetail, Risk } from "@shared/types";
import { KIND_META, RISK_META } from "../lib/kinds";
import { layoutGraph, type Direction } from "../lib/layout";
import { GraphCanvas, topRisk, type NodeStats } from "./GraphCanvas";

const RISKS: Risk[] = ["high", "medium", "low"];

interface Props {
  pr: PullDetail;
  /** Grafo da fatia ativa (ou da PR inteira). null enquanto não existe grafo. */
  view: PrGraph | null;
  stats: Map<string, NodeStats>;
  counts: Record<Risk, number> | null;
  /** Conteúdo extra do resumo: aviso de fatia que falhou, resumo da PR inteira. */
  overviewExtra?: ReactNode;
  sliceBar?: ReactNode;
  banners?: ReactNode;
  /** Progresso da análise ou estado sem grafo. */
  status?: ReactNode;
  /** Painel do nó e diálogos. Ficam por cima da tela. */
  overlay?: ReactNode;
  running: boolean;
  canAnalyze: boolean;
  sliced: boolean;
  draftCount: number;
  onRegenerate: () => void;
  onToggleSliced: () => void;
  onOpenAll: () => void;
  onOpenNode: (id: string) => void;
  onSubmit: () => void;
  dir: Direction;
  onDirChange: (d: Direction) => void;
  graphKey: string;
  storageKey: string;
}

export function ReviewFlow(p: Props) {
  const { pr, view } = p;
  const [tab, setTab] = useState<"flow" | "graph">("flow");
  const [open, setOpen] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);

  // Ordem do fluxo: de cima para baixo no layout TB, depois da esquerda para a direita.
  const ordered = useMemo(() => {
    if (!view) return [];
    const { positions } = layoutGraph(view, "TB");
    return [...view.nodes].sort((a, b) => {
      const pa = positions.get(a.id)!;
      const pb = positions.get(b.id)!;
      return pa.y - pb.y || pa.x - pb.x;
    });
  }, [view]);

  // Toque num nó do grafo: volta para a lista, com o passo aberto.
  const showStep = (id: string | null) => {
    if (!id) return;
    setOpen(id);
    setTab("flow");
    requestAnimationFrame(() => document.getElementById(`flow-${id}`)?.scrollIntoView({ block: "center" }));
  };
  const act = (f: () => void) => () => {
    setMenu(false);
    f();
  };

  return (
    <div className="flow">
      <div className="flow-scroll">
        <header className="flow-head">
          <div className="flow-nav">
            <a className="icon-btn" href="#/" aria-label="Voltar para a lista"><ArrowLeft size={18} /></a>
            <span className="muted small">{pr.repo} #{pr.number}</span>
            <span className="spacer" />
            <div className="flow-menu-wrap">
              <button className={`icon-btn${menu ? " on" : ""}`} aria-label="Mais ações" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
                <MoreHorizontal size={18} />
              </button>
              {menu && (
                <>
                  <div className="flow-scrim" onClick={() => setMenu(false)} />
                  <div className="flow-menu" role="menu">
                    <a role="menuitem" href={pr.url} target="_blank" rel="noreferrer" onClick={() => setMenu(false)}><ExternalLink size={15} /> Abrir no GitHub</a>
                    <button role="menuitem" disabled={p.running || !p.canAnalyze} onClick={act(p.onRegenerate)}>
                      <RefreshCw size={15} /> {view ? "Regenerar grafo" : "Gerar grafo"}
                    </button>
                    {view && (
                      <button role="menuitem" disabled={p.running || !p.canAnalyze} onClick={act(p.onToggleSliced)}>
                        <Layers size={15} /> {p.sliced ? "Grafo único" : "Dividir em fatias"}
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
          <h1>{pr.title}</h1>
          <span className="muted small">
            {pr.author} · {pr.headRef} → {pr.baseRef} · <span className="add">+{pr.additions}</span> <span className="del">−{pr.deletions}</span>
            {pr.draft && <> · <span className="pill">rascunho</span></>}
          </span>
          {view && <p className="flow-overview">{view.overview}</p>}
          {p.overviewExtra}
          {p.counts && (
            <span className="flow-risks">
              {RISKS.map((r) => p.counts![r] > 0 && (
                <span key={r} style={{ ["--rc" as string]: RISK_META[r].color }}><i />{p.counts![r]} {RISK_META[r].label.toLowerCase()}</span>
              ))}
            </span>
          )}
        </header>

        {p.sliceBar}
        {p.banners}

        {view ? (
          <>
            <div className="flow-tabs" role="tablist">
              <button role="tab" aria-selected={tab === "flow"} className={tab === "flow" ? "on" : ""} onClick={() => setTab("flow")}>
                Fluxo · {ordered.length} {ordered.length === 1 ? "passo" : "passos"}
              </button>
              <button role="tab" aria-selected={tab === "graph"} className={tab === "graph" ? "on" : ""} onClick={() => setTab("graph")}>Grafo</button>
              {p.running && <span className="flow-running muted small"><RefreshCw className="spin" size={12} /> Regenerando…</span>}
            </div>
            {tab === "flow" ? (
              <ol className="flow-list">
                {ordered.map((n) => (
                  <Step
                    key={n.id}
                    n={n}
                    view={view}
                    pr={pr}
                    stats={p.stats.get(n.id)}
                    open={open === n.id}
                    onToggle={() => setOpen((o) => (o === n.id ? null : n.id))}
                    onDiff={() => p.onOpenNode(n.id)}
                  />
                ))}
              </ol>
            ) : (
              <div className="flow-graph canvas">
                <GraphCanvas
                  key={p.graphKey}
                  graph={view}
                  dir={p.dir}
                  onDirChange={p.onDirChange}
                  selectedId={open}
                  onSelect={showStep}
                  onOpen={p.onOpenNode}
                  stats={p.stats}
                  storageKey={p.storageKey}
                />
              </div>
            )}
          </>
        ) : (
          <div className="flow-status">{p.status}</div>
        )}
      </div>

      <footer className="flow-bar">
        <button className="btn" onClick={p.onOpenAll}><FileDiff size={14} /> {pr.files.length} {pr.files.length === 1 ? "arquivo" : "arquivos"}</button>
        <button className="btn btn-primary" onClick={p.onSubmit}><Send size={14} /> Enviar review{p.draftCount > 0 && ` (${p.draftCount})`}</button>
      </footer>

      {p.overlay}
    </div>
  );
}

function Step({ n, view, pr, stats, open, onToggle, onDiff }: {
  n: GraphNode;
  view: PrGraph;
  pr: PullDetail;
  stats?: NodeStats;
  open: boolean;
  onToggle: () => void;
  onDiff: () => void;
}) {
  const meta = KIND_META[n.kind];
  const Icon = meta.icon;
  const risk = topRisk(n);
  const incoming = view.edges.filter((e) => e.target === n.id);
  const label = (id: string) => view.nodes.find((x) => x.id === id)?.label ?? id;
  const files = new Map(pr.files.map((f) => [f.path, f]));
  return (
    <li id={`flow-${n.id}`} className={`flow-step${open ? " open" : ""}${n.changed ? "" : " ctx"}`} style={{ ["--kc" as string]: meta.color }}>
      {incoming.length > 0 && (
        <div className="flow-from">
          {incoming.map((e) => (
            <span key={e.id}><CornerDownRight size={12} /> {label(e.source)}{e.label ? <> · <i>{e.label}</i></> : null}</span>
          ))}
        </div>
      )}
      <button className="flow-card" aria-expanded={open} onClick={onToggle}>
        <span className="flow-card-top">
          <span className="flow-kind"><Icon size={12} /> {meta.label}</span>
          {!n.changed && <span className="pn-tag">contexto</span>}
          <span className="spacer" />
          {!!stats?.comments && <span className="flow-c"><MessageSquare size={11} /> {stats.comments}</span>}
          {risk && <span className="flow-dot" style={{ background: RISK_META[risk].color }} title={`Risco ${RISK_META[risk].label.toLowerCase()}`} />}
        </span>
        <b className="flow-label">{n.label}</b>
        <span className="flow-meta">
          {n.symbol && <code>{n.symbol}</code>}
          {!!stats?.files && <span><span className="add">+{stats.additions}</span>{stats.deletions > 0 && <span className="del"> −{stats.deletions}</span>}</span>}
          <ChevronDown size={14} className="flow-chev" />
        </span>
      </button>
      <div className="flow-more" aria-hidden={!open}>
        <div>
          <div className="flow-more-in">
            {n.summary && <p>{n.summary}</p>}
            {n.notes.length > 0 && (
              <ul className="flow-notes">
                {n.notes.map((x, i) => (
                  <li key={i} style={{ ["--rc" as string]: RISK_META[x.severity].color }}>
                    <span className="flow-note-sev">{RISK_META[x.severity].label}</span>
                    <span>{x.text}{x.path && <code className="flow-note-path">{x.path.split("/").pop()}{x.line ? `:${x.line}` : ""}</code>}</span>
                  </li>
                ))}
              </ul>
            )}
            <ul className="flow-files">
              {n.files.map((nf) => {
                const f = files.get(nf.path);
                return (
                  <li key={nf.path}>
                    <FileDiff size={13} />
                    <span className="flow-file-path" title={nf.path}>{nf.path}</span>
                    {f ? (
                      <span className="flow-file-n"><span className="add">+{f.additions}</span>{f.deletions > 0 && <span className="del"> −{f.deletions}</span>}</span>
                    ) : (
                      <span className="flow-file-n muted">contexto</span>
                    )}
                  </li>
                );
              })}
            </ul>
            {n.files.length > 0 && (
              <button className="btn flow-diff" tabIndex={open ? 0 : -1} onClick={onDiff}>Ver diff e comentar</button>
            )}
          </div>
        </div>
      </div>
    </li>
  );
}
