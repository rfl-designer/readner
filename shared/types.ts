// Tipos compartilhados entre servidor e interface.

export type NodeKind =
  | "entrypoint" // rota HTTP, comando CLI, cron, tela
  | "middleware"
  | "controller"
  | "request" // validação / DTO / form request
  | "service"
  | "model" // entidade, repositório
  | "database" // migração, schema, query
  | "job" // fila, worker
  | "event" // evento, listener, observer
  | "external" // API de terceiros, e-mail, storage
  | "ui" // componente, view, template
  | "config"
  | "test"
  | "other";

export const NODE_KINDS: NodeKind[] = [
  "entrypoint", "middleware", "controller", "request", "service", "model", "database",
  "job", "event", "external", "ui", "config", "test", "other",
];

export type Risk = "low" | "medium" | "high";

export interface GraphNodeFile {
  path: string;
  /** Intervalos de linhas (lado novo) que importam para este nó. Opcional. */
  focus?: { start: number; end: number }[];
}

export interface ReviewNote {
  severity: Risk;
  text: string;
  path?: string;
  line?: number;
}

export interface GraphNode {
  id: string;
  kind: NodeKind;
  label: string;
  /** Símbolo principal, por exemplo "OrderController@cancel". */
  symbol?: string;
  summary: string;
  /** false = nó de contexto no caminho, sem alterações na PR. */
  changed: boolean;
  files: GraphNodeFile[];
  notes: ReviewNote[];
}

/** "injects": ramo lateral. A origem injeta o destino como dependência de apoio (a seta vai de quem injeta para a dependência). */
export type EdgeKind = "calls" | "dispatches" | "reads" | "writes" | "renders" | "depends" | "injects";

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
  kind: EdgeKind;
}

/**
 * Fatia vertical de uma PR grande: um fluxo de ponta a ponta, com o seu próprio grafo.
 * Um arquivo (e um nó) pode aparecer em mais de uma fatia.
 */
export interface GraphSlice {
  id: string;
  title: string;
  summary: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** true quando o agente não montou o grafo da fatia e o servidor usou um grafo mínimo. */
  failed?: boolean;
}

export interface PrGraph {
  title: string;
  overview: string;
  /** PR sem fatias: o grafo inteiro. Com fatias, estas duas listas ficam vazias. */
  nodes: GraphNode[];
  edges: GraphEdge[];
  slices?: GraphSlice[];
}

export type AnalyzeMode = "auto" | "single" | "sliced";

export interface StoredGraph {
  graph: PrGraph;
  headSha: string;
  model: string;
  createdAt: string;
  usage?: { inputTokens: number; outputTokens: number; turns: number };
}

// ---- GitHub ----

export interface RepoRef {
  fullName: string; // owner/repo
  private: boolean;
  description: string | null;
  pushedAt: string | null;
  defaultBranch: string;
}

export interface RepoListing {
  repos: RepoRef[];
  /** Organizações das quais o usuário faz parte. */
  orgs: string[];
  /** Organizações ou listas que falharam (ex.: SSO não autorizado). */
  warnings: string[];
}

export interface PullSummary {
  repo: string;
  number: number;
  title: string;
  author: string;
  authorAvatar: string;
  draft: boolean;
  headRef: string;
  baseRef: string;
  createdAt: string;
  updatedAt: string;
  url: string;
  labels: { name: string; color: string }[];
  additions: number | null;
  deletions: number | null;
  changedFiles: number | null;
  comments: number | null;
  hasGraph: boolean;
}

export type FileStatus = "added" | "removed" | "modified" | "renamed" | "copied" | "changed" | "unchanged";

export interface PullFile {
  path: string;
  previousPath?: string;
  status: FileStatus;
  additions: number;
  deletions: number;
  /** Ausente em arquivos binários ou grandes demais. */
  patch?: string;
}

export interface ReviewComment {
  id: number;
  path: string;
  line: number | null;
  side: "LEFT" | "RIGHT";
  body: string;
  author: string;
  authorAvatar: string;
  createdAt: string;
  inReplyToId: number | null;
  url: string;
  outdated: boolean;
}

export interface PullDetail {
  repo: string;
  number: number;
  title: string;
  body: string;
  author: string;
  authorAvatar: string;
  draft: boolean;
  state: string;
  headRef: string;
  baseRef: string;
  headSha: string;
  baseSha: string;
  url: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  files: PullFile[];
  comments: ReviewComment[];
  viewer: string;
}

export interface StatusInfo {
  demo: boolean;
  github: { configured: boolean; login?: string; avatar?: string; error?: string };
  anthropic: { configured: boolean; model: string };
}

// ---- Análise (agente) ----

export interface AnalysisEvent {
  at: number;
  type: "info" | "tool" | "thinking" | "error" | "done";
  text: string;
}

export interface AnalysisJob {
  id: string;
  status: "running" | "done" | "error";
  events: AnalysisEvent[];
  graph?: StoredGraph;
  error?: string;
}

// ---- Review ----

export type ReviewEvent = "COMMENT" | "APPROVE" | "REQUEST_CHANGES";

export interface DraftComment {
  id: string;
  path: string;
  line: number;
  side: "LEFT" | "RIGHT";
  body: string;
}

export interface SubmitReviewRequest {
  event: ReviewEvent;
  body: string;
  headSha: string;
  comments: Omit<DraftComment, "id">[];
}

// ---- Agentes externos (MCP) ----

export interface ConnectView {
  id: string;
  clientName: string;
  redirectHost: string;
  /** false quando o retorno não é para a própria máquina. */
  loopback: boolean;
  scopesRequested: string[];
  scopes: { name: string; description: string }[];
  expiresAt: number;
  attemptsLeft: number;
  /** "totp": app autenticador. "terminal": código impresso no terminal do servidor. */
  method: "terminal" | "totp";
}

export interface AgentGrantView {
  id: string;
  clientName: string;
  scopes: string[];
  createdAt: number;
  lastUsedAt: number | null;
  expiresAt: number;
}

export interface AgentAuditEntry {
  t: string;
  ev: string;
  [k: string]: unknown;
}

export interface AgentsInfo {
  grants: AgentGrantView[];
  audit: AgentAuditEntry[];
  mcpUrl: string;
  /** true quando o app autenticador está ativado. */
  mfa: boolean;
}
