import crypto from "node:crypto";
import type { Response } from "express";
import type { OAuthRegisteredClientsStore } from "@modelcontextprotocol/sdk/server/auth/clients.js";
import {
  InvalidClientMetadataError, InvalidGrantError, InvalidRequestError, InvalidScopeError, InvalidTargetError, InvalidTokenError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { AuthorizationParams, OAuthServerProvider } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type { OAuthClientInformationFull, OAuthTokenRevocationRequest, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { TotpStore } from "./totp.js";
import { AuditLog, AuthStore, SCOPES, SCOPE_INFO, isScope, randomToken, sha256, type Grant, type Scope } from "./authStore.js";

export const ACCESS_TTL_S = 15 * 60;
const REFRESH_TTL_MS = 30 * 86_400_000;
const HARD_TTL_MS = 90 * 86_400_000;
const CODE_TTL_MS = 60_000;
const PENDING_TTL_MS = 10 * 60_000;
const MAX_ATTEMPTS = 5;
const MAX_PENDING = 20;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const PAIR_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // sem 0, 1, I, L, O (confundem)

/** Erro que a rota de aprovação devolve ao navegador. */
export class ConsentError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export interface ProviderOptions {
  store: AuthStore;
  audit: AuditLog;
  /** Endpoint MCP. Todo token é emitido só para ele (RFC 8707). */
  resource: URL;
  /** Base da interface web, para onde o navegador vai na hora de aprovar. */
  uiUrl: string;
  /** URLs https de retorno aceitas além do loopback (comparação exata). */
  allowedRedirects?: string[];
  /** Se o autenticador (TOTP) estiver ativado, ele substitui o código do terminal. */
  totp?: TotpStore;
  /** Recusa pedidos de conexão enquanto o autenticador não estiver cadastrado. Usado no modo remoto. */
  requireTotp?: boolean;
  /** Saída para o terminal do servidor. É o único lugar onde o código de aprovação aparece. */
  log: (msg: string) => void;
  now?: () => number;
}

interface Pending {
  id: string;
  clientId: string;
  clientName: string;
  redirectUri: string;
  state?: string;
  codeChallenge: string;
  scopesRequested: Scope[];
  resource: string;
  /** Como o humano prova que é ele: código do terminal ou app autenticador. Fixado quando o pedido nasce. */
  method: "terminal" | "totp";
  /** Só o hash fica na memória. Vazio no modo totp. */
  pairHash: string;
  attempts: number;
  expiresAt: number;
}

interface CodeRecord {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  scopes: Scope[];
  resource: string;
  clientName: string;
  exp: number;
  grantId?: string;
}

export interface PendingView {
  id: string;
  clientName: string;
  redirectHost: string;
  loopback: boolean;
  scopesRequested: Scope[];
  scopes: { name: Scope; description: string }[];
  expiresAt: number;
  attemptsLeft: number;
  method: "terminal" | "totp";
}

/** Remove caracteres de controle e limita o tamanho. O nome vem do agente, então não é confiável. */
export function safeName(raw: unknown): string {
  const s = typeof raw === "string" ? raw.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "").trim() : "";
  return (s || "Agente sem nome").slice(0, 64);
}

const pairHash = (code: string) => sha256("pair:" + code.toUpperCase().replace(/[^A-Z0-9]/g, ""));

function newPairingCode(): string {
  let c = "";
  for (let i = 0; i < 8; i++) c += PAIR_ALPHABET[crypto.randomInt(PAIR_ALPHABET.length)];
  return c;
}

const sameHash = (a: string, b: string) => crypto.timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));

export class ReadnerAuthProvider implements OAuthServerProvider {
  private pending = new Map<string, Pending>();
  private codes = new Map<string, CodeRecord>();
  private now: () => number;
  readonly clientsStore: OAuthRegisteredClientsStore;

  constructor(private o: ProviderOptions) {
    this.now = o.now ?? Date.now;
    this.clientsStore = {
      getClient: (id) => o.store.getClient(id),
      registerClient: (c) => this.register(c as OAuthClientInformationFull),
    };
  }

  // ---------- registro de clientes ----------

  private isAllowedRedirect(uri: string): boolean {
    let u: URL;
    try {
      u = new URL(uri);
    } catch {
      return false;
    }
    if (u.username || u.password || u.hash) return false;
    if (u.protocol === "http:" && LOOPBACK.has(u.hostname)) return true;
    return u.protocol === "https:" && (this.o.allowedRedirects ?? []).includes(uri);
  }

