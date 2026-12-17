import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { OAuthClientInformationFull } from "@modelcontextprotocol/sdk/shared/auth.js";

export const SCOPES = ["pulls:read", "graph:write"] as const;
export type Scope = (typeof SCOPES)[number];
export const SCOPE_INFO: Record<Scope, string> = {
  "pulls:read": "Ler PRs, diffs e arquivos dos repositórios que você escolheu no Readner",
  "graph:write": "Enviar o grafo de uma PR ao Readner",
};
export const isScope = (s: string): s is Scope => (SCOPES as readonly string[]).includes(s);

/** Um token só existe em texto puro na resposta ao agente. O disco guarda só o SHA-256. */
export const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
export const randomToken = (prefix: string) => `${prefix}_${crypto.randomBytes(32).toString("base64url")}`;

export interface Grant {
  id: string;
  clientId: string;
  clientName: string;
  scopes: Scope[];
  /** Público do token (RFC 8707): a URL do endpoint MCP. */
  resource: string;
  createdAt: number;
  lastUsedAt: number | null;
  accessHash: string | null;
  accessExp: number;
  refreshHash: string | null;
  refreshExp: number;
  /** Último refresh token já usado. Se alguém o apresentar de novo, a concessão inteira é revogada. */
  prevRefreshHash: string | null;
  /** A concessão nunca vive além deste instante, mesmo com refresh. */
  hardExp: number;
  revokedAt: number | null;
  revokedReason: string | null;
}

interface AuthData {
  clients: Record<string, OAuthClientInformationFull>;
  grants: Record<string, Grant>;
}

const MAX_CLIENTS = 50;
const KEEP_REVOKED_MS = 7 * 86_400_000;

export class AuthStore {
  private data: AuthData = { clients: {}, grants: {} };
  private loaded = false;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private file: string,
    private now: () => number = Date.now,
  ) {}

  private async load() {
    if (this.loaded) return;
    try {
      const parsed = JSON.parse(await fs.readFile(this.file, "utf8")) as Partial<AuthData>;
      this.data = { clients: parsed.clients ?? {}, grants: parsed.grants ?? {} };
    } catch {
      /* arquivo ainda não existe */
    }
    this.loaded = true;
  }

  /** Grava em ordem, com permissão 0600 (só o dono lê). */
  private persist(): Promise<void> {
    const run = async () => {
      const t = this.now();
      for (const [id, g] of Object.entries(this.data.grants)) {
        if ((g.revokedAt && t - g.revokedAt > KEEP_REVOKED_MS) || t > g.hardExp + KEEP_REVOKED_MS) delete this.data.grants[id];
      }
      await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
      const tmp = `${this.file}.${process.pid}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(this.data), { mode: 0o600 });
      await fs.rename(tmp, this.file);
    };
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => undefined);
    return next;
  }

  async getClient(id: string): Promise<OAuthClientInformationFull | undefined> {
    await this.load();
    return this.data.clients[id];
  }

  async addClient(client: OAuthClientInformationFull): Promise<void> {
    await this.load();
    const ids = Object.keys(this.data.clients);
    if (ids.length >= MAX_CLIENTS) {
      // Descarta clientes sem concessão ativa, do mais antigo ao mais novo.
      const active = new Set(Object.values(this.data.grants).filter((g) => this.isActive(g)).map((g) => g.clientId));
      const idle = ids
        .filter((id) => !active.has(id))
        .sort((a, b) => (this.data.clients[a].client_id_issued_at ?? 0) - (this.data.clients[b].client_id_issued_at ?? 0));
      if (idle.length === 0) throw new Error("limite de clientes");
      delete this.data.clients[idle[0]];
    }
    this.data.clients[client.client_id] = client;
    await this.persist();
  }

  isActive(g: Grant): boolean {
    const t = this.now();
    return !g.revokedAt && t < g.hardExp && t < g.refreshExp;
  }

  async putGrant(g: Grant): Promise<void> {
    await this.load();
    this.data.grants[g.id] = g;
    await this.persist();
  }

  async getGrant(id: string): Promise<Grant | undefined> {
    await this.load();
    return this.data.grants[id];
  }

  async findByAccess(hash: string): Promise<Grant | undefined> {
    await this.load();
    return Object.values(this.data.grants).find((g) => g.accessHash === hash);
  }

  async findByRefresh(hash: string): Promise<{ grant: Grant; reused: boolean } | undefined> {
    await this.load();
    for (const g of Object.values(this.data.grants)) {
      if (g.refreshHash === hash) return { grant: g, reused: false };
      if (g.prevRefreshHash === hash) return { grant: g, reused: true };
    }
    return undefined;
  }

  /** Revoga a concessão e apaga os hashes dos tokens. */
  async revoke(id: string, reason: string): Promise<boolean> {
    await this.load();
    const g = this.data.grants[id];
    if (!g || g.revokedAt) return false;
    g.revokedAt = this.now();
    g.revokedReason = reason;
    g.accessHash = null;
    g.refreshHash = null;
    g.prevRefreshHash = null;
    await this.persist();
    return true;
  }

  async touch(g: Grant): Promise<void> {
    const t = this.now();
    const stale = !g.lastUsedAt || t - g.lastUsedAt > 60_000;
    g.lastUsedAt = t;
    if (stale) await this.persist();
  }

  async save(): Promise<void> {
    await this.persist();
  }

  async activeGrants(): Promise<Grant[]> {
    await this.load();
    return Object.values(this.data.grants)
      .filter((g) => this.isActive(g))
      .sort((a, b) => b.createdAt - a.createdAt);
  }
}

export interface AuditEntry {
  t: string;
  ev: string;
  [k: string]: unknown;
}

/** Registro de auditoria em JSON por linha. Nunca grava tokens, códigos nem conteúdo de PR. */
export class AuditLog {
  private chain: Promise<unknown> = Promise.resolve();
  constructor(private file: string) {}

  write(ev: string, fields: Record<string, unknown> = {}): Promise<void> {
    const line = JSON.stringify({ t: new Date().toISOString(), ev, ...fields }) + "\n";
    const run = async () => {
      await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
      try {
        if ((await fs.stat(this.file)).size > 1_000_000) await fs.rename(this.file, this.file + ".1");
      } catch {
        /* sem arquivo ainda */
      }
      await fs.appendFile(this.file, line, { mode: 0o600 });
    };
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => undefined);
    return next.catch(() => undefined);
  }

  async tail(n = 40): Promise<AuditEntry[]> {
    await this.chain;
    try {
      const lines = (await fs.readFile(this.file, "utf8")).trim().split("\n").slice(-n);
      return lines.flatMap((l) => {
        try {
          return [JSON.parse(l) as AuditEntry];
        } catch {
          return [];
        }
      });
    } catch {
      return [];
    }
  }
}
