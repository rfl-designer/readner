import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { StoredGraph } from "../../shared/types.js";
import { DemoProvider } from "../demo/index.js";
import { mountMcp } from "./index.js";

let server: http.Server;
let base = "";
let dir = "";
const logs: string[] = [];
const graphs = new Map<string, StoredGraph>();
const selection = ["acme/loja-api"];

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "readner-mcp-"));
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  base = `http://127.0.0.1:${port}`;
  mountMcp(app, {
    issuerUrl: new URL(base),
    dir,
    log: (m) => logs.push(m),
    registerLimitPerHour: 1000,
    deps: {
      provider: new DemoProvider(),
      getSelection: async () => selection,
      getGraph: async (repo, n) => graphs.get(`${repo}#${n}`) ?? null,
      saveGraph: async (repo, n, g) => void graphs.set(`${repo}#${n}`, g),
    },
  });
});
afterAll(() => {
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const b64 = (s: Buffer) => s.toString("base64url");
const pkce = () => {
  const verifier = b64(crypto.randomBytes(32));
  return { verifier, challenge: b64(crypto.createHash("sha256").update(verifier).digest()) };
};
const REDIRECT = "http://127.0.0.1:53124/callback";

async function register(over: Record<string, unknown> = {}) {
  const res = await fetch(`${base}/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: "Claude Code", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none", ...over }),
  });
  return { status: res.status, body: (await res.json()) as any };
}

/** Faz o pedido de autorização e devolve o id da página de aprovação e o código que apareceu no terminal. */
async function startAuth(clientId: string, challenge: string, extra: Record<string, string> = {}) {
  const before = logs.length;
  const q = new URLSearchParams({
    response_type: "code", client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256",
    state: "estado-123", scope: "pulls:read graph:write", resource: `${base}/mcp`, ...extra,
  });
  const res = await fetch(`${base}/authorize?${q}`, { redirect: "manual" });
  const location = res.headers.get("location") ?? "";
  const id = /#\/connect\/(.+)$/.exec(location)?.[1];
  const code = /Código de aprovação: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(logs.slice(before).join("\n"))?.[1];
  return { status: res.status, location, id, code };
}

const approve = (id: string, code: string, scopes = ["pulls:read", "graph:write"]) =>
  fetch(`${base}/api/connect/${id}/approve`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, scopes }) });

async function token(params: Record<string, string>) {
  const res = await fetch(`${base}/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params) });
  return { status: res.status, body: (await res.json()) as any };
}

/** Faz o login inteiro e devolve os tokens. */
async function login(scopes?: string[]) {
  const { body: client } = await register();
  const { verifier, challenge } = pkce();
  const auth = await startAuth(client.client_id, challenge);
  const ok = await approve(auth.id!, auth.code!, scopes);
  const { redirectTo } = (await ok.json()) as { redirectTo: string };
  const code = new URL(redirectTo).searchParams.get("code")!;
  const t = await token({ grant_type: "authorization_code", client_id: client.client_id, code, code_verifier: verifier, redirect_uri: REDIRECT, resource: `${base}/mcp` });
  return { client, verifier, code, ...t.body, status: t.status } as { client: any; verifier: string; code: string; access_token: string; refresh_token: string; scope: string; status: number };
}

let rpcId = 0;
async function rpc(accessToken: string | null, method: string, params: unknown = {}) {
  const res = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json", accept: "application/json, text/event-stream",
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  const raw = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(raw);
  } catch {
    /* corpo não é JSON */
  }
  return { status: res.status, headers: res.headers, json };
}
const callTool = (t: string, name: string, args: unknown) => rpc(t, "tools/call", { name, arguments: args });
const textOf = (r: { json: any }) => (r.json?.result?.content ?? []).map((c: any) => c.text).join("\n");

