import path from "node:path";
import type { Express, NextFunction, Request, RequestHandler, Response } from "express";
import { rateLimit } from "express-rate-limit";
import { mcpAuthRouter, getOAuthProtectedResourceMetadataUrl } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { AuditLog, AuthStore, SCOPES } from "./authStore.js";
import { TotpStore } from "./totp.js";
import { ConsentError, ReadnerAuthProvider } from "./provider.js";
import { buildMcpServer, type McpDeps } from "./tools.js";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

export interface MountOptions {
  /** URL pela qual o agente acessa o Readner, sem caminho. Em geral http://127.0.0.1:PORTA. */
  issuerUrl: URL;
  /** Pasta onde ficam auth.json e audit.log. */
  dir: string;
  deps: Omit<McpDeps, "audit">;
  /** Nomes de host extras aceitos (além do loopback). */
  allowedHosts?: string[];
  /** URLs https de retorno aceitas (comparação exata). */
  allowedRedirects?: string[];
  log?: (msg: string) => void;
  now?: () => number;
  /** Exige o app autenticador. Sem ele cadastrado, nenhum agente consegue pedir conexão. */
  requireTotp?: boolean;
  /** Registros de cliente por hora e por IP. Padrão: 20. */
  registerLimitPerHour?: number;
}

/** Barra requisições com Host de fora (DNS rebinding) e põe cabeçalhos contra clickjacking. */
export function hostGuard(allowedHosts: string[] = []): RequestHandler {
  const extra = new Set(allowedHosts.map((h) => h.toLowerCase()));
  return (req: Request, res: Response, next: NextFunction) => {
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Content-Security-Policy", "frame-ancestors 'none'; base-uri 'none'; object-src 'none'");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    let hostname = "";
    try {
      hostname = new URL(`http://${req.headers.host ?? ""}`).hostname.toLowerCase();
    } catch {
      /* Host inválido */
    }
    if (!LOOPBACK.has(hostname) && !extra.has(hostname)) {
      res.status(421).json({ error: "Host não permitido." });
      return;
    }
    next();
  };
}

export function mountMcp(app: Express, o: MountOptions) {
  const log = o.log ?? ((m: string) => console.log(m));
  const store = new AuthStore(path.join(o.dir, "auth.json"), o.now);
  const audit = new AuditLog(path.join(o.dir, "audit.log"));
  const totp = new TotpStore(path.join(o.dir, "totp.json"), o.now);
  const resource = new URL("/mcp", o.issuerUrl);
  const provider = new ReadnerAuthProvider({
    store,
    audit,
    resource,
    uiUrl: o.issuerUrl.origin,
    allowedRedirects: o.allowedRedirects,
    totp,
    requireTotp: o.requireTotp,
    log,
    now: o.now,
  });
  const deps: McpDeps = { ...o.deps, audit };

  // Tem que vir antes de qualquer rota, para valer também para a API da interface.
  app.use(hostGuard(o.allowedHosts));

  // Endpoints OAuth: /.well-known/*, /register, /authorize, /token, /revoke.
  app.use(
    mcpAuthRouter({
      provider,
      issuerUrl: o.issuerUrl,
      scopesSupported: [...SCOPES],
      resourceName: "Readner",
      resourceServerUrl: resource,
      clientRegistrationOptions: {
        rateLimit: { windowMs: 3_600_000, limit: o.registerLimitPerHour ?? 20, max: o.registerLimitPerHour ?? 20, standardHeaders: true, legacyHeaders: false },
      },
    }),
  );

  // ---------- endpoint MCP ----------

  const failedAuth = rateLimit({ windowMs: 60_000, limit: 30, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false, message: { error: "too_many_requests" } });
  const perMinute = rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: true, legacyHeaders: false, message: { error: "too_many_requests" } });
  const bearer = requireBearerAuth({
    verifier: provider,
    requiredScopes: ["pulls:read"],
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(resource),
    expectedResource: resource,
  });

  app.post("/mcp", perMinute, failedAuth, bearer, async (req, res) => {
    // Sem sessão: cada requisição tem o seu servidor. Nada de estado para vazar entre agentes.
    const server = buildMcpServer(deps);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  const notAllowed: RequestHandler = (_req, res) => {
    res.status(405).set("Allow", "POST").json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null });
  };
  app.get("/mcp", notAllowed);
  app.delete("/mcp", notAllowed);

  // ---------- aprovação e gestão (interface web) ----------

  const noStore: RequestHandler = (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  };
  const consentLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { error: "Muitas tentativas. Espere um minuto." } });
  const consent = (fn: (req: Request, res: Response) => Promise<void>): RequestHandler => async (req, res, next) => {
    try {
      await fn(req, res);
    } catch (e) {
      if (e instanceof ConsentError) res.status(e.status).json({ error: e.message });
      else next(e);
    }
  };

  app.get("/api/connect/:id", noStore, (req, res) => {
    const view = provider.pendingView(String(req.params.id));
    if (!view) return void res.status(404).json({ error: "Este pedido não existe mais ou expirou. Peça ao agente para conectar de novo." });
    res.json(view);
  });

  const ApproveBody = z.object({ code: z.string().max(32), scopes: z.array(z.string().max(40)).max(10) });
  app.post("/api/connect/:id/approve", noStore, consentLimit, consent(async (req, res) => {
    const body = ApproveBody.safeParse(req.body);
    if (!body.success) throw new ConsentError(400, "Dados inválidos.");
    res.json({ redirectTo: await provider.approve(String(req.params.id), body.data.code, body.data.scopes) });
  }));
  app.post("/api/connect/:id/deny", noStore, consentLimit, consent(async (req, res) => {
    res.json({ redirectTo: await provider.deny(String(req.params.id)) });
  }));

  app.get("/api/agents", noStore, async (_req, res) => {
    res.json({ grants: await provider.listGrants(), audit: (await audit.tail(40)).reverse(), mcpUrl: resource.href, mfa: await totp.enrolled() });
  });
  app.delete("/api/agents/:id", noStore, consent(async (req, res) => {
    const ok = await provider.revokeGrant(String(req.params.id));
    res.status(ok ? 200 : 404).json(ok ? { ok: true } : { error: "Conexão não encontrada." });
  }));

  return { provider, store, audit, resource, totp };
}
