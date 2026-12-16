import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Lock, Plus, Search, TriangleAlert, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { RepoRef } from "@shared/types";
import { api } from "../lib/api";
import { timeAgo } from "../lib/format";

export function RepoPicker({ initial, onClose }: { initial: string[]; onClose: () => void }) {
  const qc = useQueryClient();
  const repos = useQuery({ queryKey: ["repos"], queryFn: api.repos, staleTime: 5 * 60_000 });
  const [selected, setSelected] = useState<Set<string>>(new Set(initial));
  const [filter, setFilter] = useState("");
  const [manual, setManual] = useState("");
  const [owner, setOwner] = useState("");
  const [extraRepos, setExtraRepos] = useState<RepoRef[]>([]);
  const [extraOrgs, setExtraOrgs] = useState<string[]>([]);
  const [manualError, setManualError] = useState("");

  const loadOrg = useMutation({
    mutationFn: (org: string) => api.orgRepos(org),
    onSuccess: (r, org) => {
      setManualError(r.repos.length === 0 ? `Nenhum repositório visível em “${org}”. Confira o nome e as permissões do token.` : "");
      setExtraRepos((cur) => [...cur, ...r.repos]);
      setExtraOrgs((cur) => (cur.includes(org) ? cur : [...cur, org]));
      if (r.repos.length > 0) setOwner(org);
      setManual("");
    },
    onError: (e: Error) => setManualError(e.message),
  });

  const save = useMutation({
    mutationFn: () => api.saveSelection([...selected]),
    onSuccess: (saved) => {
      qc.setQueryData(["selection"], saved);
      qc.invalidateQueries({ queryKey: ["pulls"] });
      onClose();
    },
  });

  const list = useMemo(() => {
    const known = new Map([...(repos.data?.repos ?? []), ...extraRepos].map((r) => [r.fullName, r]));
    // Repositórios escolhidos que a API não listou (digitados à mão) também aparecem.
    for (const name of selected) if (!known.has(name)) known.set(name, { fullName: name, private: false, description: null, pushedAt: null, defaultBranch: "" });
    const f = filter.trim().toLowerCase();
    return [...known.values()]
      .filter((r) => !owner || r.fullName.split("/")[0] === owner)
      .filter((r) => !f || r.fullName.toLowerCase().includes(f) || (r.description ?? "").toLowerCase().includes(f))
      .sort((a, b) => Number(selected.has(b.fullName)) - Number(selected.has(a.fullName)) || (b.pushedAt ?? "").localeCompare(a.pushedAt ?? ""));
  }, [repos.data, extraRepos, selected, filter, owner]);

  // Donos disponíveis (conta pessoal e organizações) com a contagem de repositórios.
  const owners = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of [...(repos.data?.repos ?? []), ...extraRepos]) {
      const o = r.fullName.split("/")[0];
      counts.set(o, (counts.get(o) ?? 0) + 1);
    }
    for (const o of [...(repos.data?.orgs ?? []), ...extraOrgs]) if (!counts.has(o)) counts.set(o, 0);
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [repos.data, extraRepos, extraOrgs]);
  const orgSet = useMemo(() => new Set([...(repos.data?.orgs ?? []), ...extraOrgs]), [repos.data, extraOrgs]);

  const toggle = (name: string) =>
    setSelected((cur) => {
      const next = new Set(cur);
      next.has(name) ? next.delete(name) : next.add(name);
      return next;
    });

  const addManual = () => {
    const name = manual.trim().replace(/^https?:\/\/github\.com\//, "").replace(/\/$/, "");
    setManualError("");
    if (/^[\w.-]+\/[\w.-]+$/.test(name)) {
      setSelected((cur) => new Set(cur).add(name));
      setManual("");
    } else if (/^[A-Za-z0-9-]{1,39}$/.test(name)) {
      loadOrg.mutate(name); // sem barra: é o nome de uma organização
    } else {
      setManualError("Use dono/nome para um repositório, ou só o nome de uma organização.");
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label="Escolher repositórios">
        <div className="modal-head">
          <h2>Repositórios</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Fechar"><X size={16} /></button>
        </div>
        <div className="modal-body">
          <div className="input-icon">
            <Search size={14} />
            <input autoFocus placeholder="Filtrar por nome ou descrição" value={filter} onChange={(e) => setFilter(e.target.value)} />
          </div>
          <div className="owner-row">
            <Building2 size={14} className="muted" />
            <select value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Filtrar por dono">
              <option value="">Todos os donos ({owners.reduce((n, [, c]) => n + c, 0)})</option>
              {owners.map(([o, c]) => (
                <option key={o} value={o}>{o}{orgSet.has(o) ? " · organização" : ""} ({c})</option>
              ))}
            </select>
            {(repos.data?.orgs.length ?? 0) > 0 && <span className="muted small">{repos.data!.orgs.length} {repos.data!.orgs.length === 1 ? "organização" : "organizações"}</span>}
          </div>
          {repos.data?.warnings.map((w) => (
            <p key={w} className="banner banner-warn rounded"><TriangleAlert size={14} /> {w}</p>
          ))}
          <div className="repo-list">
            {repos.isLoading && <p className="muted pad">Carregando repositórios…</p>}
            {repos.isError && <p className="error-text pad">{(repos.error as Error).message}</p>}
            {list.map((r) => (
              <label key={r.fullName} className="repo-row">
                <input type="checkbox" checked={selected.has(r.fullName)} onChange={() => toggle(r.fullName)} />
                <span className="repo-name">
                  {r.fullName}
                  {r.private && <Lock size={11} className="muted" />}
                </span>
                <span className="muted small repo-desc">{r.description}</span>
                {r.pushedAt && <span className="muted small nowrap">{timeAgo(r.pushedAt)}</span>}
              </label>
            ))}
            {!repos.isLoading && list.length === 0 && <p className="muted pad">Nenhum repositório encontrado.</p>}
          </div>
          <div className="manual">
            <input placeholder="dono/nome (repositório) ou nome de uma organização" value={manual} onChange={(e) => setManual(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addManual()} />
            <button className="btn" disabled={loadOrg.isPending} onClick={addManual}><Plus size={14} /> {loadOrg.isPending ? "Buscando…" : "Adicionar"}</button>
          </div>
          {manualError && <p className="error-text small">{manualError}</p>}
        </div>
        <div className="modal-foot">
          <span className="muted small">{selected.size} selecionado(s)</span>
          {save.isError && <span className="error-text small">{(save.error as Error).message}</span>}
          <span className="spacer" />
          <button className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>Salvar</button>
        </div>
      </div>
    </div>
  );
}
