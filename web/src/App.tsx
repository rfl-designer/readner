import { useQuery } from "@tanstack/react-query";
import { Bot, GitPullRequestArrow } from "lucide-react";
import { useState } from "react";
import { AgentsDialog } from "./components/AgentsDialog";
import { ConnectPage } from "./components/ConnectPage";
import { PullList } from "./components/PullList";
import { ReviewPage } from "./components/ReviewPage";
import { Setup } from "./components/Setup";
import { api } from "./lib/api";
import { useRoute } from "./lib/router";

export function App() {
  const route = useRoute();
  const [agentsOpen, setAgentsOpen] = useState(false);
  const status = useQuery({ queryKey: ["status"], queryFn: api.status });

  if (status.isLoading) return <div className="center-screen muted">Carregando…</div>;
  if (status.isError) {
    return (
      <Setup
        title="Não consegui falar com o servidor"
        problems={[`O servidor não respondeu: ${(status.error as Error).message}. Em desenvolvimento, rode \`npm run dev\`. Num servidor (Forge), veja o log do daemon: se ele reinicia sem parar, a causa costuma estar nas primeiras linhas.`]}
      />
    );
  }
  const s = status.data!;
  if (!s.github.configured || s.github.error) {
    return (
      <Setup
        title="Configure o acesso ao GitHub"
        problems={[s.github.error ? `GitHub recusou o token: ${s.github.error}` : "GITHUB_TOKEN não está definido."]}
      />
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <a href="#/" className="brand">
          <GitPullRequestArrow size={18} />
          <span>Readner</span>
        </a>
        <div className="topbar-right">
          {s.demo && <span className="pill pill-warn" title="Dados fictícios. Nada é enviado ao GitHub nem à Anthropic.">modo demo</span>}
          <button className="btn btn-ghost" title="Agentes conectados (MCP)" onClick={() => setAgentsOpen(true)}>
            <Bot size={15} /> Agentes
          </button>
          <span className="muted small topbar-model" title="Modelo usado pelo agente">{s.anthropic.model}</span>
          {s.github.login && (
            <span className="user">
              <Avatar name={s.github.login} src={s.github.avatar} size={22} />
              {s.github.login}
            </span>
          )}
        </div>
      </header>
      <main className="main">
        {route.name === "home" ? (
          <PullList />
        ) : route.name === "connect" ? (
          <ConnectPage key={route.id} id={route.id} />
        ) : (
          <ReviewPage key={`${route.repo}#${route.number}`} repo={route.repo} number={route.number} anthropicOk={s.anthropic.configured} />
        )}
      </main>
      {agentsOpen && <AgentsDialog onClose={() => setAgentsOpen(false)} />}
    </div>
  );
}

export function Avatar({ name, src, size = 24 }: { name: string; src?: string; size?: number }) {
  if (src) return <img className="avatar" src={src} width={size} height={size} alt="" />;
  const hue = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0);
  return (
    <span className="avatar avatar-fallback" style={{ width: size, height: size, fontSize: size * 0.45, background: `hsl(${hue} 45% 38%)` }}>
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}
