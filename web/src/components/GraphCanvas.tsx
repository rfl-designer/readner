import {
  Background, Controls, Handle, MarkerType, MiniMap, Panel, Position, ReactFlow, ReactFlowProvider,
  useReactFlow, type Edge, type Node, type NodeProps,
} from "@xyflow/react";
import { ArrowDownUp, ArrowLeftRight, LocateFixed, MessageSquare } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef } from "react";
import type { GraphNode, NodeKind, PrGraph, Risk } from "@shared/types";
import { KIND_META, RISK_META } from "../lib/kinds";
import { NODE_H, NODE_W, initialViewport, layoutGraph, type Direction } from "../lib/layout";

export interface NodeStats {
  files: number;
  additions: number;
  deletions: number;
  comments: number;
}

interface PrNodeData extends Record<string, unknown> {
  n: GraphNode;
  stats: NodeStats;
  dir: Direction;
  selected: boolean;
  dim: boolean;
}
type PrNodeType = Node<PrNodeData, "pr">;

const RISK_ORDER: Risk[] = ["low", "medium", "high"];
export const topRisk = (n: GraphNode): Risk | null =>
  n.notes.reduce<Risk | null>((m, x) => (!m || RISK_ORDER.indexOf(x.severity) > RISK_ORDER.indexOf(m) ? x.severity : m), null);

const PrNode = memo(function PrNode({ data }: NodeProps<PrNodeType>) {
  const { n, stats, dir, selected, dim } = data;
  const meta = KIND_META[n.kind];
  const Icon = meta.icon;
  const risk = topRisk(n);
  return (
    <div
      className={`pn${selected ? " pn-selected" : ""}${n.changed ? "" : " pn-context"}${dim ? " pn-dim" : ""}`}
      style={{ ["--kc" as string]: meta.color, width: NODE_W, height: NODE_H }}
    >
      <Handle type="target" position={dir === "LR" ? Position.Left : Position.Top} />
      <div className="pn-head">
        <Icon size={13} />
        <span>{meta.label}</span>
        {!n.changed && <span className="pn-tag">contexto</span>}
        <span className="spacer" />
        {stats.comments > 0 && (
          <span className="pn-badge" title={`${stats.comments} comentário(s)`}><MessageSquare size={11} /> {stats.comments}</span>
        )}
        {risk && <span className="pn-risk" style={{ background: RISK_META[risk].color }} title={`Risco ${RISK_META[risk].label.toLowerCase()}`} />}
      </div>
      <div className="pn-title" title={n.label}>{n.label}</div>
      {n.symbol && <div className="pn-symbol" title={n.symbol}>{n.symbol}</div>}
      <div className="pn-foot">
        {stats.files > 0 ? (
          <>
            <span>{stats.files} {stats.files === 1 ? "arquivo" : "arquivos"}</span>
            {stats.additions > 0 && <span className="add">+{stats.additions}</span>}
            {stats.deletions > 0 && <span className="del">−{stats.deletions}</span>}
          </>
        ) : (
          <span>sem mudanças</span>
        )}
      </div>
      <Handle type="source" position={dir === "LR" ? Position.Right : Position.Bottom} />
    </div>
  );
});

const nodeTypes = { pr: PrNode };

interface Props {
  graph: PrGraph;
  dir: Direction;
  onDirChange: (d: Direction) => void;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onOpen: (id: string) => void;
  stats: Map<string, NodeStats>;
}

