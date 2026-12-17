import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Copy, Loader2, Trash2, X } from "lucide-react";
import { useState } from "react";
import { api } from "../lib/api";

const EVENTS: Record<string, string> = {
  client_registered: "Agente registrado",
  connect_requested: "Pedido de conexão",
  connect_approved: "Conexão aprovada",
  connect_denied: "Conexão negada",
  connect_code_wrong: "Código de aprovação errado",
  connect_locked: "ALERTA: aprovações bloqueadas por tentativas erradas",
  token_issued: "Acesso concedido",
  token_refreshed: "Acesso renovado",
  token_revoked: "Acesso revogado",
  code_reuse: "ALERTA: código de autorização reutilizado",
  refresh_reuse: "ALERTA: token de renovação reutilizado (acesso revogado)",
  tool_call: "Ferramenta usada",
  tool_error: "Ferramenta com erro",
  tool_denied: "Ferramenta negada (falta permissão)",
};

const when = (ms: number | string) => new Date(ms).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "medium" });

export function AgentsDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const info = useQuery({ queryKey: ["agents"], queryFn: api.agents, refetchInterval: 4000 });
  const revoke = useMutation({
    mutationFn: (id: string) => api.revokeAgent(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["agents"] }),
  });
  const [copied, setCopied] = useState(false);
  const url = info.data?.mcpUrl ?? "";
  const command = `claude mcp add --transport http readner ${url}`;

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal modal-wide" role="dialog" aria-label="Agentes conectados">
        <div className="modal-head">
          <h2><Bot size={16} /> Agentes conectados (MCP)</h2>
          <button className="btn btn-ghost" onClick={onClose} aria-label="Fechar"><X size={16} /></button>
        </div>
        <div className="modal-body">
          {info.isLoading && <div className="muted"><Loader2 className="spin" size={14} /> Carregando…</div>}
          {info.data && (
            <>
              <section>
                <h3>Como conectar</h3>
                <p className="muted small">
                  Rode o comando abaixo no agente. Na primeira vez, o agente abre uma página para você aprovar. {info.data.mfa
                    ? "Para aprovar, use o código do seu app autenticador."
                    : "O código de aprovação aparece no terminal onde o Readner roda."}
                </p>
                <p className={info.data.mfa ? "ok-text small" : "muted small"}>
                  {info.data.mfa ? (
                    "Autenticador: ativo."
                  ) : (
                    <>Autenticador: inativo. Para usar o Google Authenticator ou similar, rode <code>npm run mfa -- setup</code> no terminal.</>
                  )}
                </p>
                <div className="codebox">
                  <code>{command}</code>
                  <button
                    className="btn btn-ghost"
                    title="Copiar"
                    onClick={() => {
                      void navigator.clipboard?.writeText(command);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    }}
                  >
                    <Copy size={13} /> {copied ? "Copiado" : "Copiar"}
                  </button>
                </div>
              </section>

              <section>
                <h3>Conexões ativas</h3>
                {info.data.grants.length === 0 && <p className="muted small">Nenhum agente conectado.</p>}
                <ul className="agent-list">
                  {info.data.grants.map((g) => (
                    <li key={g.id} className="agent-row">
                      <div>
                        <b>{g.clientName}</b>
                        <div className="muted small">
                          {g.scopes.join(", ")} · conectado em {when(g.createdAt)} · {g.lastUsedAt ? `último uso ${when(g.lastUsedAt)}` : "ainda sem uso"}
                        </div>
                      </div>
                      <button className="btn" disabled={revoke.isPending} onClick={() => revoke.mutate(g.id)}>
                        <Trash2 size={13} /> Revogar
                      </button>
                    </li>
                  ))}
                </ul>
              </section>

              <section>
                <h3>Registro de atividade</h3>
                <p className="muted small">Mostra o que cada agente fez (ferramenta e PR). Tokens, códigos e conteúdo de PR nunca entram aqui.</p>
                <ul className="audit-list">
                  {info.data.audit.map((e, i) => (
                    <li key={i} className={String(e.ev).includes("reuse") || e.ev === "connect_code_wrong" ? "error-text" : ""}>
                      <span className="muted small mono">{when(e.t)}</span>
                      <span>{EVENTS[e.ev] ?? e.ev}</span>
                      <span className="muted small">{[e.name, e.tool, e.where].filter(Boolean).join(" · ")}</span>
                    </li>
                  ))}
                  {info.data.audit.length === 0 && <li className="muted small">Nada ainda.</li>}
                </ul>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