  private async register(c: OAuthClientInformationFull): Promise<OAuthClientInformationFull> {
    const uris = c.redirect_uris.map(String);
    if (uris.length === 0 || uris.length > 5) throw new InvalidClientMetadataError("redirect_uris: informe de 1 a 5 URLs");
    for (const u of uris) {
      if (!this.isAllowedRedirect(u)) {
        throw new InvalidClientMetadataError(`redirect_uri não permitida: ${u.slice(0, 120)}. Só são aceitas URLs de loopback (http://127.0.0.1, http://localhost) ou URLs https liberadas em READNER_MCP_REDIRECTS.`);
      }
    }
    const grants = c.grant_types ?? ["authorization_code", "refresh_token"];
    if (grants.some((g) => g !== "authorization_code" && g !== "refresh_token")) throw new InvalidClientMetadataError("grant_types não suportado");
    const responses = c.response_types ?? ["code"];
    if (responses.some((r) => r !== "code")) throw new InvalidClientMetadataError("response_types não suportado");

    // Só clientes públicos, e o PKCE é obrigatório no endpoint de autorização.
    const info: OAuthClientInformationFull = {
      ...c,
      redirect_uris: uris,
      client_name: safeName(c.client_name),
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      client_secret: undefined,
      client_secret_expires_at: undefined,
    };
    delete info.client_secret;
    delete info.client_secret_expires_at;
    try {
      await this.o.store.addClient(info);
    } catch (e) {
      throw new InvalidClientMetadataError((e as Error).message);
    }
    await this.o.audit.write("client_registered", { clientId: info.client_id, name: info.client_name, redirect: uris.map((u) => new URL(u).host) });
    return info;
  }

  // ---------- autorização (com aprovação humana) ----------

