import { useMutation, useQuery } from "@tanstack/react-query";
import { Bot, Check, Loader2, ShieldAlert, X } from "lucide-react";
import { useState } from "react";
import { api } from "../lib/api";

/** Página que o navegador abre quando um agente pede para se conectar. Quem decide é você, com o código do terminal. */
export function ConnectPage({ id }: { id: string }) {
  const info = useQuery({ queryKey: ["connect", id], queryFn: () => api.connectInfo(id), retry: false, refetchInterval: false });
  const repos = useQuery({ queryKey: ["selection"], queryFn: api.selection });
  const [code, setCode] = useState("");
  const [scopes, setScopes] = useState<string[] | null>(null);
  const [done, setDone] = useState<"approved" | "denied" | null>(null);

  const chosen = scopes ?? info.data?.scopesRequested ?? [];

  const go = (url: string, kind: "approved" | "denied") => {
    setDone(kind);
    // O agente escuta numa porta local e recebe o resultado por este redirecionamento.
    window.location.assign(url);
  };
  const approve = useMutation({
    mutationFn: () => api.connectApprove(id, code, chosen),
    onSuccess: ({ redirectTo }) => go(redirectTo, "approved"),
  });
  const deny = useMutation({
    mutationFn: () => api.connectDeny(id),
    onSuccess: ({ redirectTo }) => go(redirectTo, "denied"),
  });

  if (info.isLoading) return <div className="center-screen muted"><Loader2 className="spin" size={18} /> Carregando…</div>;
  if (info.isError) {
    return (
      <div className="center-screen">
        <div className="card setup">
          <ShieldAlert size={26} className="error-text" />
          <h1>Pedido não encontrado</h1>
          <p className="error-text">{(info.error as Error).message}</p>
          <p className="muted small">Volte ao agente e peça a conexão de novo.</p>
          <a className="btn" href="#/">Ir para o início</a>
        </div>
      </div>
    );
  }
  const v = info.data!;
  if (done) {
    return (
      <div className="center-screen">
        <div className="card setup">
          {done === "approved" ? <Check size={26} className="ok-text" /> : <X size={26} className="error-text" />}
          <h1>{done === "approved" ? "Conectado" : "Conexão negada"}</h1>
          <p className="muted">{done === "approved" ? "O agente já pode usar o Readner. Você pode fechar esta aba." : "O agente foi avisado."}</p>
          <a className="btn" href="#/">Ir para o início</a>
        </div>
      </div>
    );
  }

  const totp = v.method === "totp";
  const codeOk = totp ? /^\d{3}\s?\d{3}$/.test(code.trim()) : /^[A-Za-z0-9]{4}-?[A-Za-z0-9]{4}$/.test(code.trim());
  const error = (approve.error ?? deny.error) as Error | null;

  return (
    <div className="center-screen">
      <div className="card setup connect">
        <Bot size={28} className="accent" />
        <h1>Um agente quer se conectar ao Readner</h1>
        <p>
          <b className="connect-name">{v.clientName}</b> pediu acesso. Retorno para <code>{v.redirectHost}</code>.
        </p>
        {!v.loopback && (
          <p className="warn-text"><ShieldAlert size={14} /> Este retorno não aponta para a sua máquina. Só aprove se você reconhece o agente.</p>
        )}

        <fieldset className="connect-scopes">
          <legend>Permissões</legend>
          {v.scopes.map((s) => {
            const asked = v.scopesRequested.includes(s.name);
            return (
              <label key={s.name} className="connect-scope">
                <input
                  type="checkbox"
                  checked={chosen.includes(s.name)}
                  onChange={(e) => setScopes(e.target.checked ? [...chosen, s.name] : chosen.filter((x) => x !== s.name))}
                />
                <span>
                  <code>{s.name}</code> · {s.description}
                  {!asked && <span className="muted small"> (o agente não pediu esta)</span>}
                </span>
              </label>
            );
          })}
        </fieldset>

        <p className="muted small">
          O agente só enxerga os repositórios que você selecionou no Readner
          {repos.data ? `: ${repos.data.length ? repos.data.join(", ") : "nenhum ainda"}` : ""}. Ele não posta review nem comenta no GitHub.
        </p>

        <label className="connect-code">
          <span>{totp ? "Código do app autenticador" : "Código de aprovação"}</span>
          <input
            autoFocus
            autoComplete="off"
            spellCheck={false}
            inputMode={totp ? "numeric" : "text"}
            maxLength={totp ? 7 : 9}
            placeholder={totp ? "123 456" : "ABCD-EFGH"}
            value={code}
            onChange={(e) => setCode(totp ? e.target.value.replace(/[^\d\s]/g, "") : e.target.value.toUpperCase())}
            onKeyDown={(e) => e.key === "Enter" && codeOk && chosen.length > 0 && !approve.isPending && approve.mutate()}
          />
        </label>
        <p className="muted small">
          {totp ? (
            <>Abra o app autenticador (Google Authenticator, Authy…) e digite o código de 6 dígitos de <b>Readner</b>. Ele muda a cada 30 segundos e vale uma vez só.</>
          ) : (
            <>O código apareceu no <b>terminal onde o Readner roda</b>. Ele prova que foi você quem iniciou a conexão.</>
          )}{" "}
          Se você não pediu isso, clique em Negar.
          {v.attemptsLeft < 5 && <> Restam {v.attemptsLeft} tentativas.</>}
        </p>

        {error && <p className="error-text">{error.message}</p>}
        <div className="row">
          <button className="btn btn-primary" disabled={!codeOk || chosen.length === 0 || approve.isPending} onClick={() => approve.mutate()}>
            {approve.isPending ? <Loader2 className="spin" size={14} /> : <Check size={14} />} Aprovar
          </button>
          <button className="btn" disabled={deny.isPending || approve.isPending} onClick={() => deny.mutate()}>
            <X size={14} /> Negar
          </button>
        </div>
      </div>
    </div>
  );
}
