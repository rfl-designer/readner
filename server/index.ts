import express, { type NextFunction, type Request, type Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { AnalyzeMode, StatusInfo, PullSummary } from "../shared/types.js";
import { analyzePull } from "./agent/analyze.js";
import { config, remote } from "./config.js";
import { DemoProvider } from "./demo/index.js";
import { GitHubProvider } from "./github.js";
import { RawGraphSchema, normalizeGraph } from "./graph.js";
import { getJob, startJob } from "./jobs.js";
import { HttpError, type PullProvider } from "./provider.js";
import { shouldSlice, type SliceThreshold } from "./slices.js";
import { mountMcp } from "./mcp/index.js";
import { uiAuth } from "./uiAuth.js";
import { dataRoot, getGraph, getSelection, graphIndex, graphKey, isRepoName, saveGraph, setSelection } from "./store.js";

const demoProvider = config.demo ? new DemoProvider() : null;
const provider: PullProvider | null = demoProvider ?? (config.githubToken ? new GitHubProvider(config.githubToken) : null);

// Exposto na internet sem login, qualquer um usaria o seu token do GitHub e a sua chave da Anthropic. Por isso o servidor não sobe assim.
if (remote) {
  if (config.uiPassword.length < 16) {
    console.error("READNER_PUBLIC_URL aponta para fora desta máquina. Defina READNER_UI_PASSWORD com pelo menos 16 caracteres (e, se quiser, READNER_UI_USER).");
    process.exit(1);
  }
  if (!config.publicUrl.startsWith("https://")) {
    console.error("READNER_PUBLIC_URL precisa usar https:// quando o Readner fica exposto.");
    process.exit(1);
  }
}

const app = express();
app.disable("x-powered-by");
// Atrás do Nginx do Forge, o IP real vem em X-Forwarded-For. Sem isso, todo mundo teria o IP 127.0.0.1 nos limites de taxa.
if (remote) app.set("trust proxy", 1);
if (remote) {
  app.use((_req, res, next) => {
    res.setHeader("Strict-Transport-Security", "max-age=31536000");
    next();
  });
  app.use(uiAuth(config.uiUser, config.uiPassword));
}
app.use(express.json({ limit: "1mb" }));

// O servidor guarda tokens e escreve no GitHub. Só aceita escrita vinda de páginas locais ou do domínio configurado.
const originHosts = new Set(["localhost", "127.0.0.1", "[::1]", "::1", ...(config.publicUrl ? [new URL(config.publicUrl).hostname] : [])]);
app.use((req, res, next) => {
  if (req.method === "GET" || req.method === "HEAD") return next();
  const origin = req.headers.origin;
  if (origin) {
    let host = "";
    try {
      host = new URL(origin).hostname;
    } catch {
      /* origem inválida */
    }
    if (![...originHosts].includes(host)) {
      return res.status(403).json({ error: "Origem não permitida." });
    }
  }
  next();
});

// MCP: um agente externo faz login (OAuth 2.1 + PKCE, com aprovação sua) e envia grafos.
// O mountMcp também barra Host de fora (DNS rebinding) em todas as rotas abaixo.
const issuerUrl = new URL(config.publicUrl || `http://127.0.0.1:${config.port}`);
mountMcp(app, {
  issuerUrl,
  dir: path.join(dataRoot(), "auth"),
  deps: { provider, getSelection, getGraph, saveGraph },
  allowedHosts: [...config.allowedHosts, issuerUrl.hostname],
  allowedRedirects: config.mcpRedirects,
  requireTotp: remote,
});

function need(): PullProvider {
  if (!provider) throw new HttpError(412, "GITHUB_TOKEN não configurado. Veja o arquivo .env.example.");
  return provider;
}

const repoOf = (req: Request) => {
  const repo = `${req.params.owner}/${req.params.repo}`;
  if (!isRepoName(repo)) throw new HttpError(400, "Repositório inválido.");
  return repo;
};
const numberOf = (req: Request) => {
  const n = Number(req.params.number);
  if (!Number.isInteger(n) || n < 1) throw new HttpError(400, "Número de PR inválido.");
  return n;
};

// ---------- status e configuração ----------

app.get("/api/status", async (_req, res) => {
  const info: StatusInfo = {
    demo: config.demo,
    github: { configured: !!provider },
    anthropic: { configured: config.demo || !!config.anthropicKey, model: config.model },
  };
  if (provider) {
    try {
      const v = await provider.viewer();
      info.github.login = v.login;
      info.github.avatar = v.avatar;
    } catch (e) {
      info.github.error = (e as Error).message;
    }
  }
  res.json(info);
});

app.get("/api/repos", async (req, res) => {
  const org = req.query.org;
  if (typeof org === "string" && org) {
    // Organização digitada à mão: lista só ela.
    if (!/^[A-Za-z0-9-]{1,39}$/.test(org)) throw new HttpError(400, "Nome de organização inválido.");
    return res.json({ repos: await need().listOrgRepos(org), orgs: [org], warnings: [] });
  }
  res.json(await need().listRepos());
});

app.get("/api/selection", async (_req, res) => {
  res.json({ repos: await getSelection() });
});

app.put("/api/selection", async (req, res) => {
  const body = z.object({ repos: z.array(z.string()).max(200) }).safeParse(req.body);
  if (!body.success) throw new HttpError(400, "Corpo inválido.");
  res.json({ repos: await setSelection(body.data.repos) });
});

// ---------- PRs ----------

app.get("/api/pulls", async (_req, res) => {
  const p = need();
  const repos = await getSelection();
  const index = await graphIndex();
  const results = await Promise.allSettled(repos.map((r) => p.listOpenPulls(r)));
  const pulls: PullSummary[] = [];
  const errors: { repo: string; message: string }[] = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") {
      for (const pr of r.value) pulls.push({ ...pr, hasGraph: index.has(graphKey(pr.repo, pr.number)) });
    } else {
      errors.push({ repo: repos[i], message: r.reason instanceof Error ? r.reason.message : String(r.reason) });
    }
  });
  pulls.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  res.json({ pulls, errors });
});