describe("descoberta e acesso sem login", () => {
  it("o endpoint MCP recusa quem não tem token e diz onde está o login", async () => {
    const r = await rpc(null, "tools/list");
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toContain("resource_metadata=");
    expect((await rpc("rdn_at_inventado", "tools/list")).status).toBe(401);
  });

  it("publica os metadados OAuth, com PKCE S256 e sem cliente confidencial", async () => {
    const meta = (await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json()) as any;
    expect(meta.code_challenge_methods_supported).toEqual(["S256"]);
    expect(meta.scopes_supported).toEqual(["pulls:read", "graph:write"]);
    expect(meta.token_endpoint_auth_methods_supported).toContain("none");
    const res = (await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json()) as any;
    expect(res.resource).toBe(`${base}/mcp`);
  });

  it("barra Host de fora (DNS rebinding)", async () => {
    const res = await new Promise<number>((resolve) => {
      const port = (server.address() as AddressInfo).port;
      const req = http.request({ host: "127.0.0.1", port, path: "/.well-known/oauth-authorization-server", headers: { host: "atacante.example.com" } }, (r) => resolve(r.statusCode ?? 0));
      req.end();
    });
    expect(res).toBe(421);
  });

  it("manda cabeçalhos contra clickjacking", async () => {
    const res = await fetch(`${base}/.well-known/oauth-authorization-server`);
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  });
});

describe("registro de clientes", () => {
  it("só aceita retorno em loopback ou https liberado", async () => {
    for (const bad of ["https://atacante.example.com/cb", "http://atacante.example.com/cb", "http://127.0.0.1.atacante.com/cb", "javascript:alert(1)", "http://user:pw@127.0.0.1/cb"]) {
      const r = await register({ redirect_uris: [bad] });
      expect(r.status, bad).toBe(400);
    }
    const ok = await register({ redirect_uris: ["http://localhost:9999/cb", "http://[::1]:8000/cb"] });
    expect(ok.status).toBe(201);
  });

  it("força cliente público e limpa o nome", async () => {
    const r = await register({ client_name: "\u001b[31mFalso\u202e\nAdmin", token_endpoint_auth_method: "client_secret_basic" });
    expect(r.status).toBe(201);
    expect(r.body.token_endpoint_auth_method).toBe("none");
    expect(r.body.client_secret).toBeUndefined();
    expect(r.body.client_name).not.toMatch(/[\u001b\u202e\n]/);
  });
});

