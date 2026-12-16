import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock, Plus, Search, X } from "lucide-react";
import { useMemo, useState } from "react";
import { api } from "../lib/api";
import { timeAgo } from "../lib/format";

export function RepoPicker({ initial, onClose }: { initial: string[]; onClose: () => void }) {
  const qc = useQueryClient();
  const repos = useQuery({ queryKey: ["repos"], queryFn: api.repos, staleTime: 5 * 60_000 });
  const [selected, setSelected] = useState<Set<string>>(new Set(initial));
  const [filter, setFilter] = useState("");
  const [manual, setManual] = useState("");

  const save = useMutation({
    mutationFn: () => api.saveSelection([...selected]),
    onSuccess: (saved) => {
      qc.setQueryData(["selection"], saved);
      qc.invalidateQueries({ queryKey: ["pulls"] });
      onClose();
    },
  });

  const list = useMemo(() => {
    const known = new Map((repos.data ?? []).map((r) => [r.fullName, r]));
    // Repositórios escolhidos que a API não listou (digitados à mão) também aparecem.
    for (const name of selected) if (!known.has(name)) known.set(name, { fullName: name, private: false, description: null, pushedAt: null, defaultBranch: "" });
    const f = filter.trim().toLowerCase();
    return [...known.values()]
      .filter((r) => !f || r.fullName.toLowerCase().includes(f) || (r.description ?? "").toLowerCase().includes(f))
      .sort((a, b) => Number(selected.has(b.fullName)) - Number(selected.has(a.fullName)) || (b.pushedAt ?? "").localeCompare(a.pushedAt ?? ""));
  }, [repos.data, selected, filter]);

  const toggle = (name: string) =>
    setSelected((cur) => {
      const next = new Set(cur);
      next.has(name) ? next.delete(name) : next.add(name);
      return next;
    });

  const addManual = () => {
    const name = manual.trim().replace(/^https?:\/\/github\.com\//, "").replace(/\/$/, "");
    if (/^[\w.-]+\/[\w.-]+$/.test(name)) {
      setSelected((cur) => new Set(cur).add(name));
      setManual("");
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
            <input placeholder="Outro repositório: dono/nome" value={manual} onChange={(e) => setManual(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addManual()} />
            <button className="btn" onClick={addManual}><Plus size={14} /> Adicionar</button>
          </div>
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
