import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

// TOTP (RFC 6238): o mesmo código de 6 dígitos do Google Authenticator, Authy, 1Password, Microsoft Authenticator etc.

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const STEP_S = 30;
const DIGITS = 6;
/** Aceita o passo atual e 1 passo antes ou depois (relógios um pouco diferentes). */
const WINDOW = 1;
const MAX_FAILS = 10;
const FAIL_WINDOW_MS = 15 * 60_000;
const LOCK_MS = 15 * 60_000;

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error("Segredo base32 inválido.");
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** 160 bits, o tamanho recomendado pelo RFC 4226 para HMAC-SHA1. */
export const newSecret = () => base32Encode(crypto.randomBytes(20));

export function hotp(secret: string, counter: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac("sha1", base32Decode(secret)).update(msg).digest();
  const off = h[h.length - 1]! & 0x0f;
  const bin = ((h[off]! & 0x7f) << 24) | (h[off + 1]! << 16) | (h[off + 2]! << 8) | h[off + 3]!;
  return String(bin % 10 ** DIGITS).padStart(DIGITS, "0");
}

export const stepAt = (ms: number) => Math.floor(ms / 1000 / STEP_S);
export const totpAt = (secret: string, ms: number) => hotp(secret, stepAt(ms));

export function otpauthUri(secret: string, account: string, issuer = "Readner"): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_S}`;
}

/** Devolve o passo que bateu, ou null. Compara em tempo constante. */
export function matchStep(secret: string, input: string, ms: number): number | null {
  const code = input.replace(/\s/g, "");
  if (!/^\d{6}$/.test(code)) return null;
  const now = stepAt(ms);
  let found: number | null = null;
  for (let d = -WINDOW; d <= WINDOW; d++) {
    const expected = Buffer.from(hotp(secret, now + d));
    // Não sai do laço cedo: o tempo de resposta não revela qual passo bateu.
    if (crypto.timingSafeEqual(expected, Buffer.from(code)) && found === null) found = now + d;
  }
  return found;
}

interface TotpData {
  secret: string;
  createdAt: number;
  /** Último passo aceito. Um código nunca vale duas vezes (anti-replay). */
  lastStep: number;
  fails: number[];
  lockedUntil: number;
}

export type TotpResult = { ok: true } | { ok: false; locked: boolean; retryInS?: number };

/**
 * O segredo fica em `totp.json` (modo 0600). O arquivo é relido a cada uso:
 * quem ativa o autenticador pelo terminal não precisa reiniciar o servidor.
 * O cadastro só acontece pelo terminal (`npm run mfa`). Nenhuma rota web cria ou troca o segredo.
 */
export class TotpStore {
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private file: string,
    private now: () => number = Date.now,
  ) {}

  private async read(): Promise<TotpData | null> {
    try {
      const d = JSON.parse(await fs.readFile(this.file, "utf8")) as Partial<TotpData>;
      if (typeof d.secret !== "string" || !/^[A-Z2-7]{16,}$/.test(d.secret)) return null;
      return { secret: d.secret, createdAt: Number(d.createdAt) || 0, lastStep: Number(d.lastStep) || 0, fails: Array.isArray(d.fails) ? d.fails.map(Number) : [], lockedUntil: Number(d.lockedUntil) || 0 };
    } catch {
      return null;
    }
  }

  private async write(d: TotpData) {
    await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(d), { mode: 0o600 });
    await fs.rename(tmp, this.file);
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  async enrolled(): Promise<boolean> {
    return (await this.read()) !== null;
  }

  /** Grava um segredo novo (uso do comando de terminal). */
  enroll(secret: string, lastStep = stepAt(this.now())): Promise<void> {
    return this.serial(() => this.write({ secret, createdAt: this.now(), lastStep, fails: [], lockedUntil: 0 }));
  }

  reset(): Promise<boolean> {
    return this.serial(async () => {
      try {
        await fs.unlink(this.file);
        return true;
      } catch {
        return false;
      }
    });
  }

  verify(input: string): Promise<TotpResult> {
    return this.serial(async () => {
      const d = await this.read();
      if (!d) return { ok: false, locked: false };
      const t = this.now();
      if (d.lockedUntil > t) return { ok: false, locked: true, retryInS: Math.ceil((d.lockedUntil - t) / 1000) };
      const step = matchStep(d.secret, input, t);
      if (step !== null && step > d.lastStep) {
        await this.write({ ...d, lastStep: step, fails: [], lockedUntil: 0 });
        return { ok: true };
      }
      // Errado, ou código já usado: conta como falha. Muitas falhas travam todas as aprovações por um tempo.
      const fails = [...d.fails.filter((x) => x > t - FAIL_WINDOW_MS), t];
      const locked = fails.length >= MAX_FAILS;
      await this.write({ ...d, fails: locked ? [] : fails, lockedUntil: locked ? t + LOCK_MS : 0 });
      return { ok: false, locked, retryInS: locked ? LOCK_MS / 1000 : undefined };
    });
  }
}