describe("login: autorização com PKCE e aprovação humana", () => {
  it("exige PKCE S256", async () => {
    const { body: c } = await register();
    const q = new URLSearchParams({ response_type: "code", client_id: c.client_id, redirect_uri: REDIRECT, code_challenge: "x", code_challenge_method: "plain" });
    const res = await fetch(`${base}/authorize?${q}`, { redirect: "manual" });
    expect(res.headers.get("location") ?? "").toContain("error=invalid_request");
  });

  it("recusa redirect_uri que não foi registrada e resource de outro servidor", async () => {
    const { body: c } = await register();
    const { challenge } = pkce();
    const bad = await fetch(`${base}/authorize?${new URLSearchParams({ response_type: "code", client_id: c.client_id, redirect_uri: "http://127.0.0.1:1/outro", code_challenge: challenge, code_challenge_method: "S256" })}`, { redirect: "manual" });
    expect(bad.status).toBe(400);
    const wrongResource = await startAuth(c.client_id, challenge, { resource: "https://outro.example.com/mcp" });
    expect(wrongResource.location).toContain("error=invalid_target");
  });

  it("o código de aprovação só aparece no terminal, e o navegador não o recebe", async () => {
    const { body: c } = await register();
    const { challenge } = pkce();
    const auth = await startAuth(c.client_id, challenge);
    expect(auth.status).toBe(302);
    expect(auth.id).toBeTruthy();
    expect(auth.code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    const view = await (await fetch(`${base}/api/connect/${auth.id}`)).text();
    expect(view).not.toContain(auth.code!.replace("-", ""));
    expect(view).not.toContain(auth.code!);
    expect(JSON.parse(view).clientName).toBe("Claude Code");
    // Nem o log de auditoria guarda o código.
    expect(fs.readFileSync(path.join(dir, "audit.log"), "utf8")).not.toContain(auth.code!);
  });

  it("código errado não aprova e cancela o pedido na quinta tentativa", async () => {
    const { body: c } = await register();
    const auth = await startAuth(c.client_id, pkce().challenge);
    for (let i = 1; i <= 4; i++) expect((await approve(auth.id!, "AAAA-AAAA")).status).toBe(403);
    expect((await approve(auth.id!, "AAAA-AAAA")).status).toBe(429);
    // Mesmo o código certo não vale mais.
    expect((await approve(auth.id!, auth.code!)).status).toBe(404);
  });

  it("negar devolve access_denied ao agente", async () => {
    const { body: c } = await register();
    const auth = await startAuth(c.client_id, pkce().challenge);
    const res = await fetch(`${base}/api/connect/${auth.id}/deny`, { method: "POST" });
    const { redirectTo } = (await res.json()) as any;
    expect(new URL(redirectTo).searchParams.get("error")).toBe("access_denied");
    expect(new URL(redirectTo).searchParams.get("state")).toBe("estado-123");
  });
});

describe("tokens", () => {
  it("troca o código por tokens só com o verifier certo e só uma vez", async () => {
    const { body: c } = await register();
    const { verifier, challenge } = pkce();
    const auth = await startAuth(c.client_id, challenge);
    const { redirectTo } = (await (await approve(auth.id!, auth.code!)).json()) as any;
    const url = new URL(redirectTo);
    expect(url.origin + url.pathname).toBe(REDIRECT);
    expect(url.searchParams.get("state")).toBe("estado-123");
    const code = url.searchParams.get("code")!;

    const wrong = await token({ grant_type: "authorization_code", client_id: c.client_id, code, code_verifier: b64(crypto.randomBytes(32)), redirect_uri: REDIRECT });
    expect(wrong.status).toBe(400);
    const wrongRedirect = await token({ grant_type: "authorization_code", client_id: c.client_id, code, code_verifier: verifier, redirect_uri: "http://127.0.0.1:1/outro" });
    expect(wrongRedirect.status).toBe(400);

    const ok = await token({ grant_type: "authorization_code", client_id: c.client_id, code, code_verifier: verifier, redirect_uri: REDIRECT });
    expect(ok.status).toBe(200);
    expect(ok.body.access_token).toMatch(/^rdn_at_/);
    expect(ok.body.refresh_token).toMatch(/^rdn_rt_/);
    expect(ok.body.expires_in).toBe(900);

    // Reusar o código falha e derruba o que ele gerou.
    const again = await token({ grant_type: "authorization_code", client_id: c.client_id, code, code_verifier: verifier, redirect_uri: REDIRECT });
    expect(again.status).toBe(400);
    expect((await rpc(ok.body.access_token, "tools/list")).status).toBe(401);
  });

  it("um cliente não troca o código de outro", async () => {
    const a = (await register()).body;
    const b = (await register()).body;
    const { verifier, challenge } = pkce();
    const auth = await startAuth(a.client_id, challenge);
    const { redirectTo } = (await (await approve(auth.id!, auth.code!)).json()) as any;
    const code = new URL(redirectTo).searchParams.get("code")!;
    const r = await token({ grant_type: "authorization_code", client_id: b.client_id, code, code_verifier: verifier, redirect_uri: REDIRECT });
    expect(r.status).toBe(400);
  });

  it("não guarda token em texto puro no disco, e o arquivo é só do dono", async () => {
    const t = await login();
    const file = path.join(dir, "auth.json");
    const raw = fs.readFileSync(file, "utf8");
    expect(raw).not.toContain(t.access_token);
    expect(raw).not.toContain(t.refresh_token);
    expect(fs.statSync(file).mode & 0o077).toBe(0);
  });

  it("refresh rotaciona o token, e reusar o antigo revoga tudo", async () => {
    const t = await login();
    const r1 = await token({ grant_type: "refresh_token", client_id: t.client.client_id, refresh_token: t.refresh_token });
    expect(r1.status).toBe(200);
    expect(r1.body.refresh_token).not.toBe(t.refresh_token);
    expect((await rpc(r1.body.access_token, "tools/list")).status).toBe(200);
    // O token antigo de acesso já não vale (foi substituído).
    expect((await rpc(t.access_token, "tools/list")).status).toBe(401);

    // Alguém usa de novo o refresh token já usado: a concessão inteira cai.
    const stolen = await token({ grant_type: "refresh_token", client_id: t.client.client_id, refresh_token: t.refresh_token });
    expect(stolen.status).toBe(400);
    expect((await rpc(r1.body.access_token, "tools/list")).status).toBe(401);
    const afterRevoke = await token({ grant_type: "refresh_token", client_id: t.client.client_id, refresh_token: r1.body.refresh_token });
    expect(afterRevoke.status).toBe(400);
  });

  it("refresh não amplia permissões", async () => {
    const t = await login(["pulls:read"]);
    expect(t.scope).toBe("pulls:read");
    const up = await token({ grant_type: "refresh_token", client_id: t.client.client_id, refresh_token: t.refresh_token, scope: "pulls:read graph:write" });
    expect(up.status).toBe(400);
  });

  it("revogar pelo endpoint do OAuth derruba o acesso", async () => {
    const t = await login();
    const res = await fetch(`${base}/revoke`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: t.client.client_id, token: t.access_token }) });
    expect(res.status).toBe(200);
    expect((await rpc(t.access_token, "tools/list")).status).toBe(401);
  });

  it("o usuário revoga pela interface", async () => {
    const t = await login();
    const list = (await (await fetch(`${base}/api/agents`)).json()) as any;
    const grant = list.grants.find((g: any) => g.clientName === "Claude Code");
    expect(JSON.stringify(list)).not.toContain(t.access_token);
    expect((await fetch(`${base}/api/agents/${grant.id}`, { method: "DELETE" })).status).toBe(200);
    expect((await rpc(t.access_token, "tools/list")).status).toBe(401);
    expect(list.audit.some((e: any) => e.ev === "token_issued")).toBe(true);
  });
});

