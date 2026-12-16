import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ChevronDown, ChevronUp, ExternalLink, FileDiff, GitBranch, Loader2, Network, RefreshCw, Send, Sparkles, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AnalysisJob, PullDetail } from "@shared/types";
import { Avatar } from "../App";
import { api } from "../lib/api";
import { DraftsProvider, useDrafts } from "../lib/drafts";
import { RISK_META } from "../lib/kinds";
import type { Direction } from "../lib/layout";
import { GraphCanvas, type NodeStats } from "./GraphCanvas";
import { NodePanel, type PanelTarget } from "./NodePanel";
import { SubmitReviewDialog } from "./SubmitReviewDialog";

const ALL = "__all__";

export function ReviewPage(props: { repo: string; number: number; anthropicOk: boolean }) {
  return (
    <DraftsProvider repo={props.repo} number={props.number}>
      <ReviewInner {...props} />
    </DraftsProvider>
  );
}

function ReviewInner({ repo, number, anthropicOk }: { repo: string; number: number; anthropicOk: boolean }) {
  const qc = useQueryClient();
  const { drafts } = useDrafts();
  const pr = useQuery({ queryKey: ["pr", repo, number], queryFn: () => api.pull(repo, number) });
  const stored = useQuery({ queryKey: ["graph", repo, number], queryFn: () => api.graph(repo, number) });

  const [jobId, setJobId] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const job = useQuery({
    queryKey: ["job", jobId],
    queryFn: () => api.job(jobId!),
    enabled: !!jobId,
    refetchInterval: (q) => (q.state.data?.status === "running" || !q.state.data ? 900 : false),
    staleTime: 0,
  });

  const analyze = useMutation({
    mutationFn: () => api.analyze(repo, number),
    onSuccess: ({ jobId }) => {
      setStartError(null);
      setJobId(jobId);
    },
    onError: (e: Error) => setStartError(e.message),
  });

  // Ao selecionar a PR, o agente entra em ação sozinho se ainda não existe grafo.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (autoStarted.current || !stored.isSuccess || !pr.isSuccess) return;
    if (stored.data === null && anthropicOk) {
      autoStarted.current = true;
      analyze.mutate();
    }
  }, [stored.isSuccess, stored.data, pr.isSuccess, anthropicOk]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const j = job.data;
    if (j?.status === "done" && j.graph) {
      qc.setQueryData(["graph", repo, number], j.graph);
      qc.invalidateQueries({ queryKey: ["pulls"] });
    }
  }, [job.data?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const running = analyze.isPending || (!!jobId && (!job.data || job.data.status === "running"));
  const jobError = job.data?.status === "error" ? job.data.error : null;
  const graph = stored.data?.graph ?? null;
  const stale = !!graph && !!pr.data && stored.data!.headSha !== pr.data.headSha;

  const [selected, setSelected] = useState<string | null>(null);
  const [maximized, setMaximized] = useState(false);
  const [dir, setDir] = useState<Direction>("LR");
  const [width, setWidth] = useState(() => Number(localStorage.getItem("readner:panel-w")) || 620);
  const [dialog, setDialog] = useState(false);
  const [sentUrl, setSentUrl] = useState<string | null>(null);
  const [overviewOpen, setOverviewOpen] = useState(true);

  useEffect(() => localStorage.setItem("readner:panel-w", String(width)), [width]);
  useEffect(() => {
    if (selected) setOverviewOpen(false);
  }, [selected]);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (e.key === "Escape" && tag !== "TEXTAREA" && tag !== "INPUT") {
        if (maximized) setMaximized(false);
        else setSelected(null);
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [maximized]);

  const stats = useMemo(() => {
    const m = new Map<string, NodeStats>();
    if (!graph || !pr.data) return m;
    const files = new Map(pr.data.files.map((f) => [f.path, f]));
    for (const n of graph.nodes) {
      let additions = 0, deletions = 0, comments = 0, count = 0;
      for (const nf of n.files) {
        const f = files.get(nf.path);
        if (f) {
          count++;
          additions += f.additions;
          deletions += f.deletions;
        }
        comments += pr.data.comments.filter((c) => c.path === nf.path && !c.inReplyToId).length;
        comments += drafts.filter((d) => d.path === nf.path).length;
      }
      m.set(n.id, { files: count, additions, deletions, comments });
    }
    return m;
  }, [graph, pr.data, drafts]);

  const target: PanelTarget | null = useMemo(() => {
    if (!selected || !pr.data) return null;
    if (selected === ALL) return { title: "Todos os arquivos", subtitle: `${pr.data.files.length} no diff`, files: pr.data.files.map((f) => f.path) };
    const n = graph?.nodes.find((x) => x.id === selected);
    return n ? { title: n.label, subtitle: n.symbol, node: n, files: n.files.map((f) => f.path) } : null;
  }, [selected, graph, pr.data]);

  if (pr.isLoading) return <div className="center-screen muted"><Loader2 className="spin" size={18} /> Carregando PR…</div>;
  if (pr.isError) {
    return (
      <div className="center-screen">
        <div className="card setup">
          <h1>Não consegui abrir a PR</h1>
          <p className="error-text">{(pr.error as Error).message}</p>
          <a className="btn" href="#/"><ArrowLeft size={14} /> Voltar</a>
        </div>
      </div>
    );
  }
  const p = pr.data!;
  const counts = graph ? riskCounts(graph.nodes.flatMap((n) => n.notes.map((x) => x.severity))) : null;

  return (
    <div className="review">
      <div className="review-head">
        <a href="#/" className="btn btn-ghost" title="Voltar para a lista"><ArrowLeft size={14} /></a>
        <Avatar name={p.author} src={p.authorAvatar} size={30} />
        <div className="review-title">
          <h1>{p.title} <span className="muted">#{p.number}</span></h1>
          <div className="muted small review-meta">
            <span>{p.repo}</span>
            <span>{p.author}</span>
            <span><GitBranch size={12} /> {p.headRef} → {p.baseRef}</span>
            <span><FileDiff size={12} /> {p.changedFiles}</span>
            <span className="add">+{p.additions}</span>
            <span className="del">−{p.deletions}</span>
            {p.draft && <span className="pill">rascunho</span>}
          </div>
        </div>
        <div className="review-actions">
          <a className="btn" href={p.url} target="_blank" rel="noreferrer"><ExternalLink size={14} /> GitHub</a>
          <button className={`btn${selected === ALL ? " btn-on" : ""}`} onClick={() => setSelected(selected === ALL ? null : ALL)}><FileDiff size={14} /> Todos os arquivos</button>
          <button className="btn" disabled={running || !anthropicOk} onClick={() => analyze.mutate()} title="Roda o agente de novo. Usa a API da Anthropic.">
            <RefreshCw size={14} className={running ? "spin" : ""} /> {graph ? "Regenerar grafo" : "Gerar grafo"}
          </button>
          <button className="btn btn-primary" onClick={() => setDialog(true)}><Send size={14} /> Enviar review{drafts.length > 0 && ` (${drafts.length})`}</button>
        </div>
      </div>

      {sentUrl && (
        <div className="banner banner-ok">
          Review enviada. <a href={sentUrl} target="_blank" rel="noreferrer">Ver no GitHub</a>
          <button className="link" onClick={() => setSentUrl(null)}>fechar</button>
        </div>
      )}
      {stale && (
        <div className="banner banner-warn">
          <TriangleAlert size={14} /> A PR recebeu commits depois da análise. O grafo pode estar desatualizado.
          <button className="link" disabled={running} onClick={() => analyze.mutate()}>Regenerar</button>
        </div>
      )}
      {!anthropicOk && !graph && (
        <div className="banner banner-warn"><TriangleAlert size={14} /> ANTHROPIC_API_KEY não está configurada, então o agente não roda. Você ainda pode revisar em “Todos os arquivos”.</div>
      )}

      <div className="review-body">
        <div className="canvas">
          {graph && (
            <GraphCanvas
              graph={graph}
              dir={dir}
              onDirChange={setDir}
              selectedId={selected === ALL ? null : selected}
              onSelect={(id) => (id === null ? selected !== ALL && setSelected(null) : setSelected(id))}
              onOpen={(id) => {
                setSelected(id);
                setMaximized(true);
              }}
              stats={stats}
              storageKey={`${repo}#${number}@${stored.data!.createdAt}`}
            />
          )}

          {graph && (
            <div className="overview">
              <button className="overview-head" onClick={() => setOverviewOpen((o) => !o)}>
                <Network size={14} />
                <b>{graph.title || "Resumo"}</b>
                <span className="spacer" />
                {overviewOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>
              {overviewOpen && (
                <div className="overview-body">
                  <p>{graph.overview}</p>
                  <div className="overview-foot small muted">
                    <span>{graph.nodes.length} nós · {graph.edges.length} ligações</span>
                    {counts && (["high", "medium", "low"] as const).map((r) => counts[r] > 0 && (
                      <span key={r} style={{ color: RISK_META[r].color }}>{counts[r]} {RISK_META[r].label.toLowerCase()}</span>
                    ))}
                    <span title={stored.data!.model}>{stored.data!.model}</span>
                  </div>
                  <p className="muted small">Clique em um nó para ver o diff. Clique duas vezes para abrir em tela cheia.</p>
                </div>
              )}
            </div>
          )}

          {!graph && (running || jobError || startError) && (
            <Progress job={job.data} running={running} error={jobError ?? startError} onRetry={() => analyze.mutate()} />
          )}
          {!graph && !running && !jobError && !startError && !stored.isLoading && (
            <div className="empty-canvas">
              <Sparkles size={26} className="accent" />
              <h2>Sem grafo ainda</h2>
              <p className="muted">O agente lê o diff e monta o caminho da execução. Você pode revisar os arquivos sem esperar.</p>
              <div className="row">
                <button className="btn btn-primary" disabled={!anthropicOk} onClick={() => analyze.mutate()}>Gerar grafo</button>
                <button className="btn" onClick={() => setSelected(ALL)}>Ver todos os arquivos</button>
              </div>
            </div>
          )}
          {graph && running && <div className="running-chip"><Loader2 className="spin" size={13} /> Regenerando…</div>}
        </div>

        {target && (
          <NodePanel pr={p} target={target} maximized={maximized} onToggleMax={() => setMaximized((m) => !m)} onClose={() => { setSelected(null); setMaximized(false); }} width={width} onResize={setWidth} />
        )}
      </div>

      {dialog && (
        <SubmitReviewDialog
          pr={p as PullDetail}
          onClose={() => setDialog(false)}
          onSent={(url) => {
            setDialog(false);
            setSentUrl(url);
          }}
        />
      )}
    </div>
  );
}

function riskCounts(list: ("low" | "medium" | "high")[]) {
  return list.reduce((m, r) => ({ ...m, [r]: m[r] + 1 }), { low: 0, medium: 0, high: 0 });
}

function Progress({ job, running, error, onRetry }: { job?: AnalysisJob; running: boolean; error: string | null; onRetry: () => void }) {
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setSecs((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [running]);
  const events = (job?.events ?? []).slice(-7);
  return (
    <div className="progress card">
      {running ? (
        <>
          <div className="progress-head"><Loader2 className="spin accent" size={18} /><b>O agente está lendo a PR</b><span className="muted small">{secs}s</span></div>
          <p className="muted small">Ele lê o diff, abre arquivos de contexto quando precisa e monta o grafo. Costuma levar de 30 segundos a alguns minutos.</p>
        </>
      ) : (
        <>
          <div className="progress-head"><TriangleAlert className="error-text" size={18} /><b>A análise falhou</b></div>
          <p className="error-text">{error}</p>
          <div className="row">
            <button className="btn btn-primary" onClick={onRetry}>Tentar de novo</button>
          </div>
        </>
      )}
      {events.length > 0 && (
        <ul className="events">
          {events.map((e, i) => (
            <li key={i} className={`ev ev-${e.type}`}>
              <span className="muted small mono">{(e.at / 1000).toFixed(1)}s</span>
              <span>{e.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
