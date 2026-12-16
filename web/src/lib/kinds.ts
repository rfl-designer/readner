import {
  Box, Circle, Cloud, Cog, Database, FileInput, FlaskConical, LayoutDashboard, Radio, Route as RouteIcon,
  Settings, Shield, Timer, Zap, type LucideIcon,
} from "lucide-react";
import type { NodeKind } from "@shared/types";

export const KIND_META: Record<NodeKind, { label: string; color: string; icon: LucideIcon }> = {
  entrypoint: { label: "Entrada", color: "#f5a524", icon: Zap },
  middleware: { label: "Middleware", color: "#a78bfa", icon: Shield },
  controller: { label: "Controller", color: "#60a5fa", icon: RouteIcon },
  request: { label: "Validação", color: "#22d3ee", icon: FileInput },
  service: { label: "Serviço", color: "#34d399", icon: Cog },
  model: { label: "Modelo", color: "#f472b6", icon: Box },
  database: { label: "Banco", color: "#fb7185", icon: Database },
  job: { label: "Job", color: "#fbbf24", icon: Timer },
  event: { label: "Evento", color: "#c084fc", icon: Radio },
  external: { label: "Externo", color: "#94a3b8", icon: Cloud },
  ui: { label: "Interface", color: "#2dd4bf", icon: LayoutDashboard },
  config: { label: "Config", color: "#a8a29e", icon: Settings },
  test: { label: "Teste", color: "#86efac", icon: FlaskConical },
  other: { label: "Outro", color: "#9ca3af", icon: Circle },
};

export const RISK_META = {
  high: { label: "Alto", color: "#ff6b6b" },
  medium: { label: "Médio", color: "#f5a524" },
  low: { label: "Baixo", color: "#5eb1ff" },
} as const;
