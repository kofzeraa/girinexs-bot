import crypto from "node:crypto";

/* ------------------------------------------------------------------ */
/* Criptografia de segredos em repouso (AES-256-GCM)                   */
/* ENCRYPTION_KEY = 32 bytes em base64 (openssl rand -base64 32)       */
/* ------------------------------------------------------------------ */

function getKey(): Buffer {
  const raw = process.env.ENCRYPTION_KEY;
  if (!raw) throw new Error("ENCRYPTION_KEY não configurada");
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error("ENCRYPTION_KEY deve ter 32 bytes em base64");
  return key;
}

export interface EncryptedPayload {
  ciphertext: string; // base64
  iv: string; // base64
  authTag: string; // base64
}

export function encryptSecret(plain: string): EncryptedPayload {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return {
    ciphertext: enc.toString("base64"),
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
  };
}

export function decryptSecret(p: EncryptedPayload): string {
  const decipher = crypto.createDecipheriv("aes-256-gcm", getKey(), Buffer.from(p.iv, "base64"));
  decipher.setAuthTag(Buffer.from(p.authTag, "base64"));
  const dec = Buffer.concat([decipher.update(Buffer.from(p.ciphertext, "base64")), decipher.final()]);
  return dec.toString("utf8");
}

/** Mostra apenas os 4 últimos caracteres — nunca devolver o segredo completo. */
export function maskSecret(secret: string): string {
  return secret.length <= 4 ? "****" : `${"*".repeat(8)}${secret.slice(-4)}`;
}

/* ------------------------------------------------------------------ */
/* Permissões Discord                                                  */
/* ------------------------------------------------------------------ */

export const DISCORD_PERMS = {
  ADMINISTRATOR: 1n << 3n,
  MANAGE_GUILD: 1n << 5n,
} as const;

export function canManageGuild(permissions: string | bigint, owner: boolean): boolean {
  if (owner) return true;
  const p = typeof permissions === "bigint" ? permissions : BigInt(permissions);
  return (p & DISCORD_PERMS.ADMINISTRATOR) !== 0n || (p & DISCORD_PERMS.MANAGE_GUILD) !== 0n;
}

/* ------------------------------------------------------------------ */
/* Planos, limites e direito de acesso (entitlement)                   */
/* ------------------------------------------------------------------ */

export type PlanTier = "FREE" | "PREMIUM" | "BUSINESS";
export type SubscriptionStatus =
  | "pending"
  | "authorized"
  | "paused"
  | "cancelled"
  | "payment_failed"
  | "expired";

export interface PlanLimits {
  maxGuilds: number;
  aiMessagesPerDay: number;
  advancedSecurity: boolean;
  advancedTickets: boolean;
  customization: boolean;
  detailedStats: boolean;
  customBotInstance: boolean;
}

export const DEFAULT_PLAN_LIMITS: Record<PlanTier, PlanLimits> = {
  FREE: {
    maxGuilds: 1,
    aiMessagesPerDay: 0,
    advancedSecurity: false,
    advancedTickets: false,
    customization: false,
    detailedStats: false,
    customBotInstance: false,
  },
  PREMIUM: {
    maxGuilds: 1,
    aiMessagesPerDay: 500,
    advancedSecurity: true,
    advancedTickets: true,
    customization: true,
    detailedStats: true,
    customBotInstance: false,
  },
  BUSINESS: {
    maxGuilds: 5,
    aiMessagesPerDay: 5000,
    advancedSecurity: true,
    advancedTickets: true,
    customization: true,
    detailedStats: true,
    customBotInstance: true,
  },
};

export interface EntitlementInput {
  status: SubscriptionStatus;
  currentPeriodEnd: Date | null;
  /** Dias de tolerância após falha de pagamento (configurável). */
  graceDays: number;
  /** Política para assinatura pausada. */
  pausedPolicy: "keep_until_period_end" | "revoke";
  lastFailedAt?: Date | null;
  now?: Date;
}

/**
 * Decide se a assinatura dá direito ao plano pago AGORA.
 * Regras do módulo de pagamento:
 *  - pending            -> nunca libera
 *  - authorized         -> libera se houver período pago vigente
 *  - paused             -> política configurável
 *  - cancelled          -> mantém até o fim do período já pago
 *  - payment_failed     -> tolerância configurável a partir da falha
 *  - expired            -> não libera
 * O redirecionamento do checkout NUNCA entra aqui: só o estado
 * confirmado no banco (atualizado pelo webhook + consulta à API).
 */
export function hasPaidAccess(i: EntitlementInput): boolean {
  const now = i.now ?? new Date();
  const periodValid = !!i.currentPeriodEnd && i.currentPeriodEnd.getTime() > now.getTime();
  switch (i.status) {
    case "pending":
    case "expired":
      return false;
    case "authorized":
      return periodValid;
    case "paused":
      return i.pausedPolicy === "keep_until_period_end" && periodValid;
    case "cancelled":
      return periodValid;
    case "payment_failed": {
      if (periodValid) return true;
      if (!i.lastFailedAt) return false;
      const graceEnd = i.lastFailedAt.getTime() + i.graceDays * 86_400_000;
      return graceEnd > now.getTime();
    }
    default:
      return false;
  }
}

/* ------------------------------------------------------------------ */
/* Logger estruturado (JSON) com redação de segredos                   */
/* ------------------------------------------------------------------ */

const SENSITIVE = /(token|secret|password|authorization|api[-_]?key|access[-_]?token)/i;

function redact(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SENSITIVE.test(k) ? "[REDACTED]" : redact(v, depth + 1);
  }
  return out;
}

export function log(level: "info" | "warn" | "error", msg: string, extra?: Record<string, unknown>) {
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...(redact(extra ?? {}) as object) });
  (level === "error" ? console.error : console.log)(line);
}

/* ------------------- validação da assinatura do webhook ------------------- */

/**
 * Valida o header x-signature conforme a documentação do Mercado Pago:
 * manifest = "id:<data.id>;request-id:<x-request-id>;ts:<ts>;" com HMAC-SHA256
 * usando a "assinatura secreta" do webhook. Falha fechada: sem secret => inválido.
 */
export function verifyWebhookSignature(opts: {
  secret: string | null;
  signatureHeader: string | undefined;
  requestId: string | undefined;
  dataId: string | undefined;
}): boolean {
  const { secret, signatureHeader, requestId, dataId } = opts;
  if (!secret || !signatureHeader || !requestId || !dataId) return false;
  const parts = Object.fromEntries(
    signatureHeader.split(",").map((kv) => {
      const [k, ...v] = kv.trim().split("=");
      return [k, v.join("=")];
    }),
  ) as Record<string, string>;
  if (!parts.ts || !parts.v1) return false;
  const id = /^[a-z0-9]+$/i.test(dataId) ? dataId.toLowerCase() : dataId;
  const manifest = `id:${id};request-id:${requestId};ts:${parts.ts};`;
  const expected = crypto.createHmac("sha256", secret).update(manifest).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(parts.v1);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
