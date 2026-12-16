import { Layers, TriangleAlert } from "lucide-react";
import type { GraphSlice, PullFile, Risk } from "@shared/types";
import { RISK_META } from "../lib/kinds";

const ORDER: Risk[] = ["high", "medium", "low"];

export interface SliceInfo {
  files: number;
  risk: Risk | null;
}

/** Arquivos do diff que a fatia cobre e o maior risco entre as notas dela. */
export function sliceInfo(slice: GraphSlice, diff: PullFile[]): SliceInfo {
  const inDiff = new Set(diff.map((f) => f.path));
  const paths = new Set(slice.nodes.flatMap((n) => n.files.map((f) => f.path)).filter((p) => inDiff.has(p)));
  const found = new Set(slice.nodes.flatMap((n) => n.notes.map((x) => x.severity)));
  return { files: paths.size, risk: ORDER.find((r) => found.has(r)) ?? null };
}

export function SliceBar({
  slices, activeId, diff, onSelect,
}: {
  slices: GraphSlice[];
  activeId: string;
  diff: PullFile[];
  onSelect: (id: string) => void;
}) {
  return (
    <div className="slicebar" role="tablist" aria-label="Fatias da PR">
      <span className="slicebar-label"><Layers size={13} /> Fatias</span>
      {slices.map((s, i) => {
        const info = sliceInfo(s, diff);
        const on = s.id === activeId;
        return (
          <button
            key={s.id}
            role="tab"
            aria-selected={on}
            className={`slice-chip${on ? " on" : ""}`}
            onClick={() => onSelect(s.id)}
            title={s.summary}
          >
            <span className="slice-n">{i + 1}</span>
            <span className="slice-title">{s.title}</span>
            <span className="muted small">{info.files} arq.</span>
            {s.failed && <span title="O agente não montou o grafo desta fatia"><TriangleAlert size={12} className="warn-text" /></span>}
            {info.risk && <span className="risk-dot" style={{ background: RISK_META[info.risk].color }} title={`Risco ${RISK_META[info.risk].label.toLowerCase()}`} />}
          </button>
        );
      })}
    </div>
  );
}