describe("ferramentas MCP", () => {
  it("lista as ferramentas e lê uma PR dos repositórios escolhidos", async () => {
    const t = await login();
    const list = await rpc(t.access_token, "tools/list");
    const names = list.json.result.tools.map((x: any) => x.name);
    expect(names).toEqual(expect.arrayContaining(["list_pulls", "get_pull", "read_diff", "read_file", "submit_graph", "submit_sliced_graph", "get_graph_instructions"]));
    expect(list.json.result.tools.find((x: any) => x.name === "submit_graph").annotations.readOnlyHint).toBe(false);
    expect(list.json.result.tools.find((x: any) => x.name === "get_pull").annotations.readOnlyHint).toBe(true);

    const pr = await callTool(t.access_token, "get_pull", { repo: "acme/loja-api", number: 52 });
    expect(textOf(pr)).toContain("Cancelamento de pedidos");
    expect(textOf(pr)).toContain("head_sha");
    const diff = await callTool(t.access_token, "read_diff", { repo: "acme/loja-api", number: 52, path: "routes/api.php" });
    expect(textOf(diff)).toContain("@@");
    const pulls = await callTool(t.access_token, "list_pulls", {});
    expect(textOf(pulls)).toContain("acme/loja-api");
    expect(textOf(pulls)).not.toContain("globex");
  });

  it("não deixa o agente ler repositório fora da seleção, mesmo que o token do GitHub alcance", async () => {
    const t = await login();
    const r = await callTool(t.access_token, "get_pull", { repo: "globex/pagamentos", number: 31 });
    expect(r.json.result.isError).toBe(true);
    expect(textOf(r)).toContain("não está na seleção");
    const sneaky = await callTool(t.access_token, "read_file", { repo: "acme/loja-api", number: 52, path: "../../etc/passwd" });
    expect(textOf(sneaky)).toMatch(/inválido/);
  });

  it("sem a permissão graph:write o agente não grava", async () => {
    const t = await login(["pulls:read"]);
    const pr = JSON.parse(textOf(await callTool(t.access_token, "get_pull", { repo: "acme/loja-api", number: 52 })).replace(/^\[.*\]\n/, ""));
    const r = await callTool(t.access_token, "submit_graph", { repo: "acme/loja-api", number: 52, head_sha: pr.head_sha, graph: { title: "x", overview: "y", nodes: [{ id: "a", kind: "other", label: "A", files: [] }], edges: [] } });
    expect(r.json.result.isError).toBe(true);
    expect(textOf(r)).toContain("graph:write");
    expect(graphs.size).toBe(0);
  });

  it("salva o grafo, normaliza, e recusa grafo inválido, SHA velho e repositório de fora", async () => {
    const t = await login();
    const pr = JSON.parse(textOf(await callTool(t.access_token, "get_pull", { repo: "acme/loja-api", number: 52 })).replace(/^\[.*\]\n/, ""));
    const graph = {
      title: "Cancelamento", overview: "Resumo",
      nodes: [
        { id: "a", kind: "entrypoint", label: "POST /cancel", summary: "rota", changed: true, files: [{ path: "routes/api.php" }] },
        { id: "b", kind: "controller", label: "Ctrl", summary: "ctrl", changed: true, files: [{ path: "app/Http/Controllers/OrderController.php" }] },
      ],
      edges: [{ source: "a", target: "b", kind: "calls" }, { source: "a", target: "nao-existe", kind: "calls" }],
    };

    const invalid = await callTool(t.access_token, "submit_graph", { repo: "acme/loja-api", number: 52, head_sha: pr.head_sha, graph: { title: "x", overview: "y", nodes: [], edges: [] } });
    expect(invalid.json.result.isError).toBe(true);
    expect(textOf(invalid)).toContain("inválido");

    const stale = await callTool(t.access_token, "submit_graph", { repo: "acme/loja-api", number: 52, head_sha: "deadbeef", graph });
    expect(textOf(stale)).toContain("A PR mudou");
    const outside = await callTool(t.access_token, "submit_graph", { repo: "globex/pagamentos", number: 31, head_sha: "abcdef0", graph });
    expect(textOf(outside)).toContain("não está na seleção");
    expect(graphs.size).toBe(0);

    const ok = await callTool(t.access_token, "submit_graph", { repo: "acme/loja-api", number: 52, head_sha: pr.head_sha.slice(0, 10), graph });
    expect(ok.json.result.isError).toBeUndefined();
    const saved = graphs.get("acme/loja-api#52")!;
    expect(saved.model).toBe("mcp · Claude Code");
    expect(saved.headSha).toBe(pr.head_sha);
    expect(saved.graph.edges).toHaveLength(1); // a ligação para nó inexistente caiu
    expect(saved.graph.nodes.at(-1)!.id).toBe("outros"); // arquivos que o agente esqueceu
  });

  it("salva um grafo em fatias, com arquivo repetido e fatia de sobra", async () => {
    const t = await login();
    const pr = JSON.parse(textOf(await callTool(t.access_token, "get_pull", { repo: "acme/loja-api", number: 52 })).replace(/^\[.*\]\n/, ""));
    const node = (id: string, path: string) => ({ id, kind: "service", label: id, summary: "s", changed: true, files: [{ path }] });
    const r = await callTool(t.access_token, "submit_sliced_graph", {
      repo: "acme/loja-api", number: 52, head_sha: pr.head_sha, title: "T", overview: "O",
      slices: [
        { id: "um", title: "Um", summary: "", graph: { nodes: [node("a", "routes/api.php"), node("m", "app/Models/Order.php")], edges: [{ source: "a", target: "m" }] } },
        { id: "dois", title: "Dois", summary: "", graph: { nodes: [node("m", "app/Models/Order.php")], edges: [] } },
      ],
    });
    expect(r.json.result.isError).toBeUndefined();
    const g = graphs.get("acme/loja-api#52")!.graph;
    expect(g.nodes).toEqual([]);
    expect(g.slices!.map((s) => s.id)).toEqual(["um", "dois", "outros"]);
    expect(g.slices![1].nodes[0].files[0].path).toBe("app/Models/Order.php"); // repetido nas duas fatias
  });

  it("devolve as regras do grafo", async () => {
    const t = await login();
    const r = await callTool(t.access_token, "get_graph_instructions", {});
    expect(textOf(r)).toContain("UMA linha principal");
    expect(textOf(r)).toContain("submit_sliced_graph");
  });
});

describe("limites do endpoint", () => {
  it("só aceita POST em /mcp", async () => {
    expect((await fetch(`${base}/mcp`)).status).toBe(405);
    expect((await fetch(`${base}/mcp`, { method: "DELETE" })).status).toBe(405);
  });
});
