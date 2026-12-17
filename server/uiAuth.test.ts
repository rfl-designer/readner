import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DemoProvider } from "./demo/index.js";
import { mountMcp } from "./mcp/index.js";
import { isOpenPath, uiAuth } from "./uiAuth.js";

describe("isOpenPath", () => {
  it("libera só as rotas do agente", () => {
    for (const p of ["/mcp", "/MCP", "/mcp/", "/token", "/register", "/revoke", "/authorize", "/.well-known/oauth-authorization-server", "/.well-known/oauth-protected-resource/mcp"]) {
      expect(isOpenPath(p), p).toBe(true);
    }
  });
  it("fecha o resto, inclusive tentativas de truque", () => {
    for (const p of ["/", "/api/agents", "/api/connect/abc/approve", "/assets/index.js", "/mcpx", "/mcp/api/agents", "/.well-known/../api/agents", "/.well-known/%2e%2e/api/agents", "//api/agents", "/token/../api/selection"]) {
      expect(isOpenPath(p), p).toBe(false);
    }
  });
});

describe("login da interface (modo remoto)", () => {
  let server: http.Server;
  let base = "";
  let dir = "";
  const PASS = "uma-senha-bem-longa-123";
  const auth = (u: string, p: string) => ({ authorization: "Basic " + Buffer.from(`${u}:${p}`).toString("base64") });

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "readner-ui-"));
    const app = express();
    app.set("trust proxy", 1);
    app.use(uiAuth("dono", PASS));
    app.use(express.json());
    server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    mountMcp(app, {
      issuerUrl: new URL(base),
      dir,
      log: () => {},
      registerLimitPerHour: 1000,
      requireTotp: true,
      deps: { provider: new DemoProvider(), getSelection: async () => [], getGraph: async () => null, saveGraph: async () => {} },
    });
    app.get("/", (_req, res) => void res.send("pagina"));
  });
  afterAll(() => {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("exige login na página e na API", async () => {
    const a = await fetch(`${base}/`, { headers: { "x-forwarded-for": "10.0.0.1" } });
    expect(a.status).toBe(401);
    expect(a.headers.get("www-authenticate")).toContain("Basic");
    expect((await fetch(`${base}/api/agents`, { headers: { "x-forwarded-for": "10.0.0.1" } })).status).toBe(401);
    expect((await fetch(`${base}/api/connect/xyz/approve`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "10.0.0.1" }, body: "{}" })).status).toBe(401);
  });

  it("aceita a senha certa e recusa usuário ou senha errados", async () => {
    const h = { "x-forwarded-for": "10.0.0.2" };
    expect((await fetch(`${base}/`, { headers: { ...h, ...auth("dono", PASS) } })).status).toBe(200);
    expect((await fetch(`${base}/`, { headers: { ...h, ...auth("dono", "errada") } })).status).toBe(401);
    expect((await fetch(`${base}/`, { headers: { ...h, ...auth("outro", PASS) } })).status).toBe(401);
    expect((await fetch(`${base}/`, { headers: { ...h, authorization: "Basic !!!" } })).status).toBe(401);
  });

  it("deixa o agente chegar nas rotas OAuth e no MCP (que têm login próprio)", async () => {
    const h = { "x-forwarded-for": "10.0.0.3" };
    expect((await fetch(`${base}/.well-known/oauth-authorization-server`, { headers: h })).status).toBe(200);
    expect((await fetch(`${base}/mcp`, { method: "POST", headers: { ...h, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: "{}" })).status).toBe(401);
    expect((await fetch(`${base}/mcp`, { method: "POST", headers: { ...h, "content-type": "application/json", authorization: "Bearer rdn_at_falso" }, body: "{}" })).status).toBe(401);
  });

  it("depois de 10 falhas, bloqueia aquele IP, mas não os outros", async () => {
    const bad = { "x-forwarded-for": "10.9.9.9" };
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await fetch(`${base}/`, { headers: { ...bad, ...auth("dono", "x" + i) } })).status;
    expect(last).toBe(429);
    expect((await fetch(`${base}/`, { headers: { ...bad, ...auth("dono", PASS) } })).status).toBe(429);
    expect((await fetch(`${base}/`, { headers: { "x-forwarded-for": "10.8.8.8", ...auth("dono", PASS) } })).status).toBe(200);
  });

  it("sem autenticador cadastrado, o agente não consegue nem pedir conexão", async () => {
    const reg = await fetch(`${base}/register`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "10.0.0.4" }, body: JSON.stringify({ client_name: "Claude Code", redirect_uris: ["http://127.0.0.1:53124/cb"], token_endpoint_auth_method: "none" }) });
    const client = (await reg.json()) as any;
    const q = new URLSearchParams({ response_type: "code", client_id: client.client_id, redirect_uri: "http://127.0.0.1:53124/cb", code_challenge: "a".repeat(43), code_challenge_method: "S256", scope: "pulls:read", resource: `${base}/mcp` });
    const res = await fetch(`${base}/authorize?${q}`, { redirect: "manual", headers: { "x-forwarded-for": "10.0.0.4" } });
    const loc = res.headers.get("location") ?? "";
    expect(loc).not.toContain("#/connect/");
    expect(decodeURIComponent(loc)).toContain("autenticador");
  });
});