app.get("/api/pulls/:owner/:repo/:number", async (req, res) => {
  res.json(await need().getPull(repoOf(req), numberOf(req)));
});

app.get("/api/pulls/:owner/:repo/:number/file", async (req, res) => {
  const repo = repoOf(req);
  const filePath = String(req.query.path ?? "");
  const ref = String(req.query.ref ?? "");
  if (!filePath || filePath.split("/").includes("..") || !/^[\w./-]{1,200}$/.test(ref)) {
    throw new HttpError(400, "Parâmetros inválidos.");
  }
  const content = await need().getFile(repo, filePath.replace(/^\/+/, ""), ref);
  if (content === null) throw new HttpError(404, "Arquivo não encontrado.");
  res.json({ content });
});

// ---------- grafo (agente) ----------

app.get("/api/pulls/:owner/:repo/:number/graph", async (req, res) => {
  res.json({ stored: await getGraph(repoOf(req), numberOf(req)) });
});

app.post("/api/pulls/:owner/:repo/:number/analyze", async (req, res) => {
  const p = need();
  const repo = repoOf(req);
  const number = numberOf(req);
  if (!config.demo && !config.anthropicKey) {
    throw new HttpError(412, "ANTHROPIC_API_KEY não configurada. Veja o arquivo .env.example.");
  }

  const body = z.object({ mode: z.enum(["auto", "single", "sliced"]).default("auto") }).safeParse(req.body ?? {});
  if (!body.success) throw new HttpError(400, "Modo de análise inválido.");
  const mode = body.data.mode;
  const sliceThreshold = { files: config.sliceFiles, lines: config.sliceLines };

  const job = startJob(`${repo}#${number}`, async (emit) => {
    emit("info", "Baixando o diff da PR");
    const pr = await p.getPull(repo, number);
    if (pr.files.length === 0) throw new Error("A PR não tem arquivos alterados.");

    let stored;
    if (demoProvider) {
      stored = await fakeAgent(demoProvider, pr, emit, mode, sliceThreshold);
    } else {
      stored = await analyzePull({
        provider: p,
        pr,
        apiKey: config.anthropicKey,
        model: config.model,
        effort: config.effort,
        mode,
        sliceThreshold,
        emit: (type, text) => emit(type, text),
      });
    }
    await saveGraph(repo, number, stored);
    return stored;
  });
  res.status(202).json({ jobId: job.id });
});

app.get("/api/jobs/:id", (req, res) => {
  const job = getJob(String(req.params.id));
  if (!job) throw new HttpError(404, "Análise não encontrada.");
  res.json(job);
});

