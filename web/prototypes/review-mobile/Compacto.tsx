/* Variante 1 · Compacto. Eixo: densidade. A estrutura de hoje, com o cabeçalho numa linha e as ações num menu. */
import { ArrowLeft, ChevronDown, ExternalLink, FileDiff, Layers, MoreHorizontal, RefreshCw, Send, X } from "lucide-react";
import { useEffect, useState } from "react";
import { GraphCanvas } from "../../src/components/GraphCanvas";
import type { Direction } from "../../src/lib/layout";
import { AllFiles, KindTag, NodeFacts, RiskChips, Sheet, SubmitForm, graph, pull, stats } from "./shared";

export function Compacto() {
  const [dir, setDir] = useState<Direction>("TB");
  const [selected, setSelected] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [summary, setSummary] = useState(false);
  const [sheet, setSheet] = useState<"submit" | "files" | null>(null);
  const [running, setRunning] = useState(false);
  const node = graph.nodes.find((n) => n.id === selected) ?? null;

  useEffect(() => {
    if (!running) return;
    const t = setTimeout(() => setRunning(false), 1800);
    return () => clearTimeout(t);
  }, [running]);

  const act = (f: () => void) => () => { setMenu(false); f(); };

  return (
    <div className="v1">
      <header className="v1-head">
        <a className="icon-btn" href="#" aria-label="Voltar para a lista" onClick={(e) => e.preventDefault()}><ArrowLeft size={18} /></a>
        <div className="v1-title">
          <b>{pull.title}</b>
          <span className="muted small">#{pull.number} · {pull.changedFiles} arquivos · <span className="add">+{pull.additions}</span> <span className="del">−{pull.deletions}</span></span>
        </div>
        <button className={`icon-btn v1-more${menu ? " on" : ""}`} aria-label="Mais ações" aria-expanded={menu} onClick={() => setMenu((m) => !m)}><MoreHorizontal size={18} /></button>
        <button className="v1-send" aria-label="Enviar review" onClick={() => setSheet("submit")}><Send size={16} /></button>
        {menu && (
          <>
            <div className="v1-scrim" onClick={() => setMenu(false)} />
            <div className="v1-menu" role="menu">
              <a role="menuitem" href={pull.url} target="_blank" rel="noreferrer" onClick={() => setMenu(false)}><ExternalLink size={15} /> Abrir no GitHub</a>
              <button role="menuitem" onClick={act(() => setSheet("files"))}><FileDiff size={15} /> Todos os arquivos</button>
              <button role="menuitem" onClick={act(() => setRunning(true))}><RefreshCw size={15} /> Regenerar grafo</button>
              <button role="menuitem" onClick={act(() => setRunning(true))}><Layers size={15} /> Dividir em fatias</button>
            </div>
          </>
        )}
      </header>

      <button className="v1-strip" aria-expanded={summary} onClick={() => setSummary((s) => !s)}>
        <span className="v1-strip-label">Resumo</span>
        <RiskChips compact />
        <span className="spacer" />
        <span className="muted small">{graph.nodes.length} nós</span>
        <ChevronDown size={15} className={`v1-chev${summary ? " up" : ""}`} />
      </button>

      <div className="v1-canvas canvas">
        <GraphCanvas
          graph={graph}
          dir={dir}
          onDirChange={setDir}
          selectedId={selected}
          onSelect={setSelected}
          onOpen={setSelected}
          stats={stats}
          storageKey="proto-v1"
        />
        {summary && (
          <div className="v1-summary">
            <p>{graph.overview}</p>
            <RiskChips />
            <span className="muted small">Toque num nó para ver o que mudou.</span>
          </div>
        )}
        {running && <div className="running-chip"><RefreshCw className="spin" size={13} /> Regenerando…</div>}
      </div>

      {node && (
        <aside className="v1-panel" aria-label={node.label}>
          <div className="v1-panel-head">
            <button className="icon-btn" onClick={() => setSelected(null)} aria-label="Voltar ao grafo"><ArrowLeft size={18} /></button>
            <div className="v1-title">
              <KindTag n={node} />
              <b>{node.label}</b>
            </div>
            <button className="icon-btn" onClick={() => setSelected(null)} aria-label="Fechar"><X size={18} /></button>
          </div>
          <div className="v1-panel-body"><NodeFacts n={node} /></div>
        </aside>
      )}

      {sheet === "submit" && <Sheet title="Enviar review" onClose={() => setSheet(null)}><SubmitForm onDone={() => setSheet(null)} /></Sheet>}
      {sheet === "files" && <Sheet title={`${pull.files.length} arquivos`} onClose={() => setSheet(null)}><AllFiles /></Sheet>}
    </div>
  );
}
