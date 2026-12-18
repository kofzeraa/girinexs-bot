import { asJson, prisma } from "@girinexs/db";
import { decryptSecret, encryptSecret, type EncryptedPayload } from "@girinexs/shared";
import { env } from "../env";

const MP = "https://api.mercadopago.com";

export interface MpConfig {
  accessToken: string | null;
  publicKey: string | null;
  webhookSecret: string | null;
  environment: "sandbox" | "production";
  lastCheckedAt: string | null;
  lastCheckOk: boolean | null;
  accountId: string | null;
}

interface StoredMp {
  accessTokenEnc?: EncryptedPayload;
  webhookSecretEnc?: EncryptedPayload;
  publicKey?: string;
  environment?: "sandbox" | "production";
  lastCheckedAt?: string;
  lastCheckOk?: boolean;
  accountId?: string;
}

/** Credenciais salvas pelo painel Master têm prioridade; o ambiente é o fallback. */
export async function getMpConfig(): Promise<MpConfig> {
  const row = await prisma.platformSetting.findUnique({ where: { key: "mercadopago" } });
  const s = (row?.value as StoredMp | undefined) ?? {};
  return {
    accessToken: s.accessTokenEnc ? decryptSecret(s.accessTokenEnc) : env.MERCADOPAGO_ACCESS_TOKEN ?? null,
    publicKey: s.publicKey ?? env.MERCADOPAGO_PUBLIC_KEY ?? null,
    webhookSecret: s.webhookSecretEnc ? decryptSecret(s.webhookSecretEnc) : env.MERCADOPAGO_WEBHOOK_SECRET ?? null,
    environment: s.environment ?? env.MERCADOPAGO_ENVIRONMENT,
    lastCheckedAt: s.lastCheckedAt ?? null,
    lastCheckOk: s.lastCheckOk ?? null,
    accountId: s.accountId ?? null,
  };
}

export async function saveMpConfig(input: {
  accessToken?: string;
  publicKey?: string;
  webhookSecret?: string;
  environment?: "sandbox" | "production";
}) {
  const row = await prisma.platformSetting.findUnique({ where: { key: "mercadopago" } });
  const cur = (row?.value as StoredMp | undefined) ?? {};
  const next: StoredMp = { ...cur };
  if (input.accessToken) next.accessTokenEnc = encryptSecret(input.accessToken);
  if (input.webhookSecret) next.webhookSecretEnc = encryptSecret(input.webhookSecret);
  if (input.publicKey !== undefined) next.publicKey = input.publicKey;
  if (input.environment) next.environment = input.environment;
  await prisma.platformSetting.upsert({
    where: { key: "mercadopago" },
    update: { value: asJson(next) },
    create: { key: "mercadopago", value: asJson(next) },
  });
}

async function markCheck(ok: boolean, accountId?: string) {
  const row = await prisma.platformSetting.findUnique({ where: { key: "mercadopago" } });
  const cur = (row?.value as StoredMp | undefined) ?? {};
  const next = { ...cur, lastCheckedAt: new Date().toISOString(), lastCheckOk: ok, accountId: accountId ?? cur.accountId };
  await prisma.platformSetting.upsert({
    where: { key: "mercadopago" },
    update: { value: asJson(next) },
    create: { key: "mercadopago", value: asJson(next) },
  });
}

export class MpError extends Error {
  constructor(public status: number, public body: unknown, msg: string) {
    super(msg);
  }
}

async function mp<T>(
  method: string,
  path: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {},
): Promise<T> {
  const cfg = await getMpConfig();
  if (!cfg.accessToken) throw new MpError(503, null, "Mercado Pago não configurado");
  const res = await fetch(`${MP}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${cfg.accessToken}`,
      "Content-Type": "application/json",
      ...extraHeaders,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) throw new MpError(res.status, data, `Mercado Pago ${res.status} em ${method} ${path}`);
  return data as T;
}

/* --------------------------- tipos mínimos --------------------------- */

export interface MpPreapprovalPlan {
  id: string;
  reason: string;
  status?: string;
  auto_recurring: { frequency: number; frequency_type: string; transaction_amount: number; currency_id: string };
}

