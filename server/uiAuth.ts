import crypto from "node:crypto";
import type { RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";

/**
 * Login da interface (HTTP Basic) para quando o Readner fica exposto na internet.
 * Cobre a página, a API e tudo mais. Só ficam de fora as rotas que o agente MCP usa,
 * porque elas têm a sua própria autenticação (OAuth 2.1 + aprovação humana).
 */

const OPEN_EXACT = new Set(["/mcp", "/token", "/register", "/revoke", "/authorize"]);

/** Express ignora maiúsculas e barra final nas rotas. Aqui vale o mesmo, para não abrir brecha. */
export function isOpenPath(rawPath: string): boolean {
  const p = rawPath.toLowerCase().replace(/\/+$/, "") || "/";
  if (p.includes("..") || p.includes("//") || p.includes("%")) return false;
  return OPEN_EXACT.has(p) || p.startsWith("/.well-known/");
}

const digest = (s: string) => crypto.createHash("sha256").update(s).digest();
const same = (a: string, b: string) => crypto.timingSafeEqual(digest(a), digest(b));

export function uiAuth(user: string, password: string): RequestHandler[] {
  // Só os pedidos que falham contam. Quem erra a senha 10 vezes em 15 minutos fica de fora por um tempo.
  const failures = rateLimit({
    windowMs: 15 * 60_000,
    limit: 10,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    message: "Muitas tentativas. Espere 15 minutos.",
  });
  const check: RequestHandler = (req, res, next) => {
    if (isOpenPath(req.path)) return next();
    const m = /^Basic ([A-Za-z0-9+/=]+)$/.exec(req.headers.authorization ?? "");
    if (m) {
      const decoded = Buffer.from(m[1]!, "base64").toString("utf8");
      const i = decoded.indexOf(":");
      if (i >= 0) {
        // As duas comparações rodam sempre, para o tempo não revelar qual campo errou.
        const okUser = same(decoded.slice(0, i), user);
        const okPass = same(decoded.slice(i + 1), password);
        if (okUser && okPass) return next();
      }
    }
    res.setHeader("WWW-Authenticate", 'Basic realm="Readner", charset="UTF-8"');
    res.setHeader("Cache-Control", "no-store");
    res.status(401).json({ error: "Login necessário." });
  };
  // O limitador só roda para rotas fechadas e só conta as falhas.
  const gate: RequestHandler = (req, res, next) => (isOpenPath(req.path) ? next() : failures(req, res, next));
  return [gate, check];
}