function Inner({ graph, dir, onDirChange, selectedId, onSelect, onOpen, stats }: Props) {
  const positions = useMemo(() => layoutGraph(graph, dir), [graph, dir]);
  const rf = useReactFlow();
  const box = useRef<HTMLDivElement>(null);

  // Ao selecionar um nó, o painel abre e o canvas encolhe. Centraliza o nó para ele não sumir.
  useEffect(() => {
    if (!selectedId) return;
    const pos = positions.get(selectedId);
    if (!pos) return;
    const t = setTimeout(() => {
      rf.setCenter(pos.x + NODE_W / 2, pos.y + NODE_H / 2, { zoom: Math.max(rf.getZoom(), 0.62), duration: 300 });
    }, 160);
    return () => clearTimeout(t);
  }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps

  const resetView = useCallback(() => {
    const el = box.current;
    if (!el) return;
    rf.setViewport(initialViewport(positions, dir, el.clientWidth, el.clientHeight), { duration: 300 });
  }, [rf, positions, dir]);

  const nodes: PrNodeType[] = useMemo(() => {
    const neighbors = new Set<string>();
    if (selectedId) {
      neighbors.add(selectedId);
      for (const e of graph.edges) {
        if (e.source === selectedId) neighbors.add(e.target);
        if (e.target === selectedId) neighbors.add(e.source);
      }
    }
    return graph.nodes.map((n) => ({
      id: n.id,
      type: "pr" as const,
      position: positions.get(n.id) ?? { x: 0, y: 0 },
      width: NODE_W,
      height: NODE_H,
      data: {
        n,
        dir,
        stats: stats.get(n.id) ?? { files: 0, additions: 0, deletions: 0, comments: 0 },
        selected: n.id === selectedId,
        dim: !!selectedId && !neighbors.has(n.id),
      },
    }));
  }, [graph, positions, dir, selectedId, stats]);

  const edges: Edge[] = useMemo(
    () =>
      graph.edges.map((e) => {
        const active = selectedId !== null && (e.source === selectedId || e.target === selectedId);
        const faded = selectedId !== null && !active;
        const color = active ? "#8b9bff" : "#586174";
        return {
          id: e.id,
          source: e.source,
          target: e.target,
          type: "smoothstep",
          label: e.label,
          animated: active || e.kind === "dispatches",
          markerEnd: { type: MarkerType.ArrowClosed, color, width: 16, height: 16 },
          style: {
            stroke: color,
            strokeWidth: active ? 2 : 1.4,
            opacity: faded ? 0.25 : 1,
            strokeDasharray: e.kind === "dispatches" ? "6 4" : e.kind === "depends" ? "2 4" : undefined,
          },
          labelStyle: { fill: "#c3cad8", fontSize: 11 },
          labelBgStyle: { fill: "#10141c", fillOpacity: 0.92 },
          labelBgPadding: [6, 3] as [number, number],
          labelBgBorderRadius: 4,
        };
      }),
    [graph.edges, selectedId],
  );

  const kinds = useMemo(() => [...new Set(graph.nodes.map((n) => n.kind))] as NodeKind[], [graph.nodes]);

  return (
    <ReactFlow
      ref={box}
      key={`${dir}:${graph.nodes.length}:${graph.title}`}
      onInit={() => requestAnimationFrame(() => {
        const el = box.current;
        if (el) rf.setViewport(initialViewport(positions, dir, el.clientWidth, el.clientHeight));
      })}
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      minZoom={0.15}
      maxZoom={1.8}
      nodesConnectable={false}
      nodesDraggable
      elementsSelectable
      deleteKeyCode={null}
      onNodeClick={(_, node) => onSelect(node.id)}
      onNodeDoubleClick={(_, node) => onOpen(node.id)}
      onPaneClick={() => onSelect(null)}
      proOptions={{ hideAttribution: true }}
    >
      <Background gap={22} size={1} color="#262c38" />
      <Controls showInteractive={false} position="bottom-left" />
      <MiniMap pannable zoomable position="bottom-right" nodeColor={(n) => KIND_META[(n.data as PrNodeData).n.kind].color} maskColor="rgba(10,12,18,0.7)" />
      <Panel position="top-right">
        <div className="seg" role="group" aria-label="Direção do grafo">
          <button className={dir === "LR" ? "on" : ""} onClick={() => onDirChange("LR")} title="Da esquerda para a direita"><ArrowLeftRight size={14} /></button>
          <button className={dir === "TB" ? "on" : ""} onClick={() => onDirChange("TB")} title="De cima para baixo"><ArrowDownUp size={14} /></button>
          <button onClick={resetView} title="Voltar ao início do fluxo"><LocateFixed size={14} /></button>
        </div>
      </Panel>
      <Panel position="bottom-center">
        <div className="legend">
          {kinds.map((k) => {
            const m = KIND_META[k];
            return (
              <span key={k} className="legend-item"><i style={{ background: m.color }} />{m.label}</span>
            );
          })}
        </div>
      </Panel>
    </ReactFlow>
  );
}

export function GraphCanvas(props: Props) {
  return (
    <ReactFlowProvider>
      <Inner {...props} />
    </ReactFlowProvider>
  );
}
