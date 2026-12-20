/* Variante 2 · Gaveta. Eixo: modelo de interação. O grafo ocupa a tela; resumo, ações e nó moram numa gaveta arrastável. */
import { ArrowLeft, ChevronLeft, ExternalLink, FileDiff, Layers, RefreshCw, Send } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { GraphCanvas } from "../../src/components/GraphCanvas";
import type { Direction } from "../../src/lib/layout";
import { AllFiles, KindTag, NodeFacts, RiskChips, Sheet, SubmitForm, graph, pull, stats } from "./shared";

type Snap = "peek" | "half" | "full";
const PEEK = 132;

export function Gaveta() {
  const [dir, setDir] = useState<Direction>("TB");
  const [selected, setSelected] = useState<string | null>(null);
  const [snap, setSnap] = useState<Snap>("peek");
  const [view, setView] = useState<"pr" | "files">("pr");
  const [submit, setSubmit] = useState(false);
  const [running, setRunning] = useState(false);
  const node = graph.nodes.find((n) => n.id === selected) ?? null;

  // Altura da área: as posições da gaveta dependem dela.
  const root = useRef<HTMLDivElement>(null);
  const [H, setH] = useState(700);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setH(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const heights: Record<Snap, number> = { peek: PEEK, half: Math.round(H * 0.55), full: H - 56 };
  const restY = (s: Snap) => H - heights[s];

  // Arrasto: a gaveta segue o dedo sem transição; ao soltar, vai para a posição mais próxima (ou na direção do gesto rápido).
  const drag = useRef<{ y0: number; t0: number; base: number; moved: boolean } | null>(null);
  const [dragY, setDragY] = useState<number | null>(null);
  const onDown = (e: React.PointerEvent) => {
    drag.current = { y0: e.clientY, t0: performance.now(), base: restY(snap), moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dy = e.clientY - d.y0;
    if (Math.abs(dy) > 4) d.moved = true;
    if (!d.moved) return;
    let y = d.base + dy;
    const min = restY("full");
    if (y < min) y = min - Math.sqrt(min - y) * 2; // resistência além do topo
    setDragY(Math.min(y, H - 72));
  };
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (!d.moved) {
      // Toque simples no puxador: alterna entre fechado e meio.
      setSnap((s) => (s === "peek" ? "half" : "peek"));
      return;
    }
    const y = d.base + (e.clientY - d.y0);
    const v = (e.clientY - d.y0) / Math.max(1, performance.now() - d.t0); // px/ms; positivo = para baixo
    const order: Snap[] = ["full", "half", "peek"];
    let next: Snap;
    if (Math.abs(v) > 0.5) {
      const i = order.indexOf(snap);
      next = order[Math.max(0, Math.min(2, i + (v > 0 ? 1 : -1)))];
    } else {
      next = order.reduce((best, s) => (Math.abs(restY(s) - y) < Math.abs(restY(best) - y) ? s : best), "peek" as Snap);
    }
    setSnap(next);
    setDragY(null);
  };

  useEffect(() => {
    if (!running) return;
    const t = setTimeout(() => setRunning(false), 1800);
    return () => clearTimeout(t);
  }, [running]);

  const pick = (id: string | null) => {
    setSelected(id);
    if (id) setSnap((s) => (s === "peek" ? "half" : s));
  };
  const y = dragY ?? restY(snap);

  return (
    <div className="v2" ref={root}>
      {/* A área do grafo termina onde a gaveta começa (até meia tela), para o nó escolhido não ficar coberto. */}
      <div className="v2-canvas canvas" style={{ bottom: heights[snap === "full" ? "half" : snap] - 16 }}>
        <GraphCanvas
          graph={graph}
          dir={dir}
          onDirChange={setDir}
          selectedId={selected}
          onSelect={pick}
          onOpen={pick}
          stats={stats}
          storageKey="proto-v2"
        />
        {running && <div className="running-chip"><RefreshCw className="spin" size={13} /> Regenerando…</div>}
      </div>

      <div className="v2-top">
        <a className="v2-fab" href="#" aria-label="Voltar para a lista" onClick={(e) => e.preventDefault()}><ArrowLeft size={18} /></a>
      </div>

      <section
        className={`v2-sheet${dragY === null ? " settle" : ""}`}
        style={{ height: heights.full, transform: `translateY(${y - restY("full")}px)`, top: restY("full") }}
        aria-label="Detalhes da PR"
      >
        <div className="v2-grip" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          <span />
        </div>

        {node ? (
          <div className="v2-body" key={node.id}>
            <div className="v2-row">
              <button className="icon-btn" onClick={() => setSelected(null)} aria-label="Voltar ao resumo"><ChevronLeft size={18} /></button>
              <div className="v2-title">
                <KindTag n={node} />
                <b>{node.label}</b>
              </div>
            </div>
            <NodeFacts n={node} />
          </div>
        ) : view === "files" ? (
          <div className="v2-body" key="files">
            <div className="v2-row">
              <button className="icon-btn" onClick={() => setView("pr")} aria-label="Voltar ao resumo"><ChevronLeft size={18} /></button>
              <div className="v2-title"><b>{pull.files.length} arquivos</b></div>
            </div>
            <AllFiles />
          </div>
        ) : (
          <div className="v2-body" key="pr">
            <div className="v2-peek">
              <div className="v2-title">
                <b>{pull.title}</b>
                <span className="muted small">{pull.repo} #{pull.number} · <span className="add">+{pull.additions}</span> <span className="del">−{pull.deletions}</span></span>
              </div>
              <button className="btn btn-primary v2-send" onClick={() => setSubmit(true)}><Send size={14} /> Enviar</button>
            </div>
            <RiskChips />
            <p className="v2-overview">{graph.overview}</p>
            <div className="v2-actions">
              <button className="btn" onClick={() => { setView("files"); setSnap("full"); }}><FileDiff size={14} /> Todos os arquivos</button>
              <a className="btn" href={pull.url} target="_blank" rel="noreferrer"><ExternalLink size={14} /> GitHub</a>
              <button className="btn" onClick={() => setRunning(true)}><RefreshCw size={14} /> Regenerar</button>
              <button className="btn" onClick={() => setRunning(true)}><Layers size={14} /> Fatias</button>
            </div>
            <span className="muted small">{graph.nodes.length} nós · {graph.edges.length} ligações · toque num nó para ver o que mudou</span>
          </div>
        )}
      </section>

      {submit && <Sheet title="Enviar review" onClose={() => setSubmit(false)}><SubmitForm onDone={() => setSubmit(false)} /></Sheet>}
    </div>
  );
}
