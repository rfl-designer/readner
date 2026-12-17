import type {
  AgentsInfo, AnalysisJob, AnalyzeMode, ConnectView, PullDetail, PullSummary, RepoListing, ReviewComment, StatusInfo, StoredGraph, SubmitReviewRequest,
} from "@shared/types";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: init?.body ? { "Content-Type": "application/json", ...init.headers } : init?.headers,
  });
  if (!res.ok) {
    // Em HTTP/2 (Nginx com SSL) o statusText vem vazio. Sem corpo JSON, a mensagem ficaria em branco.
    let message = res.statusText || `HTTP ${res.status}`;
    if ([502, 503, 504].includes(res.status)) {
      message = `HTTP ${res.status}: o Nginx não achou o servidor Node. Ele caiu ou não subiu. Veja o log do daemon.`;
    }
    try {
      message = ((await res.json()) as { error?: string }).error ?? message;
    } catch {
      /* sem corpo JSON */
    }
    throw new ApiError(res.status, message);
  }
  return (await res.json()) as T;
}

const enc = (repo: string) => repo.split("/").map(encodeURIComponent).join("/");
const body = (v: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(v) });

export const api = {
  status: () => call<StatusInfo>("/api/status"),
  repos: () => call<RepoListing>("/api/repos"),
  orgRepos: (org: string) => call<RepoListing>(`/api/repos?org=${encodeURIComponent(org)}`),
  selection: () => call<{ repos: string[] }>("/api/selection").then((r) => r.repos),
  saveSelection: (repos: string[]) =>
    call<{ repos: string[] }>("/api/selection", { method: "PUT", body: JSON.stringify({ repos }) }).then((r) => r.repos),
  pulls: () => call<{ pulls: PullSummary[]; errors: { repo: string; message: string }[] }>("/api/pulls"),
  pull: (repo: string, n: number) => call<PullDetail>(`/api/pulls/${enc(repo)}/${n}`),
  file: (repo: string, n: number, path: string, ref: string) =>
    call<{ content: string }>(`/api/pulls/${enc(repo)}/${n}/file?path=${encodeURIComponent(path)}&ref=${encodeURIComponent(ref)}`).then(
      (r) => r.content,
    ),
  graph: (repo: string, n: number) => call<{ stored: StoredGraph | null }>(`/api/pulls/${enc(repo)}/${n}/graph`).then((r) => r.stored),
  analyze: (repo: string, n: number, mode: AnalyzeMode = "auto") =>
    call<{ jobId: string }>(`/api/pulls/${enc(repo)}/${n}/analyze`, body({ mode })),
  connectInfo: (id: string) => call<ConnectView>(`/api/connect/${encodeURIComponent(id)}`),
  connectApprove: (id: string, code: string, scopes: string[]) =>
    call<{ redirectTo: string }>(`/api/connect/${encodeURIComponent(id)}/approve`, body({ code, scopes })),
  connectDeny: (id: string) => call<{ redirectTo: string }>(`/api/connect/${encodeURIComponent(id)}/deny`, body({})),
  agents: () => call<AgentsInfo>("/api/agents"),
  revokeAgent: (id: string) => call<{ ok: true }>(`/api/agents/${encodeURIComponent(id)}`, { method: "DELETE" }),
  job: (id: string) => call<AnalysisJob>(`/api/jobs/${id}`),
  review: (repo: string, n: number, req: SubmitReviewRequest) => call<{ url: string }>(`/api/pulls/${enc(repo)}/${n}/review`, body(req)),
  reply: (repo: string, n: number, commentId: number, text: string) =>
    call<ReviewComment>(`/api/pulls/${enc(repo)}/${n}/comments/${commentId}/reply`, body({ body: text })),
};
