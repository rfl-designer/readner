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
import { base32Decode, base32Encode, hotp, matchStep, newSecret, otpauthUri, STEP_S, stepAt, totpAt, TotpStore } from "./totp.js";

describe("TOTP (RFC 6238)", () => {
  // Vetores do RFC 6238, apêndice B (SHA-1), com os 6 últimos dígitos.
  const rfcSecret = base32Encode(Buffer.from("12345678901234567890"));
  it("bate com os vetores do RFC", () => {
    expect(totpAt(rfcSecret, 59_000)).toBe("287082");
    expect(totpAt(rfcSecret, 1_111_111_109_000)).toBe("081804");
    expect(totpAt(rfcSecret, 1_234_567_890_000)).toBe("005924");
    expect(hotp(rfcSecret, 0)).toBe("755224"); // RFC 4226
  });
  it("base32 vai e volta", () => {
    const b = crypto.randomBytes(20);
    expect(base32Decode(base32Encode(b)).equals(b)).toBe(true);
    expect(newSecret()).toMatch(/^[A-Z2-7]{32}$/);
  });
  it("aceita só 1 passo de folga e só 6 dígitos", () => {
    const t = 1_700_000_000_000;
    expect(matchStep(rfcSecret, totpAt(rfcSecret, t), t)).toBe(stepAt(t));
    expect(matchStep(rfcSecret, totpAt(rfcSecret, t - STEP_S * 1000), t)).toBe(stepAt(t) - 1);
    expect(matchStep(rfcSecret, totpAt(rfcSecret, t - 3 * STEP_S * 1000), t)).toBeNull();
    expect(matchStep(rfcSecret, "12345", t)).toBeNull();
    expect(matchStep(rfcSecret, "abcdef", t)).toBeNull();
  });
  it("monta o link otpauth para o QR code", () => {
    const u = new URL(otpauthUri("ABCDEFGHIJKLMNOP", "agentes"));
    expect(u.protocol).toBe("otpauth:");
    expect(u.searchParams.get("secret")).toBe("ABCDEFGHIJKLMNOP");
    expect(u.searchParams.get("period")).toBe("30");
  });
});

describe("TotpStore", () => {
  it("não aceita o mesmo código duas vezes, trava depois de muitas falhas e guarda com modo 0600", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "readner-totp-"));
    const file = path.join(dir, "auth", "totp.json");
    let now = 1_700_000_000_000;
    const store = new TotpStore(file, () => now);
    expect(await store.enrolled()).toBe(false);
    expect(await store.verify("123456")).toEqual({ ok: false, locked: false });

    const secret = newSecret();
    await store.enroll(secret);
    expect(await store.enrolled()).toBe(true);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);

    now += 2 * STEP_S * 1000;
    const code = totpAt(secret, now);
    expect(await store.verify(code)).toEqual({ ok: true });
    expect(await store.verify(code)).toMatchObject({ ok: false }); // replay

    // Passo seguinte funciona de novo.
    now += STEP_S * 1000;
    expect(await store.verify(totpAt(secret, now))).toEqual({ ok: true });

    // 10 erros travam. Nem o código certo passa durante o bloqueio.
    let last: any;
    for (let i = 0; i < 10; i++) last = await store.verify("000000");
    expect(last).toMatchObject({ ok: false, locked: true });
    now += STEP_S * 1000;
    expect(await store.verify(totpAt(secret, now))).toMatchObject({ ok: false, locked: true });
    now += 16 * 60_000;
    expect(await store.verify(totpAt(secret, now))).toEqual({ ok: true });

    expect(await store.reset()).toBe(true);
    expect(await store.enrolled()).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("aprovação com autenticador", () => {
  let server: http.Server;
  let base = "";
  let dir = "";
  const logs: string[] = [];
  const REDIRECT = "http://127.0.0.1:53124/callback";
  const secret = newSecret();
  let clock = Date.now();

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "readner-mfa-"));
    const app = express();
    app.use(express.json());
    server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    mountMcp(app, {
      issuerUrl: new URL(base),
      dir,
      log: (m) => logs.push(m),
      registerLimitPerHour: 1000,
      now: () => clock,
      deps: { provider: new DemoProvider(), getSelection: async () => ["acme/loja-api"], getGraph: async () => null, saveGraph: async (_r: string, _n: number, _g: StoredGraph) => {} },
    });
  });
  afterAll(() => {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function start() {
    const reg = await fetch(`${base}/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Claude Code", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none" }) });
    const client = (await reg.json()) as any;
    const challenge = crypto.createHash("sha256").update(crypto.randomBytes(32)).digest("base64url");
    const before = logs.length;
    const q = new URLSearchParams({ response_type: "code", client_id: client.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", scope: "pulls:read", resource: `${base}/mcp` });
    const res = await fetch(`${base}/authorize?${q}`, { redirect: "manual" });
    const id = /#\/connect\/(.+)$/.exec(res.headers.get("location") ?? "")![1]!;
    return { id, log: logs.slice(before).join("\n") };
  }
  const approve = (id: string, code: string) =>
    fetch(`${base}/api/connect/${id}/approve`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, scopes: ["pulls:read"] }) });

  it("sem autenticador, usa o código do terminal", async () => {
    const a = await start();
    expect(a.log).toMatch(/Código de aprovação: [A-Z0-9]{4}-[A-Z0-9]{4}/);
    expect(((await (await fetch(`${base}/api/connect/${a.id}`)).json()) as any).method).toBe("terminal");
    expect((await fetch(`${base}/api/agents`).then((r) => r.json()) as any).mfa).toBe(false);
  });

  it("com autenticador, o terminal não mostra código e só o código do app aprova", async () => {
    await new TotpStore(path.join(dir, "totp.json"), () => clock).enroll(secret, stepAt(clock) - 5);
    expect(((await (await fetch(`${base}/api/agents`)).json()) as any).mfa).toBe(true);

    const a = await start();
    expect(a.log).not.toMatch(/[A-Z0-9]{4}-[A-Z0-9]{4}/);
    expect(((await (await fetch(`${base}/api/connect/${a.id}`)).json()) as any).method).toBe("totp");

    const wrong = await approve(a.id, "000000");
    expect(wrong.status).toBe(403);

    const good = await approve(a.id, totpAt(secret, clock));
    expect(good.status).toBe(200);
    expect(new URL(((await good.json()) as any).redirectTo).searchParams.get("code")).toBeTruthy();

    // O mesmo código não aprova um segundo pedido.
    const b = await start();
    expect((await approve(b.id, totpAt(secret, clock))).status).toBe(403);
    // O próximo passo aprova.
    clock += STEP_S * 1000;
    expect((await approve(b.id, totpAt(secret, clock))).status).toBe(200);
  });

  it("o código do app não aparece na auditoria nem na API", async () => {
    const audit = fs.readFileSync(path.join(dir, "audit.log"), "utf8");
    expect(audit).not.toContain(secret);
    expect(audit).not.toMatch(/"code"/);
    const info = JSON.stringify(await (await fetch(`${base}/api/agents`)).json());
    expect(info).not.toContain(secret);
    expect(fs.statSync(path.join(dir, "totp.json")).mode & 0o777).toBe(0o600);
  });
});
