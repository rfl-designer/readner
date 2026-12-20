/* Harness do protótipo: mostra uma variante por vez e o seletor (spec em .claude/skills/prototype/PICKER.md). */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import ReactDOM from "react-dom/client";
import "@xyflow/react/dist/style.css";
import "../../src/styles.css";
import "./picker.css";
import "./proto.css";
import { Compacto } from "./Compacto";
import { Fluxo } from "./Fluxo";
import { Gaveta } from "./Gaveta";

const VARIANTS = [
  { name: "Compacto", C: Compacto },
  { name: "Gaveta", C: Gaveta },
  { name: "Fluxo", C: Fluxo },
];

function initial() {
  const v = parseInt(new URLSearchParams(location.search).get("v") ?? "", 10);
  return v >= 1 && v <= VARIANTS.length ? v - 1 : 0;
}

function Harness() {
  const [current, setCurrent] = useState(initial);
  const [mountKey, setMountKey] = useState(0);
  const picker = useRef<HTMLElement>(null);
  const highlight = useRef<HTMLSpanElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);

  const setActive = useCallback((i: number) => {
    if (i < 0 || i >= VARIANTS.length) return;
    setCurrent(i);
    setMountKey((k) => k + 1);
    try {
      const url = new URL(location.href);
      url.searchParams.set("v", String(i + 1));
      history.replaceState(null, "", url);
    } catch {
      // Em página embutida (sandbox), a URL pode não mudar. A troca de variante continua funcionando.
    }
  }, []);

  const moveHighlight = useCallback(() => {
    const el = items.current[current];
    const h = highlight.current;
    if (!el || !h) return;
    h.style.width = `${el.offsetWidth}px`;
    h.style.transform = `translateX(${el.offsetLeft}px)`;
  }, [current]);

  useLayoutEffect(moveHighlight, [moveHighlight]);
  useEffect(() => {
    window.addEventListener("resize", moveHighlight);
    return () => window.removeEventListener("resize", moveHighlight);
  }, [moveHighlight]);
  useEffect(() => {
    // O deslize só liga depois da primeira pintura, para a carga não animar.
    requestAnimationFrame(() => requestAnimationFrame(() => picker.current?.setAttribute("data-ready", "")));
  }, []);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const num = parseInt(e.key, 10);
      if (num >= 1 && num <= VARIANTS.length) setActive(num - 1);
      else if (e.key === "ArrowRight") setActive((current + 1) % VARIANTS.length);
      else if (e.key === "ArrowLeft") setActive((current - 1 + VARIANTS.length) % VARIANTS.length);
      else if (e.key === "r" || e.key === "R") setMountKey((k) => k + 1);
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, [current, setActive]);

  const { C } = VARIANTS[current];
  return (
    <>
      <main className="proto-stage">
        <C key={mountKey} />
      </main>
      {/* As variantes usam o rodapé (gaveta, barra de ações), então o seletor vai para o topo. */}
      <nav className="proto-picker" data-position="top" aria-label="Prototype variants" ref={picker}>
        <span className="proto-picker-highlight" aria-hidden="true" ref={highlight} />
        {VARIANTS.map((v, i) => (
          <button
            key={v.name}
            ref={(el) => { items.current[i] = el; }}
            className="proto-picker-item"
            data-active={i === current ? "" : undefined}
            aria-current={i === current ? "true" : undefined}
            onClick={() => setActive(i)}
          >
            {v.name}
          </button>
        ))}
        <span className="proto-picker-divider" aria-hidden="true" />
        <button className="proto-picker-item proto-picker-replay" aria-label="Replay animation (R)" onClick={() => setMountKey((k) => k + 1)}>↻</button>
      </nav>
    </>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Harness />
  </React.StrictMode>,
);
