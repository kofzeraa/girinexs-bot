import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { canManageGuild, decryptSecret, encryptSecret, hasPaidAccess, verifyWebhookSignature } from "../src/index";

const day = 86_400_000;
const now = new Date("2026-12-18T12:00:00Z");
const future = new Date(now.getTime() + 10 * day);
const past = new Date(now.getTime() - 1 * day);
const base = { graceDays: 3, pausedPolicy: "revoke" as const, now };

test("pending nunca libera Premium", () => {
  assert.equal(hasPaidAccess({ ...base, status: "pending", currentPeriodEnd: future }), false);
});
test("authorized libera só com período pago vigente", () => {
  assert.equal(hasPaidAccess({ ...base, status: "authorized", currentPeriodEnd: future }), true);
  assert.equal(hasPaidAccess({ ...base, status: "authorized", currentPeriodEnd: null }), false);
  assert.equal(hasPaidAccess({ ...base, status: "authorized", currentPeriodEnd: past }), false);
});
test("cancelled mantém até o fim do período pago e depois volta ao FREE", () => {
  assert.equal(hasPaidAccess({ ...base, status: "cancelled", currentPeriodEnd: future }), true);
  assert.equal(hasPaidAccess({ ...base, status: "cancelled", currentPeriodEnd: past }), false);
});
test("paused segue a política configurada", () => {
  assert.equal(hasPaidAccess({ ...base, status: "paused", currentPeriodEnd: future }), false);
  assert.equal(hasPaidAccess({ ...base, pausedPolicy: "keep_until_period_end", status: "paused", currentPeriodEnd: future }), true);
});
test("payment_failed respeita a tolerância", () => {
  const failedRecent = new Date(now.getTime() - 1 * day);
  const failedOld = new Date(now.getTime() - 5 * day);
  assert.equal(hasPaidAccess({ ...base, status: "payment_failed", currentPeriodEnd: past, lastFailedAt: failedRecent }), true);
  assert.equal(hasPaidAccess({ ...base, status: "payment_failed", currentPeriodEnd: past, lastFailedAt: failedOld }), false);
});
test("expired não libera", () => {
  assert.equal(hasPaidAccess({ ...base, status: "expired", currentPeriodEnd: future }), false);
});

test("permissões Discord: Administrador ou Gerenciar Servidor ou dono", () => {
  assert.equal(canManageGuild("8", false), true);
  assert.equal(canManageGuild("32", false), true);
  assert.equal(canManageGuild("2048", false), false);
  assert.equal(canManageGuild("0", true), true);
});

test("criptografia AES-GCM ida e volta e detecta adulteração", () => {
  process.env.ENCRYPTION_KEY = crypto.randomBytes(32).toString("base64");
  const enc = encryptSecret("token-super-secreto");
  assert.notEqual(enc.ciphertext, "token-super-secreto");
  assert.equal(decryptSecret(enc), "token-super-secreto");
  assert.throws(() => decryptSecret({ ...enc, authTag: Buffer.alloc(16).toString("base64") }));
});

test("assinatura do webhook Mercado Pago", () => {
  const secret = "segredo-do-webhook";
  const ts = "1734500000", requestId = "req-123", dataId = "ABC123";
  const manifest = `id:${dataId.toLowerCase()};request-id:${requestId};ts:${ts};`;
  const v1 = crypto.createHmac("sha256", secret).update(manifest).digest("hex");
  const header = `ts=${ts},v1=${v1}`;
  assert.equal(verifyWebhookSignature({ secret, signatureHeader: header, requestId, dataId }), true);
  assert.equal(verifyWebhookSignature({ secret: "outro", signatureHeader: header, requestId, dataId }), false);
  assert.equal(verifyWebhookSignature({ secret, signatureHeader: header, requestId, dataId: "OUTRO" }), false);
  assert.equal(verifyWebhookSignature({ secret: null, signatureHeader: header, requestId, dataId }), false);
  assert.equal(verifyWebhookSignature({ secret, signatureHeader: undefined, requestId, dataId }), false);
});