export interface MpPreapproval {
  id: string;
  status: "pending" | "authorized" | "paused" | "cancelled" | string;
  external_reference?: string;
  preapproval_plan_id?: string;
  payer_email?: string;
  init_point?: string;
  next_payment_date?: string;
  date_created?: string;
  auto_recurring?: { transaction_amount?: number };
}

export interface MpAuthorizedPayment {
  id: number | string;
  preapproval_id?: string;
  status?: string;
  transaction_amount?: number;
  payment?: { id?: number | string; status?: string };
}

export interface MpPayment {
  id: number;
  status: string;
  status_detail?: string;
  transaction_amount: number;
  currency_id?: string;
  payment_method_id?: string;
  payment_type_id?: string;
  date_approved?: string | null;
  external_reference?: string | null;
  metadata?: Record<string, unknown> | null;
  point_of_interaction?: { transaction_data?: { qr_code?: string; qr_code_base64?: string; ticket_url?: string } };
}

/* ----------------------------- chamadas ------------------------------ */

export async function testConnection(): Promise<{ ok: boolean; accountId?: string; error?: string }> {
  try {
    const me = await mp<{ id: number }>("GET", "/users/me");
    await markCheck(true, String(me.id));
    return { ok: true, accountId: String(me.id) };
  } catch (e) {
    await markCheck(false).catch(() => undefined);
    return { ok: false, error: e instanceof MpError ? `HTTP ${e.status}` : "falha de rede" };
  }
}

export const createPreapprovalPlan = (p: {
  reason: string;
  frequency: number;
  frequencyType: string;
  amount: number;
  backUrl: string;
}) =>
  mp<MpPreapprovalPlan>("POST", "/preapproval_plan", {
    reason: p.reason,
    back_url: p.backUrl,
    auto_recurring: {
      frequency: p.frequency,
      frequency_type: p.frequencyType,
      transaction_amount: p.amount,
      currency_id: "BRL",
    },
  });

export const updatePreapprovalPlan = (
  id: string,
  p: { reason: string; frequency: number; frequencyType: string; amount: number; backUrl: string },
) =>
  mp<MpPreapprovalPlan>("PUT", `/preapproval_plan/${id}`, {
    reason: p.reason,
    back_url: p.backUrl,
    auto_recurring: {
      frequency: p.frequency,
      frequency_type: p.frequencyType,
      transaction_amount: p.amount,
      currency_id: "BRL",
    },
  });

export const getPreapprovalPlan = (id: string) => mp<MpPreapprovalPlan>("GET", `/preapproval_plan/${id}`);

export const createPreapproval = (p: {
  planId: string;
  reason: string;
  externalReference: string;
  payerEmail: string;
  backUrl: string;
}) =>
  mp<MpPreapproval>("POST", "/preapproval", {
    preapproval_plan_id: p.planId,
    reason: p.reason,
    external_reference: p.externalReference,
    payer_email: p.payerEmail,
    back_url: p.backUrl,
    status: "pending",
  });

export const getPreapproval = (id: string) => mp<MpPreapproval>("GET", `/preapproval/${id}`);

export const setPreapprovalStatus = (id: string, status: "cancelled" | "paused" | "authorized") =>
  mp<MpPreapproval>("PUT", `/preapproval/${id}`, { status });

export const getAuthorizedPayment = (id: string) => mp<MpAuthorizedPayment>("GET", `/authorized_payments/${id}`);

export const getPayment = (id: string | number) => mp<MpPayment>("GET", `/v1/payments/${id}`);

export const createPixPayment = (p: {
  amount: number;
  description: string;
  payerEmail: string;
  externalReference: string;
  notificationUrl: string;
  idempotencyKey: string;
}) =>
  mp<MpPayment>(
    "POST",
    "/v1/payments",
    {
      transaction_amount: p.amount,
      description: p.description,
      payment_method_id: "pix",
      payer: { email: p.payerEmail },
      external_reference: p.externalReference,
      notification_url: p.notificationUrl,
    },
    { "X-Idempotency-Key": p.idempotencyKey },
  );

export { verifyWebhookSignature } from "@girinexs/shared";
