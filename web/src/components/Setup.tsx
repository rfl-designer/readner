import { GitPullRequestArrow } from "lucide-react";

export function Setup({ title, problems }: { title: string; problems: string[] }) {
  return (
    <div className="center-screen">
      <div className="card setup">
        <GitPullRequestArrow size={28} className="accent" />
        <h1>{title}</h1>
        {problems.map((p) => (
          <p key={p} className="error-text">{p}</p>
        ))}
        <ol>
          <li>
            Copie <code>.env.example</code> para <code>.env</code>.
          </li>
          <li>
            Crie um token em <b>GitHub → Settings → Developer settings → Personal access tokens</b>. Para repositórios privados, use o escopo <code>repo</code>.
            Em um token fine-grained, dê <i>Pull requests: leitura e escrita</i>, <i>Contents: leitura</i> e <i>Metadata: leitura</i>.
          </li>
          <li>
            Cole o token em <code>GITHUB_TOKEN</code>. Cole sua chave da Anthropic em <code>ANTHROPIC_API_KEY</code>.
          </li>
          <li>
            Reinicie com <code>npm run dev</code>.
          </li>
        </ol>
        <p className="muted small">
          Quer só ver como funciona? Rode <code>npm run demo</code>. O modo demo usa PRs fictícias e não precisa de chaves.
        </p>
      </div>
    </div>
  );
}
