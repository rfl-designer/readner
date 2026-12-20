/* Variante 3 · Fluxo. Eixo: layout. No celular, o canvas vira uma lista vertical dos passos; o grafo fica numa aba. */
import { ArrowLeft, ChevronDown, CornerDownRight, ExternalLink, FileDiff, MessageSquare, Send } from "lucide-react";
import { useState } from "react";
import type { GraphNode } from "@shared/types";
import { GraphCanvas } from "../../src/components/GraphCanvas";
import { KIND_META, RISK_META } from "../../src/lib/kinds";
import type { Direction } from "../../src/lib/layout";
import { AllFiles, KindTag, NodeFacts, RiskChips, Sheet, SubmitForm, graph, orderedNodes, pull, stats, topRisk } from "./shared";

const label = (id: string) => graph.nodes.find((n) => n.id === id)?.label ?? id;

function Step({ n, open, onToggle }: { n: GraphNode; open: boolean; onToggle: () => void }) {
  const s = stats.get(n.id)!;
  const risk = topRisk(n);
  const incoming = graph.edges.filter((e) => e.target === n.id);
  return (
    <li id={`v3-${n.id}`} className={`v3-step${open ? " open" : ""}${n.changed ? "" : " ctx"}`} style={{ ["--kc" as string]: KIND_META[n.kind].color }}>
      {incoming.length > 0 && (
        <div className="v3-from">
          {incoming.map((e) => (
            <span key={e.id}><CornerDownRight size={12} /> {label(e.source)}{e.label ? <> · <i>{e.label}</i></> : null}</span>
          ))}
        </div>
      )}
      <button className="v3-card" aria-expanded={open} onClick={onToggle}>
        <span className="v3-card-top">
          <KindTag n={n} />
          {!n.changed && <span className="pn-tag">contexto</span>}
          <span className="spacer" />
          {s.comments > 0 && <span className="v3-c"><MessageSquare size={11} /> {s.comments}</span>}
          {risk && <span className="v3-dot" style={{ background: RISK_META[risk].color }} title={`Risco ${RISK_META[risk].label.toLowerCase()}`} />}
        </span>
        <b className="v3-label">{n.label}</b>
        <span className="v3-meta">
          {n.symbol && <code>{n.symbol}</code>}
          {s.files > 0 && <span><span className="add">+{s.additions}</span>{s.deletions > 0 && <span className="del"> −{s.deletions}</span>}</span>}
          <ChevronDown size={14} className="v3-chev" />
        </span>
      </button>
      <div className="v3-more" aria-hidden={!open}>
        <div><div className="v3-more-in"><NodeFacts n={n} /></div></div>
      </div>
    </li>
  );
}

export function Fluxo() {
  const [tab, setTab] = useState<"flow" | "graph">("flow");
  const [open, setOpen] = useState<string | null>(null);
  const [dir, setDir] = useState<Direction>("TB");
  const [selected, setSelected] = useState<string | null>(null);
  const [sheet, setSheet] = useState<"submit" | "files" | null>(null);

  // Toque num nó do grafo: volta para a lista, com o passo aberto.
  const fromGraph = (id: string | null) => {
    setSelected(id);
    if (!id) return;
    setOpen(id);
    setTab("flow");
    requestAnimationFrame(() => document.getElementById(`v3-${id}`)?.scrollIntoView({ block: "center" }));
  };

  return (
    <div className="v3">
      <div className="v3-scroll">
        <header className="v3-head">
          <div className="v3-nav">
            <a className="icon-btn" href="#" aria-label="Voltar para a lista" onClick={(e) => e.preventDefault()}><ArrowLeft size={18} /></a>
            <span className="muted small">{pull.repo} #{pull.number}</span>
            <span className="spacer" />
            <a className="icon-btn" href={pull.url} target="_blank" rel="noreferrer" aria-label="Abrir no GitHub"><ExternalLink size={16} /></a>
          </div>
          <h1>{pull.title}</h1>
          <span className="muted small">{pull.author} · {pull.headRef} → {pull.baseRef} · <span className="add">+{pull.additions}</span> <span className="del">−{pull.deletions}</span></span>
          <p className="v3-overview">{graph.overview}</p>
          <RiskChips />
        </header>

        <div className="v3-tabs" role="tablist">
          <button role="tab" aria-selected={tab === "flow"} className={tab === "flow" ? "on" : ""} onClick={() => setTab("flow")}>Fluxo · {orderedNodes.length} passos</button>
          <button role="tab" aria-selected={tab === "graph"} className={tab === "graph" ? "on" : ""} onClick={() => setTab("graph")}>Grafo</button>
        </div>

        {tab === "flow" ? (
          <ol className="v3-list">
            {orderedNodes.map((n) => (
              <Step key={n.id} n={n} open={open === n.id} onToggle={() => setOpen((o) => (o === n.id ? null : n.id))} />
            ))}
          </ol>
        ) : (
          <div className="v3-graph canvas">
            <GraphCanvas graph={graph} dir={dir} onDirChange={setDir} selectedId={selected} onSelect={fromGraph} onOpen={fromGraph} stats={stats} storageKey="proto-v3" />
          </div>
        )}
      </div>

      <footer className="v3-bar">
        <button className="btn" onClick={() => setSheet("files")}><FileDiff size={14} /> {pull.files.length} arquivos</button>
        <button className="btn btn-primary" onClick={() => setSheet("submit")}><Send size={14} /> Enviar review</button>
      </footer>

      {sheet === "submit" && <Sheet title="Enviar review" onClose={() => setSheet(null)}><SubmitForm onDone={() => setSheet(null)} /></Sheet>}
      {sheet === "files" && <Sheet title={`${pull.files.length} arquivos`} onClose={() => setSheet(null)}><AllFiles /></Sheet>}
    </div>
  );
}
