import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "@girinexs/db";
import { log } from "@girinexs/shared";
import { env } from "../env";
import {
  syncAuthorizedPayment, syncPayment, syncPlan, syncPreapproval,
} from "../lib/billing-sync";
import { getGuildEntitlement } from "../lib/entitlement";
import {
  MpError, createPixPayment, createPreapproval, getMpConfig,
  setPreapprovalStatus, verifyWebhookSignature,
} from "../lib/mp";
import { audit, requireGuildAccess, requireUser, syncUserGuilds } from "../lib/session";
import { canManageGuild } from "@girinexs/shared";

function mpErr(e: unknown) {
  if (e instanceof MpError) return { code: e.status >= 500 ? 502 : 400, error: "Erro no Mercado Pago", status: e.status };
  return { code: 500, error: "Erro interno", status: 0 };
}

/** Garante que o usuário pode contratar para o servidor informado. */
async function assertCanBuy(userId: string, isMaster: boolean, guildId: string) {
  const g = await prisma.discordGuild.findUnique({ where: { id: guildId } });
  if (!g || g.suspended) return false;
  if (isMaster) return true;
  const guilds = await syncUserGuilds(userId);
  const mine = guilds.find((x) => x.id === guildId);
  return !!mine && canManageGuild(mine.permissions, mine.owner);
}

