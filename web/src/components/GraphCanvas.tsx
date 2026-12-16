import {
  Background, BaseEdge, Controls, getBezierPath, Handle, MarkerType, MiniMap, Panel, Position, ReactFlow, ReactFlowProvider,
  useReactFlow, type Edge, type EdgeProps, type Node, type NodeProps, type OnNodesChange,
} from "@xyflow/react";
import { ArrowDownUp, ArrowLeftRight, LayoutDashboard, LocateFixed, MessageSquare } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GraphNode, NodeKind, PrGraph, Risk } from "@shared/types";
import { KIND_META, RISK_META } from "../lib/kinds";
import { NODE_H, NODE_W, initialViewport, layoutGraph, routedPath, type Direction, type Pt, type Route } from "../lib/layout";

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

interface RoutedEdgeData extends Record<string, unknown> {
  route?: Route;
  moved: boolean;
  dir: Direction;
  text?: string;
  active: boolean;
}

/** Aresta que segue a rota do dagre (desvia dos nós). Se o usuário moveu um dos nós, vira uma curva simples. */
function RoutedEdge(props: EdgeProps<Edge<RoutedEdgeData>>) {
  const { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, style, data } = props;
  const dir = data?.dir ?? "LR";
  let path: string;
  let lx: number;
  let ly: number;
  if (data?.route && !data.moved && data.route.points.length > 2) {
    path = routedPath(data.route.points, { x: sourceX, y: sourceY }, { x: targetX, y: targetY }, dir);
    const l = data.route.label ?? data.route.points[Math.floor(data.route.points.length / 2)];
    lx = l.x;
    ly = l.y;
  } else {
    [path, lx, ly] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  }
  return (
    <BaseEdge
      path={path}
      markerEnd={markerEnd}
      style={style}
      labelX={lx}
      labelY={ly}
      label={data?.text}
      labelStyle={{ fill: data?.active ? "#e6e9ef" : "#c3cad8", fontSize: 11 }}
      labelBgStyle={{ fill: "#10141c", fillOpacity: 0.95, stroke: data?.active ? "#8b9bff" : "#2c3444", strokeWidth: 1 }}
      labelBgPadding={[6, 3]}
      labelBgBorderRadius={4}
      interactionWidth={14}
    />
  );
}

const nodeTypes = { pr: PrNode };
const edgeTypes = { routed: RoutedEdge };

interface Props {
  graph: PrGraph;
  dir: Direction;
  onDirChange: (d: Direction) => void;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onOpen: (id: string) => void;
  stats: Map<string, NodeStats>;
  /** Chave para guardar as posições que o usuário arrastou. */
  storageKey: string;
}

function Inner({ graph, dir, onDirChange, selectedId, onSelect, onOpen, stats, storageKey }: Props) {
  const layout = useMemo(() => layoutGraph(graph, dir), [graph, dir]);

  // Posições arrastadas pelo usuário, guardadas por PR e por direção.
  const lsKey = `readner:layout:${storageKey}:${dir}`;
  const [custom, setCustom] = useState<Record<string, Pt>>(() => {
    try {
      return JSON.parse(localStorage.getItem(lsKey) ?? "{}") as Record<string, Pt>;
    } catch {
      return {};
    }
  });
  useEffect(() => {
    if (Object.keys(custom).length) localStorage.setItem(lsKey, JSON.stringify(custom));
    else localStorage.removeItem(lsKey);
  }, [lsKey, custom]);
  const positions = useMemo(() => {
    const m = new Map(layout.positions);
    for (const [id, p] of Object.entries(custom)) if (m.has(id)) m.set(id, p);
    return m;
  }, [layout, custom]);
  const rf = useReactFlow();
  const box = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const focusId = hovered ?? selectedId;

  const nodesRef = useRef<PrNodeType[]>([]);
  const onNodesChange: OnNodesChange<PrNodeType> = useCallback((changes) => {
    // Só interessa o movimento: aplica as mudanças e guarda as posições que mudaram.
    const before = nodesRef.current;
    const after = changes.applyTo(before);
    const moved: Record<string, Pt> = {};
    for (const n of after) {
      const old = before.find((b) => b.id === n.id);
      if (old && (old.position.x !== n.position.x || old.position.y !== n.position.y)) {
        moved[n.id] = { x: Math.round(n.position.x), y: Math.round(n.position.y) };
      }
    }
    if (Object.keys(moved).length) setCustom((cur) => ({ ...cur, ...moved }));
  }, []);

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
    rf.setViewport(initialViewport(layout.positions, dir, el.clientWidth, el.clientHeight), { duration: 300 });
  }, [rf, layout, dir]);

  const reorganize = useCallback(() => {
    setCustom({});
    resetView();
  }, [resetView]);

  const nodes: PrNodeType[] = useMemo(() => {
    const neighbors = new Set<string>();
    if (focusId) {
      neighbors.add(focusId);
      for (const e of graph.edges) {
        if (e.source === focusId) neighbors.add(e.target);
        if (e.target === focusId) neighbors.add(e.source);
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
        dim: !!focusId && !neighbors.has(n.id),
      },
    }));
  }, [graph, positions, dir, selectedId, focusId, stats]);
  nodesRef.current = nodes;

  const edges: Edge[] = useMemo(
    () =>
      graph.edges.map((e) => {
        const active = focusId !== null && (e.source === focusId || e.target === focusId);
        const faded = focusId !== null && !active;
        const color = active ? "#8b9bff" : "#6b7690";
        const moved = e.source in custom || e.target in custom;
        return {
          id: e.id,
          source: e.source,
          target: e.target,
          type: "routed",
          animated: active || e.kind === "dispatches",
          zIndex: active ? 10 : 0,
          markerEnd: { type: MarkerType.ArrowClosed, color, width: 18, height: 18 },
          style: {
            stroke: color,
            strokeWidth: active ? 2.4 : 1.7,
            opacity: faded ? 0.22 : 1,
            strokeDasharray: e.kind === "dispatches" ? "6 4" : e.kind === "depends" ? "2 4" : e.kind === "injects" ? "9 3 2 3" : undefined,
          },
          data: { route: layout.routes.get(e.id), moved, dir, text: e.label, active } satisfies RoutedEdgeData,
        };
      }),
    [graph.edges, focusId, layout, custom, dir],
  );

  const kinds = useMemo(() => [...new Set(graph.nodes.map((n) => n.kind))] as NodeKind[], [graph.nodes]);

  return (
    <ReactFlow
      ref={box}
      key={`${dir}:${graph.nodes.length}:${graph.title}`}
      onInit={() => requestAnimationFrame(() => {
        const el = box.current;
        if (el) rf.setViewport(initialViewport(layout.positions, dir, el.clientWidth, el.clientHeight));
      })}
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      onNodesChange={onNodesChange}
      nodeDragThreshold={4}
      onNodeMouseEnter={(_, node) => setHovered(node.id)}
      onNodeMouseLeave={() => setHovered(null)}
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
          <button
            onClick={reorganize}
            disabled={Object.keys(custom).length === 0}
            title={Object.keys(custom).length ? "Reorganizar automaticamente (desfaz as posições que você arrastou)" : "Arraste os nós para organizar o fluxo"}
          >
            <LayoutDashboard size={14} />
          </button>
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
