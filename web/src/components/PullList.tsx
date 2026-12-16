import { useQuery } from "@tanstack/react-query";
import { CircleDot, FileDiff, GitBranch, MessageSquare, Network, RefreshCw, Search, Settings2 } from "lucide-react";
import { useMemo, useState } from "react";
import type { PullSummary } from "@shared/types";
import { Avatar } from "../App";
import { api } from "../lib/api";
import { plural, timeAgo } from "../lib/format";
import { prHref } from "../lib/router";
import { RepoPicker } from "./RepoPicker";

export function PullList() {
  const selection = useQuery({ queryKey: ["selection"], queryFn: api.selection });
  const pulls = useQuery({
    queryKey: ["pulls"],
    queryFn: api.pulls,
    enabled: selection.isSuccess && selection.data.length > 0,
  });
  const [picker, setPicker] = useState(false);
  const [filter, setFilter] = useState("");
  const [showDrafts, setShowDrafts] = useState(true);

  const groups = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const map = new Map<string, PullSummary[]>();
    for (const r of selection.data ?? []) map.set(r, []);
    for (const p of pulls.data?.pulls ?? []) {
      if (!showDrafts && p.draft) continue;
      if (f && !`${p.title} ${p.author} ${p.headRef} #${p.number}`.toLowerCase().includes(f)) continue;
      map.get(p.repo)?.push(p);
    }
    return [...map.entries()];
  }, [pulls.data, selection.data, filter, showDrafts]);

  const total = pulls.data?.pulls.length ?? 0;

  if (selection.isSuccess && selection.data.length === 0) {
    return (
      <div className="center-screen">
        <div className="card setup">
          <Settings2 size={28} className="accent" />
          <h1>Escolha os repositórios</h1>
          <p className="muted">O Readner mostra as PRs abertas dos repositórios que você escolher. Comece marcando alguns.</p>
          <button className="btn btn-primary" onClick={() => setPicker(true)}>Escolher repositórios</button>
        </div>
        {picker && <RepoPicker initial={[]} onClose={() => setPicker(false)} />}
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Pull requests abertas</h1>
          <p className="muted small">
            {pulls.isSuccess ? `${plural(total, "PR aberta", "PRs abertas")} em ${plural(selection.data?.length ?? 0, "repositório", "repositórios")}` : " "}
          </p>
        </div>
        <div className="toolbar">
          <div className="input-icon">
            <Search size={14} />
            <input placeholder="Filtrar por título, autor ou branch" value={filter} onChange={(e) => setFilter(e.target.value)} />
          </div>
          <label className="check"><input type="checkbox" checked={showDrafts} onChange={(e) => setShowDrafts(e.target.checked)} /> Rascunhos</label>
          <button className="btn" onClick={() => pulls.refetch()} disabled={pulls.isFetching}>
            <RefreshCw size={14} className={pulls.isFetching ? "spin" : ""} /> Atualizar
          </button>
          <button className="btn" onClick={() => setPicker(true)}><Settings2 size={14} /> Repositórios ({selection.data?.length ?? 0})</button>
        </div>
      </div>

      {pulls.isLoading && <p className="muted pad">Buscando PRs…</p>}
      {pulls.isError && <p className="error-text pad">{(pulls.error as Error).message}</p>}
      {pulls.data?.errors.map((e) => (
        <p key={e.repo} className="banner banner-error">Não consegui ler <b>{e.repo}</b>: {e.message}</p>
      ))}

      {groups.map(([repo, list]) => (
        <section key={repo} className="repo-group">
          <h2 className="repo-title">{repo} <span className="muted small">{list.length}</span></h2>
          {list.length === 0 ? (
            <p className="muted small pad-l">{pulls.isSuccess ? "Nenhuma PR aberta." : ""}</p>
          ) : (
            <ul className="pr-list">
              {list.map((p) => <PullRow key={p.number} p={p} />)}
            </ul>
          )}
        </section>
      ))}
      {picker && <RepoPicker initial={selection.data ?? []} onClose={() => setPicker(false)} />}
    </div>
  );
}

function PullRow({ p }: { p: PullSummary }) {
  return (
    <li>
      <a className="pr-row" href={prHref(p.repo, p.number)}>
        <Avatar name={p.author} src={p.authorAvatar} size={28} />
        <div className="pr-main">
          <div className="pr-title">
            <span>{p.title}</span>
            {p.draft && <span className="pill">rascunho</span>}
            {p.labels.map((l) => (
              <span key={l.name} className="label" style={{ borderColor: `#${l.color}`, color: `#${l.color}` }}>{l.name}</span>
            ))}
          </div>
          <div className="pr-meta muted small">
            <span><CircleDot size={12} /> #{p.number}</span>
            <span>{p.author}</span>
            <span><GitBranch size={12} /> {p.headRef} → {p.baseRef}</span>
            <span>atualizada {timeAgo(p.updatedAt)}</span>
          </div>
        </div>
        <div className="pr-stats small">
          {p.changedFiles !== null && <span className="muted"><FileDiff size={12} /> {p.changedFiles}</span>}
          {p.additions !== null && <span className="add">+{p.additions}</span>}
          {p.deletions !== null && <span className="del">−{p.deletions}</span>}
          {!!p.comments && <span className="muted"><MessageSquare size={12} /> {p.comments}</span>}
          {p.hasGraph && <span className="pill pill-ok" title="Já existe um grafo para esta PR"><Network size={11} /> grafo</span>}
        </div>
      </a>
    </li>
  );
}