/** Agente de mentira do modo demo: mostra o fluxo de eventos e devolve o grafo pronto. */
async function fakeAgent(
  demo: DemoProvider,
  pr: Awaited<ReturnType<PullProvider["getPull"]>>,
  emit: (t: "info" | "tool", s: string) => void,
  mode: AnalyzeMode,
  threshold: SliceThreshold,
) {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  emit("info", `Agente iniciado (demo) · ${pr.files.length} arquivos no diff`);
  await sleep(500);

  const wantSlices = mode === "sliced" || (mode === "auto" && shouldSlice(pr.files, threshold));
  const sliced = wantSlices ? demo.demoSlices(pr.repo, pr.number, pr.files) : null;
  if (wantSlices && !sliced) emit("info", "Esta PR de demonstração não tem divisão pronta; montando um grafo só");

  if (sliced) {
    emit("info", mode === "auto" ? "PR grande: dividindo em fatias verticais" : "Dividindo em fatias verticais");
    await sleep(500);
    emit("tool", "Lendo patch de " + pr.files[0].path);
    await sleep(600);
    const list = sliced.slices ?? [];
    emit("info", `Divisão recebida: ${list.length} fatias`);
    for (const [i, s] of list.entries()) {
      await sleep(450);
      emit("info", `[${i + 1}/${list.length} ${s.title}] Analisando a fatia`);
      await sleep(350);
      emit("info", `[${i + 1}/${list.length} ${s.title}] Grafo recebido: ${s.nodes.length} nós, ${s.edges.length} arestas`);
    }
    return { graph: sliced, headSha: pr.headSha, model: "demo", createdAt: new Date().toISOString() };
  }

  emit("tool", "Lendo patch de " + pr.files[0].path);
  await sleep(500);
  emit("tool", "Buscando “routes”");
  await sleep(500);
  emit("tool", "Lendo app/Services/PaymentGateway.php");
  await sleep(600);
  const graph = normalizeGraph(RawGraphSchema.parse(demo.demoGraph(pr.repo, pr.number)), pr.files);
  emit("info", `Grafo recebido: ${graph.nodes.length} nós, ${graph.edges.length} arestas`);
  return { graph, headSha: pr.headSha, model: "demo", createdAt: new Date().toISOString() };
}

// ---------- review ----------

const ReviewBody = z.object({
  event: z.enum(["COMMENT", "APPROVE", "REQUEST_CHANGES"]),
  body: z.string().max(65000).default(""),
  headSha: z.string().regex(/^[0-9a-f]{7,40}$/),
  comments: z
    .array(
      z.object({
        path: z.string().min(1).max(500),
        line: z.number().int().min(1),
        side: z.enum(["LEFT", "RIGHT"]),
        body: z.string().min(1).max(65000),
      }),
    )
    .max(200),
});

app.post("/api/pulls/:owner/:repo/:number/review", async (req, res) => {
  const parsed = ReviewBody.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, "Review inválida: " + parsed.error.issues[0]?.message);
  const r = parsed.data;
  if (r.event === "REQUEST_CHANGES" && !r.body.trim() && r.comments.length === 0) {
    throw new HttpError(400, "Para pedir alterações, escreva um resumo ou adicione comentários.");
  }
  res.json(await need().submitReview(repoOf(req), numberOf(req), r));
});

app.post("/api/pulls/:owner/:repo/:number/comments/:commentId/reply", async (req, res) => {
  const body = z.object({ body: z.string().min(1).max(65000) }).safeParse(req.body);
  if (!body.success) throw new HttpError(400, "Resposta vazia.");
  const id = Number(req.params.commentId);
  if (!Number.isInteger(id)) throw new HttpError(400, "Comentário inválido.");
  res.json(await need().reply(repoOf(req), numberOf(req), id, body.data.body));
});

// ---------- front-end estático (produção) ----------

const webDir = path.resolve("dist/web");
if (fs.existsSync(webDir)) {
  app.use(express.static(webDir));
  app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(webDir, "index.html")));
}

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const status = err instanceof HttpError ? err.status : 500;
  const message = err instanceof Error ? err.message : String(err);
  if (status >= 500) console.error(err);
  res.status(status >= 400 && status < 600 ? status : 500).json({ error: message });
});

app.listen(config.port, config.host, () => {
  const mode = config.demo ? " (modo demo)" : "";
  console.log(`Readner API em http://${config.host}:${config.port}${mode}`);
  if (!config.demo) {
    if (!config.githubToken) console.warn("! GITHUB_TOKEN ausente");
    if (!config.anthropicKey) console.warn("! ANTHROPIC_API_KEY ausente");
  }
});