  async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response): Promise<void> {
    const requested: Scope[] = [];
    for (const s of params.scopes ?? []) {
      if (!isScope(s)) throw new InvalidScopeError(`Escopo desconhecido: ${s.slice(0, 40)}`);
      if (!requested.includes(s)) requested.push(s);
    }
    if (params.resource && !sameUrl(params.resource.href, this.o.resource.href)) {
      throw new InvalidTargetError("resource não é este servidor");
    }

    const t = this.now();
    for (const [id, p] of this.pending) if (p.expiresAt < t) this.pending.delete(id);
    while (this.pending.size >= MAX_PENDING) this.pending.delete(this.pending.keys().next().value as string);

    const method = (await this.o.totp?.enrolled()) ? "totp" : "terminal";
    if (this.o.requireTotp && method !== "totp") {
      this.o.log("\n[readner] Pedido de conexão recusado: o autenticador não está cadastrado. Rode `npm run mfa -- setup` neste servidor.\n");
      throw new InvalidRequestError("O servidor exige app autenticador e ele ainda não foi cadastrado. Peça ao dono para rodar `npm run mfa -- setup`.");
    }
    const code = method === "terminal" ? newPairingCode() : "";
    const id = crypto.randomBytes(16).toString("base64url");
    const name = safeName(client.client_name);
    this.pending.set(id, {
      id,
      clientId: client.client_id,
      clientName: name,
      redirectUri: params.redirectUri,
      state: params.state,
      codeChallenge: params.codeChallenge,
      scopesRequested: requested,
      resource: this.o.resource.href,
      method,
      pairHash: code ? pairHash(code) : "",
      attempts: 0,
      expiresAt: t + PENDING_TTL_MS,
    });
    this.o.log(
      method === "totp"
        ? `\n[readner] Pedido de conexão de "${name}". Aprove na página do navegador com o código do app autenticador.\n`
        : `\n[readner] Pedido de conexão de "${name}".\n[readner] Código de aprovação: ${code.slice(0, 4)}-${code.slice(4)}  (vale 10 minutos; digite na página aberta no navegador)\n`,
    );
    await this.o.audit.write("connect_requested", { clientId: client.client_id, name, scopes: requested });
    res.redirect(302, `${this.o.uiUrl.replace(/\/$/, "")}/#/connect/${id}`);
  }

  /** Dados para a página de aprovação. Nunca inclui o código. */
  pendingView(id: string): PendingView | null {
    const p = this.pending.get(id);
    if (!p || p.expiresAt < this.now()) return null;
    const u = new URL(p.redirectUri);
    return {
      id: p.id,
      clientName: p.clientName,
      redirectHost: u.host,
      loopback: LOOPBACK.has(u.hostname),
      scopesRequested: p.scopesRequested,
      scopes: SCOPES.map((name) => ({ name, description: SCOPE_INFO[name] })),
      expiresAt: p.expiresAt,
      attemptsLeft: MAX_ATTEMPTS - p.attempts,
      method: p.method,
    };
  }

  /** O humano digitou o código que apareceu no terminal. Devolve a URL para onde o navegador deve ir. */
  async approve(id: string, codeInput: string, scopeInput: string[]): Promise<string> {
    const p = this.pending.get(id);
    if (!p || p.expiresAt < this.now()) {
      this.pending.delete(id);
      throw new ConsentError(404, "Este pedido não existe mais ou expirou. Peça ao agente para conectar de novo.");
    }
    let good: boolean;
    if (p.method === "totp") {
      const r = await this.o.totp!.verify(String(codeInput).slice(0, 16));
      if (!r.ok && r.locked) {
        await this.o.audit.write("connect_locked", { clientId: p.clientId });
        throw new ConsentError(429, `Muitas tentativas erradas. As aprovações ficam bloqueadas por ${Math.ceil((r.retryInS ?? 900) / 60)} minutos.`);
      }
      good = r.ok;
    } else {
      good = sameHash(pairHash(String(codeInput).slice(0, 32)), p.pairHash);
    }
    if (!good) {
      p.attempts++;
      await this.o.audit.write("connect_code_wrong", { clientId: p.clientId, attempts: p.attempts });
      if (p.attempts >= MAX_ATTEMPTS) {
        this.pending.delete(id);
        throw new ConsentError(429, "Código errado vezes demais. O pedido foi cancelado. Peça ao agente para conectar de novo.");
      }
      throw new ConsentError(403, `Código errado. Restam ${MAX_ATTEMPTS - p.attempts} tentativas.`);
    }
    const scopes = [...new Set(scopeInput.filter(isScope))];
    if (scopes.length === 0) throw new ConsentError(400, "Escolha pelo menos uma permissão.");

    this.pending.delete(id);
    const code = randomToken("rdn_ac");
    this.codes.set(sha256(code), {
      clientId: p.clientId,
      redirectUri: p.redirectUri,
      codeChallenge: p.codeChallenge,
      scopes,
      resource: p.resource,
      clientName: p.clientName,
      exp: this.now() + CODE_TTL_MS,
    });
    await this.o.audit.write("connect_approved", { clientId: p.clientId, name: p.clientName, scopes });
    const url = new URL(p.redirectUri);
    url.searchParams.set("code", code);
    if (p.state) url.searchParams.set("state", p.state);
    return url.href;
  }

  async deny(id: string): Promise<string> {
    const p = this.pending.get(id);
    if (!p) throw new ConsentError(404, "Este pedido não existe mais ou expirou.");
    this.pending.delete(id);
    await this.o.audit.write("connect_denied", { clientId: p.clientId, name: p.clientName });
    const url = new URL(p.redirectUri);
    url.searchParams.set("error", "access_denied");
    url.searchParams.set("error_description", "O usuário negou o acesso");
    if (p.state) url.searchParams.set("state", p.state);
    return url.href;
  }

  // ---------- troca de código e de refresh token ----------

  private sweepCodes() {
    const t = this.now();
    for (const [h, r] of this.codes) if (r.exp + 10 * 60_000 < t) this.codes.delete(h);
  }

  async challengeForAuthorizationCode(client: OAuthClientInformationFull, authorizationCode: string): Promise<string> {
    this.sweepCodes();
    const rec = this.codes.get(sha256(authorizationCode));
    if (!rec || rec.clientId !== client.client_id) throw new InvalidGrantError("Código inválido");
    if (rec.grantId) {
      // Código usado duas vezes: pode ser roubo. Revoga o que ele gerou (RFC 6749, 4.1.2).
      await this.o.store.revoke(rec.grantId, "código de autorização reutilizado");
      await this.o.audit.write("code_reuse", { clientId: rec.clientId, grantId: rec.grantId });
      throw new InvalidGrantError("Código já usado");
    }
    if (this.now() > rec.exp) throw new InvalidGrantError("Código expirado");
    return rec.codeChallenge;
  }

  async exchangeAuthorizationCode(
    client: OAuthClientInformationFull,
    authorizationCode: string,
    _codeVerifier?: string,
    redirectUri?: string,
    resource?: URL,
  ): Promise<OAuthTokens> {
    const rec = this.codes.get(sha256(authorizationCode));
    if (!rec || rec.clientId !== client.client_id || rec.grantId) throw new InvalidGrantError("Código inválido");
    if (this.now() > rec.exp) throw new InvalidGrantError("Código expirado");
    if (redirectUri && redirectUri !== rec.redirectUri) throw new InvalidGrantError("redirect_uri diferente da usada na autorização");
    if (resource && !sameUrl(resource.href, rec.resource)) throw new InvalidTargetError("resource diferente do pedido");

    const t = this.now();
    const grant: Grant = {
      id: crypto.randomBytes(12).toString("base64url"),
      clientId: client.client_id,
      clientName: rec.clientName,
      scopes: rec.scopes,
      resource: rec.resource,
      createdAt: t,
      lastUsedAt: null,
      accessHash: null,
      accessExp: 0,
      refreshHash: null,
      refreshExp: 0,
      prevRefreshHash: null,
      hardExp: t + HARD_TTL_MS,
      revokedAt: null,
      revokedReason: null,
    };
    rec.grantId = grant.id;
    const tokens = this.issue(grant);
    await this.o.store.putGrant(grant);
    await this.o.audit.write("token_issued", { grantId: grant.id, clientId: grant.clientId, name: grant.clientName, scopes: grant.scopes });
    return tokens;
  }

  /** Gera um par novo de tokens. O refresh anterior vira "usado" para detectar reuso. */
  private issue(grant: Grant): OAuthTokens {
    const t = this.now();
    const access = randomToken("rdn_at");
    const refresh = randomToken("rdn_rt");
    grant.prevRefreshHash = grant.refreshHash;
    grant.accessHash = sha256(access);
    grant.accessExp = t + ACCESS_TTL_S * 1000;
    grant.refreshHash = sha256(refresh);
    grant.refreshExp = Math.min(t + REFRESH_TTL_MS, grant.hardExp);
    return { access_token: access, token_type: "Bearer", expires_in: ACCESS_TTL_S, refresh_token: refresh, scope: grant.scopes.join(" ") };
  }

  async exchangeRefreshToken(client: OAuthClientInformationFull, refreshToken: string, scopes?: string[], resource?: URL): Promise<OAuthTokens> {
    const found = await this.o.store.findByRefresh(sha256(refreshToken));
    if (!found || found.grant.clientId !== client.client_id) throw new InvalidGrantError("Refresh token inválido");
    const { grant, reused } = found;
    if (reused) {
      await this.o.store.revoke(grant.id, "refresh token reutilizado");
      await this.o.audit.write("refresh_reuse", { grantId: grant.id, clientId: grant.clientId });
      throw new InvalidGrantError("Refresh token já usado. A concessão foi revogada.");
    }
    if (!this.o.store.isActive(grant)) throw new InvalidGrantError("Concessão expirada ou revogada");
    if (resource && !sameUrl(resource.href, grant.resource)) throw new InvalidTargetError("resource diferente do pedido");
    if (scopes?.length) {
      const narrowed = scopes.filter(isScope);
      if (narrowed.length !== scopes.length || narrowed.some((s) => !grant.scopes.includes(s))) throw new InvalidScopeError("Não dá para ampliar as permissões com refresh");
      grant.scopes = narrowed;
    }
    const tokens = this.issue(grant);
    await this.o.store.save();
    await this.o.audit.write("token_refreshed", { grantId: grant.id, clientId: grant.clientId });
    return tokens;
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const g = await this.o.store.findByAccess(sha256(token));
    // Mensagens em ASCII: o SDK as copia para o cabeçalho WWW-Authenticate.
    if (!g || !this.o.store.isActive(g) || this.now() >= g.accessExp) throw new InvalidTokenError("Invalid or expired token");
    await this.o.store.touch(g);
    return {
      token,
      clientId: g.clientId,
      scopes: g.scopes,
      expiresAt: Math.floor(g.accessExp / 1000),
      resource: new URL(g.resource),
      extra: { grantId: g.id, clientName: g.clientName },
    };
  }

  async revokeToken(client: OAuthClientInformationFull, request: OAuthTokenRevocationRequest): Promise<void> {
    const h = sha256(request.token);
    const byAccess = await this.o.store.findByAccess(h);
    const byRefresh = byAccess ? undefined : await this.o.store.findByRefresh(h);
    const grant = byAccess ?? byRefresh?.grant;
    if (!grant || grant.clientId !== client.client_id) return; // RFC 7009: token desconhecido não é erro
    if (await this.o.store.revoke(grant.id, "revogado pelo cliente")) await this.o.audit.write("token_revoked", { grantId: grant.id, by: "client" });
  }

  // ---------- administração (interface web) ----------

  async listGrants() {
    return (await this.o.store.activeGrants()).map((g) => ({
      id: g.id,
      clientName: g.clientName,
      scopes: g.scopes,
      createdAt: g.createdAt,
      lastUsedAt: g.lastUsedAt,
      expiresAt: Math.min(g.refreshExp, g.hardExp),
    }));
  }

  async revokeGrant(id: string): Promise<boolean> {
    const ok = await this.o.store.revoke(id, "revogado pelo usuário");
    if (ok) await this.o.audit.write("token_revoked", { grantId: id, by: "user" });
    return ok;
  }
}

function sameUrl(a: string, b: string): boolean {
  const norm = (s: string) => s.replace(/#.*$/, "").replace(/\/$/, "");
  return norm(a) === norm(b);
}