export async function billingRoutes(app: FastifyInstance) {
  /* ------------------------ catálogo público ------------------------ */
  app.get("/api/plans", async () => {
    const plans = await prisma.plan.findMany({ where: { active: true }, orderBy: { sortOrder: "asc" } });
    return plans.map((p) => ({
      id: p.id, slug: p.slug, name: p.name, description: p.description, tier: p.tier,
      priceCents: p.priceCents, currency: p.currency, frequency: p.frequency, frequencyType: p.frequencyType,
      features: p.features, limits: p.limits,
      purchasable: p.tier !== "FREE" && !!p.mercadopagoPlanId && p.priceCents > 0,
    }));
  });

  /* --------------------------- checkout --------------------------- */
  app.post("/api/billing/checkout", { preHandler: requireUser }, async (req, reply) => {
    const body = z.object({
      planId: z.string().min(1), guildId: z.string().regex(/^\d+$/),
      payerEmail: z.string().email().optional(),
    }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Dados inválidos" });
    const { planId, guildId } = body.data;
    const user = req.appUser!;

    if (!(await assertCanBuy(user.id, user.isMaster, guildId))) return reply.code(403).send({ error: "Sem permissão neste servidor" });
    const plan = await prisma.plan.findUnique({ where: { id: planId } });
    if (!plan || !plan.active || plan.tier === "FREE" || !plan.mercadopagoPlanId) {
      return reply.code(400).send({ error: "Plano indisponível para contratação" });
    }
    const email = body.data.payerEmail ?? user.email;
    if (!email) return reply.code(400).send({ error: "Informe o e-mail do pagador" });

    const dup = await prisma.subscription.findFirst({
      where: { guildId, planId, status: { in: ["authorized", "pending"] }, mercadopagoSubscriptionId: { not: null }, createdAt: { gt: new Date(Date.now() - 10 * 60_000) } },
    });
    if (dup?.status === "pending") return reply.code(409).send({ error: "Já existe uma contratação pendente recente para este plano" });

    const sub = await prisma.subscription.create({
      data: { userId: user.id, guildId, planId, status: "pending", amountCents: plan.priceCents },
    });
    try {
      const pre = await createPreapproval({
        planId: plan.mercadopagoPlanId, reason: `${plan.name} — Girinexs BOT`,
        externalReference: `sub:${sub.id}`, payerEmail: email,
        backUrl: `${env.APP_BASE_URL}/billing/return?sub=${sub.id}`,
      });
      await prisma.subscription.update({ where: { id: sub.id }, data: { mercadopagoSubscriptionId: pre.id } });
      await audit(req, "billing.checkout.created", { guildId, metadata: { subscriptionId: sub.id } });
      return { subscriptionId: sub.id, checkoutUrl: pre.init_point };
    } catch (e) {
      await prisma.subscription.delete({ where: { id: sub.id } }).catch(() => undefined);
      const r = mpErr(e);
      log("error", "falha ao criar preapproval", { status: r.status });
      return reply.code(r.code).send({ error: r.error });
    }
  });

  /**
   * Página de retorno do checkout. NÃO libera nada: apenas consulta o Mercado Pago
   * e devolve o estado real que o banco passou a ter.
   */
  app.get("/api/billing/return-status", { preHandler: requireUser }, async (req, reply) => {
    const { sub } = req.query as { sub?: string };
    const row = sub ? await prisma.subscription.findUnique({ where: { id: sub } }) : null;
    if (!row || (row.userId !== req.appUser!.id && !req.appUser!.isMaster)) return reply.code(404).send({ error: "Assinatura não encontrada" });
    if (row.mercadopagoSubscriptionId) await syncPreapproval(row.mercadopagoSubscriptionId).catch(() => undefined);
    const fresh = await prisma.subscription.findUniqueOrThrow({ where: { id: row.id } });
    const ent = await getGuildEntitlement(fresh.guildId);
    return { status: fresh.status, premiumActive: ent.tier !== "FREE", message: fresh.status === "pending" ? "Aguardando confirmação do Mercado Pago" : undefined };
  });

  /* ---------------------- Minha assinatura ---------------------- */
  app.get("/api/guilds/:guildId/subscription", { preHandler: requireGuildAccess }, async (req) => {
    const { guildId } = req.params as { guildId: string };
    const [subs, payments, ent] = await Promise.all([
      prisma.subscription.findMany({ where: { guildId }, include: { plan: true }, orderBy: { createdAt: "desc" } }),
      prisma.payment.findMany({ where: { guildId }, orderBy: { createdAt: "desc" }, take: 50 }),
      getGuildEntitlement(guildId),
    ]);
    return {
      entitlement: { tier: ent.tier, accessUntil: ent.accessUntil, limits: ent.limits },
      subscriptions: subs.map((s) => ({
        id: s.id, planName: s.plan.name, tier: s.plan.tier, amountCents: s.amountCents, status: s.status,
        startedAt: s.startedAt, currentPeriodEnd: s.currentPeriodEnd, nextBillingAt: s.nextBillingAt,
        cancelledAt: s.cancelledAt, mercadopagoSubscriptionId: s.mercadopagoSubscriptionId, recurring: !!s.mercadopagoSubscriptionId,
      })),
      payments: payments.map((p) => ({
        id: p.id, amountCents: p.amountCents, currency: p.currency, method: p.paymentMethod, kind: p.kind,
        status: p.status, paidAt: p.paidAt, createdAt: p.createdAt, externalPaymentId: p.externalPaymentId,
      })),
    };
  });

  async function loadSub(req: any, reply: any) {
    const { guildId, subId } = req.params as { guildId: string; subId: string };
    const sub = await prisma.subscription.findFirst({ where: { id: subId, guildId } });
    if (!sub) { reply.code(404).send({ error: "Assinatura não encontrada" }); return null; }
    return sub;
  }

  app.post("/api/guilds/:guildId/subscription/:subId/cancel", { preHandler: requireGuildAccess }, async (req, reply) => {
    const sub = await loadSub(req, reply); if (!sub) return;
    if (!sub.mercadopagoSubscriptionId) return reply.code(400).send({ error: "Pagamentos avulsos via PIX não são recorrentes" });
    try {
      await setPreapprovalStatus(sub.mercadopagoSubscriptionId, "cancelled"); // PUT /preapproval/{id}
      await syncPreapproval(sub.mercadopagoSubscriptionId);
    } catch (e) { const r = mpErr(e); return reply.code(r.code).send({ error: r.error }); }
    await audit(req, "billing.cancel", { guildId: sub.guildId, metadata: { subscriptionId: sub.id } });
    return { ok: true, note: "Acesso mantido até o fim do período já pago" };
  });

  app.post("/api/guilds/:guildId/subscription/:subId/reactivate", { preHandler: requireGuildAccess }, async (req, reply) => {
    const sub = await loadSub(req, reply); if (!sub) return;
    if (!sub.mercadopagoSubscriptionId || sub.status !== "paused") {
      return reply.code(400).send({ error: "Só é possível reativar assinaturas pausadas. Para uma cancelada, contrate novamente." });
    }
    try {
      await setPreapprovalStatus(sub.mercadopagoSubscriptionId, "authorized");
      await syncPreapproval(sub.mercadopagoSubscriptionId);
    } catch (e) { const r = mpErr(e); return reply.code(r.code).send({ error: r.error }); }
    await audit(req, "billing.reactivate", { guildId: sub.guildId, metadata: { subscriptionId: sub.id } });
    return { ok: true };
  });

  /** "Consultar pagamentos": ressincroniza a assinatura direto na API do Mercado Pago. */
  app.post("/api/guilds/:guildId/subscription/:subId/refresh", { preHandler: requireGuildAccess }, async (req, reply) => {
    const sub = await loadSub(req, reply); if (!sub) return;
    if (!sub.mercadopagoSubscriptionId) return { ok: true };
    try { await syncPreapproval(sub.mercadopagoSubscriptionId); } catch (e) { const r = mpErr(e); return reply.code(r.code).send({ error: r.error }); }
    return { ok: true };
  });

  /* ---------------------------- PIX avulso ---------------------------- */
  app.post("/api/billing/pix", { preHandler: requireUser }, async (req, reply) => {
    const body = z.object({ planId: z.string(), guildId: z.string().regex(/^\d+$/), payerEmail: z.string().email().optional() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Dados inválidos" });
    const user = req.appUser!;
    const { planId, guildId } = body.data;
    if (!(await assertCanBuy(user.id, user.isMaster, guildId))) return reply.code(403).send({ error: "Sem permissão neste servidor" });
    const plan = await prisma.plan.findUnique({ where: { id: planId } });
    if (!plan || !plan.active || plan.tier === "FREE" || plan.priceCents <= 0) return reply.code(400).send({ error: "Plano indisponível" });
    const email = body.data.payerEmail ?? user.email;
    if (!email) return reply.code(400).send({ error: "Informe o e-mail do pagador" });

    try {
      const pay = await createPixPayment({
        amount: plan.priceCents / 100, description: `${plan.name} — 1 período (Girinexs BOT)`,
        payerEmail: email, externalReference: `pix|${user.id}|${guildId}|${plan.id}`,
        notificationUrl: `${env.APP_BASE_URL}/api/webhooks/mercadopago`, idempotencyKey: crypto.randomUUID(),
      });
      await prisma.payment.create({
        data: {
          userId: user.id, guildId, planId: plan.id, amountCents: plan.priceCents, paymentMethod: "pix",
          kind: "pix_oneoff", externalPaymentId: String(pay.id), status: pay.status,
        },
      });
      const td = pay.point_of_interaction?.transaction_data;
      await audit(req, "billing.pix.created", { guildId, metadata: { paymentId: pay.id } });
      return { paymentId: String(pay.id), status: pay.status, qrCode: td?.qr_code ?? null, qrCodeBase64: td?.qr_code_base64 ?? null };
    } catch (e) { const r = mpErr(e); return reply.code(r.code).send({ error: r.error }); }
  });

  app.get("/api/billing/pix/:paymentId", { preHandler: requireUser }, async (req, reply) => {
    const { paymentId } = req.params as { paymentId: string };
    const p = await prisma.payment.findUnique({ where: { externalPaymentId: paymentId } });
    if (!p || (p.userId !== req.appUser!.id && !req.appUser!.isMaster)) return reply.code(404).send({ error: "Pagamento não encontrado" });
    try { await syncPayment(paymentId); } catch { /* mantém último estado conhecido */ }
    const fresh = await prisma.payment.findUniqueOrThrow({ where: { externalPaymentId: paymentId } });
    return { status: fresh.status, paidAt: fresh.paidAt };
  });

  /* ---------------------------- WEBHOOK ---------------------------- */
  app.post("/api/webhooks/mercadopago", { config: { rateLimit: { max: 300, timeWindow: "1 minute" } } }, async (req, reply) => {
    const body = (req.body ?? {}) as { type?: string; topic?: string; action?: string; data?: { id?: string | number } };
    const q = req.query as { "data.id"?: string; id?: string; type?: string; topic?: string };
    const type = body.type ?? body.topic ?? q.type ?? q.topic ?? "unknown";
    const dataId = String(body.data?.id ?? q["data.id"] ?? q.id ?? "");

    const cfg = await getMpConfig();
    const valid = verifyWebhookSignature({
      secret: cfg.webhookSecret,
      signatureHeader: req.headers["x-signature"] as string | undefined,
      requestId: req.headers["x-request-id"] as string | undefined,
      dataId,
    });
    if (!valid) {
      log("warn", "webhook Mercado Pago rejeitado: assinatura inválida", { type });
      return reply.code(401).send({ error: "Assinatura inválida" });
    }
    if (!dataId) return reply.code(400).send({ error: "Sem id" });

    // Idempotência: mesma notificação (tipo + id + request-id) nunca é processada duas vezes com sucesso.
    const eventId = `${dataId}:${(req.headers["x-request-id"] as string) ?? body.action ?? ""}`;
    const key = { provider: "mercadopago", eventId, eventType: type };
    let ev = await prisma.webhookEvent.findUnique({ where: { provider_eventId_eventType: key } });
    if (ev?.processingStatus === "processed") return { ok: true, duplicate: true };
    if (!ev) ev = await prisma.webhookEvent.create({ data: { ...key } });

    try {
      // Nunca confia no corpo: cada handler CONSULTA o recurso na API do Mercado Pago.
      switch (type) {
        case "subscription_preapproval": await syncPreapproval(dataId); break;
        case "subscription_authorized_payment": await syncAuthorizedPayment(dataId); break;
        case "subscription_preapproval_plan": await syncPlan(dataId); break;
        case "payment": await syncPayment(dataId); break;
        default:
          await prisma.webhookEvent.update({ where: { id: ev.id }, data: { processingStatus: "ignored", processedAt: new Date() } });
          return { ok: true, ignored: true };
      }
      await prisma.webhookEvent.update({ where: { id: ev.id }, data: { processingStatus: "processed", processedAt: new Date(), error: null } });
      return { ok: true };
    } catch (e) {
      await prisma.webhookEvent.update({ where: { id: ev.id }, data: { processingStatus: "failed", error: e instanceof Error ? e.message.slice(0, 300) : "erro" } });
      log("error", "falha ao processar webhook", { type });
      return reply.code(500).send({ error: "Falha ao processar; o Mercado Pago tentará novamente" });
    }
  });
}
