import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Prisma, asJson, prisma } from "@girinexs/db";
import { env } from "../env";
import { getBillingPolicy } from "../lib/entitlement";
import {
  createPreapprovalPlan, getMpConfig, saveMpConfig, testConnection, updatePreapprovalPlan, MpError,
} from "../lib/mp";
import { audit, requireMaster } from "../lib/session";
import { MODULE_KEYS } from "./auth";

const planSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]{2,40}$/),
  name: z.string().min(2).max(60),
  description: z.string().max(500).nullable().optional(),
  tier: z.enum(["FREE", "PREMIUM", "BUSINESS"]),
  priceCents: z.number().int().min(0).max(100_000_00),
  frequency: z.number().int().min(1).max(12).default(1),
  frequencyType: z.enum(["months", "days"]).default("months"),
  features: z.array(z.string().max(120)).max(30).default([]),
  limits: z.record(z.union([z.number(), z.boolean()])).default({}),
  active: z.boolean().default(false),
  sortOrder: z.number().int().default(0),
});

export async function adminRoutes(app: FastifyInstance) {
  const g = { preHandler: requireMaster };

  app.get("/api/admin/overview", g, async () => {
    const [users, guilds, botGuilds, activeSubs, openTickets, cases] = await Promise.all([
      prisma.user.count(), prisma.discordGuild.count(), prisma.discordGuild.count({ where: { botPresent: true } }),
      prisma.subscription.count({ where: { status: "authorized" } }),
      prisma.ticket.count({ where: { status: "open" } }), prisma.moderationCase.count(),
    ]);
    return { users, guilds, botGuilds, activeSubs, openTickets, cases };
  });

  app.get("/api/admin/users", g, async (req) => {
    const { q } = req.query as { q?: string };
    return prisma.user.findMany({
      where: q ? { OR: [{ username: { contains: q, mode: "insensitive" } }, { discordId: q }] } : undefined,
      orderBy: { createdAt: "desc" }, take: 100,
      select: { id: true, discordId: true, username: true, isMaster: true, blocked: true, createdAt: true },
    });
  });

  app.post("/api/admin/users/:id/block", g, async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = z.object({ blocked: z.boolean() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Dados inválidos" });
    if (id === req.appUser!.id) return reply.code(400).send({ error: "Você não pode bloquear a si mesmo" });
    const u = await prisma.user.update({ where: { id }, data: { blocked: b.data.blocked } });
    await audit(req, "admin.user.block", { metadata: { target: id, blocked: u.blocked } });
    return { id: u.id, blocked: u.blocked };
  });

  app.get("/api/admin/guilds", g, async () =>
    prisma.discordGuild.findMany({ orderBy: { installedAt: "desc" }, take: 200,
      select: { id: true, name: true, memberCount: true, botPresent: true, suspended: true, customBotId: true, installedAt: true } }));

  app.post("/api/admin/guilds/:id/suspend", g, async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = z.object({ suspended: z.boolean() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Dados inválidos" });
    const r = await prisma.discordGuild.update({ where: { id }, data: { suspended: b.data.suspended } });
    await audit(req, "admin.guild.suspend", { guildId: id, metadata: { suspended: r.suspended } });
    return { id, suspended: r.suspended };
  });

  /* ------------------------------ módulos globais ------------------------------ */
  app.get("/api/admin/modules", g, async () => {
    const row = await prisma.platformSetting.findUnique({ where: { key: "disabled_modules" } });
    const off = new Set((row?.value as string[] | undefined) ?? []);
    return MODULE_KEYS.map((key) => ({ key, enabled: !off.has(key) }));
  });
  app.put("/api/admin/modules/:key", g, async (req, reply) => {
    const { key } = req.params as { key: string };
    const b = z.object({ enabled: z.boolean() }).safeParse(req.body);
    if (!b.success || !(MODULE_KEYS as readonly string[]).includes(key)) return reply.code(400).send({ error: "Dados inválidos" });
    const row = await prisma.platformSetting.findUnique({ where: { key: "disabled_modules" } });
    const off = new Set((row?.value as string[] | undefined) ?? []);
    b.data.enabled ? off.delete(key) : off.add(key);
    await prisma.platformSetting.upsert({ where: { key: "disabled_modules" }, update: { value: [...off] }, create: { key: "disabled_modules", value: [...off] } });
    await audit(req, "admin.module.global", { metadata: { key, enabled: b.data.enabled } });
    return { key, enabled: b.data.enabled };
  });

  /* ---------------------------------- planos ---------------------------------- */
  app.get("/api/admin/plans", g, async () => prisma.plan.findMany({ orderBy: { sortOrder: "asc" } }));

  app.post("/api/admin/plans", g, async (req, reply) => {
    const p = planSchema.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: "Dados inválidos", issues: p.error.issues });
    const plan = await prisma.plan.create({ data: { ...p.data, limits: asJson(p.data.limits), features: asJson(p.data.features) } });
    await audit(req, "admin.plan.create", { metadata: { planId: plan.id } });
    return plan;
  });

  app.put("/api/admin/plans/:id", g, async (req, reply) => {
    const { id } = req.params as { id: string };
    const p = planSchema.partial().safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: "Dados inválidos", issues: p.error.issues });
    const plan = await prisma.plan.update({ where: { id }, data: { ...p.data, limits: p.data.limits === undefined ? undefined : asJson(p.data.limits), features: p.data.features === undefined ? undefined : asJson(p.data.features) } });
    await audit(req, "admin.plan.update", { metadata: { planId: id } });
    return plan;
  });

  /** Cria (POST /preapproval_plan) ou atualiza (PUT) o plano no Mercado Pago. */
  app.post("/api/admin/plans/:id/sync-mp", g, async (req, reply) => {
    const { id } = req.params as { id: string };
    const plan = await prisma.plan.findUnique({ where: { id } });
    if (!plan) return reply.code(404).send({ error: "Plano não encontrado" });
    if (plan.tier === "FREE" || plan.priceCents <= 0) return reply.code(400).send({ error: "Planos gratuitos não são enviados ao Mercado Pago" });
    const args = { reason: `${plan.name} — Girinexs BOT`, frequency: plan.frequency, frequencyType: plan.frequencyType,
      amount: plan.priceCents / 100, backUrl: `${env.APP_BASE_URL}/billing/return` };
    try {
      const remote = plan.mercadopagoPlanId ? await updatePreapprovalPlan(plan.mercadopagoPlanId, args) : await createPreapprovalPlan(args);
      const saved = await prisma.plan.update({ where: { id }, data: { mercadopagoPlanId: remote.id } });
      await audit(req, "admin.plan.sync_mp", { metadata: { planId: id, mpPlanId: remote.id } });
      return { mercadopagoPlanId: saved.mercadopagoPlanId };
    } catch (e) {
      return reply.code(502).send({ error: "Mercado Pago recusou a operação", status: e instanceof MpError ? e.status : 0 });
    }
  });

  /* ------------------------ Gateway: Mercado Pago ------------------------ */
  app.get("/api/admin/mercadopago", g, async () => {
    const c = await getMpConfig();
    return {
      hasAccessToken: !!c.accessToken, hasPublicKey: !!c.publicKey, hasWebhookSecret: !!c.webhookSecret,
      publicKey: c.publicKey, environment: c.environment, webhookUrl: `${env.APP_BASE_URL}/api/webhooks/mercadopago`,
      lastCheckedAt: c.lastCheckedAt, lastCheckOk: c.lastCheckOk, accountId: c.accountId,
    };
  });

  app.put("/api/admin/mercadopago", g, async (req, reply) => {
    const b = z.object({
      accessToken: z.string().min(10).optional(), publicKey: z.string().optional(),
      webhookSecret: z.string().min(8).optional(), environment: z.enum(["sandbox", "production"]).optional(),
    }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Dados inválidos" });
    await saveMpConfig(b.data);
    await audit(req, "admin.mercadopago.update", { metadata: { fields: Object.keys(b.data) } }); // nunca registra valores
    return { ok: true };
  });

  app.post("/api/admin/mercadopago/test", g, async () => testConnection());

  /* ------------------------------ política de cobrança ------------------------------ */
  app.get("/api/admin/billing-policy", g, async () => getBillingPolicy());
  app.put("/api/admin/billing-policy", g, async (req, reply) => {
    const b = z.object({ graceDays: z.number().int().min(0).max(30), pausedPolicy: z.enum(["keep_until_period_end", "revoke"]) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Dados inválidos" });
    await prisma.platformSetting.upsert({ where: { key: "billing_policy" }, update: { value: b.data }, create: { key: "billing_policy", value: b.data } });
    await audit(req, "admin.billing_policy.update", { metadata: b.data });
    return b.data;
  });

  /* ---------------------------------- financeiro ---------------------------------- */
  app.get("/api/admin/finance", g, async () => {
    const som = new Date(); som.setDate(1); som.setHours(0, 0, 0, 0);
    const [total, month, byStatus, subsByStatus, topPlans, premiumGuilds] = await Promise.all([
      prisma.payment.aggregate({ where: { status: "approved" }, _sum: { amountCents: true } }),
      prisma.payment.aggregate({ where: { status: "approved", paidAt: { gte: som } }, _sum: { amountCents: true } }),
      prisma.payment.groupBy({ by: ["status"], _count: true }),
      prisma.subscription.groupBy({ by: ["status"], _count: true }),
      prisma.subscription.groupBy({ by: ["planId"], where: { status: "authorized" }, _count: true, orderBy: { _count: { planId: "desc" } }, take: 5 }),
      prisma.subscription.findMany({ where: { status: "authorized", currentPeriodEnd: { gt: new Date() } }, distinct: ["guildId"], select: { guildId: true } }),
    ]);
    const plans = await prisma.plan.findMany({ where: { id: { in: topPlans.map((t) => t.planId) } }, select: { id: true, name: true } });
    return {
      revenueTotalCents: total._sum.amountCents ?? 0,
      revenueMonthCents: month._sum.amountCents ?? 0,
      payments: Object.fromEntries(byStatus.map((s) => [s.status, s._count])),
      subscriptions: Object.fromEntries(subsByStatus.map((s) => [s.status, s._count])),
      premiumClients: premiumGuilds.length,
      topPlans: topPlans.map((t) => ({ plan: plans.find((p) => p.id === t.planId)?.name ?? t.planId, count: t._count })),
    };
  });

  app.get("/api/admin/transactions", g, async (req) => {
    const q = req.query as { from?: string; to?: string; status?: string; planId?: string; client?: string; page?: string };
    const where: Prisma.PaymentWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.planId ? { planId: q.planId } : {}),
      ...((q.from || q.to) ? { createdAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) } } : {}),
      ...(q.client ? { user: { OR: [{ username: { contains: q.client, mode: "insensitive" } }, { discordId: q.client }] } } : {}),
    };
    const take = 25, skip = (Math.max(1, Number(q.page) || 1) - 1) * take;
    const [rows, total] = await Promise.all([
      prisma.payment.findMany({ where, orderBy: { createdAt: "desc" }, take, skip, include: { user: { select: { username: true, discordId: true } }, guild: { select: { name: true } } } }),
      prisma.payment.count({ where }),
    ]);
    const planNames = new Map((await prisma.plan.findMany({ select: { id: true, name: true } })).map((p) => [p.id, p.name]));
    return {
      total,
      items: rows.map((r) => ({
        id: r.id, client: r.user.username, guild: r.guild.name, plan: r.planId ? planNames.get(r.planId) ?? null : null,
        amountCents: r.amountCents, method: r.paymentMethod, status: r.status, externalPaymentId: r.externalPaymentId, date: r.paidAt ?? r.createdAt,
      })),
    };
  });

  /* ------------------------------- cupons (cadastro) ------------------------------- */
  app.get("/api/admin/coupons", g, async () => prisma.coupon.findMany({ orderBy: { createdAt: "desc" } }));
  app.post("/api/admin/coupons", g, async (req, reply) => {
    const b = z.object({ code: z.string().min(3).max(30).toUpperCase(), percentOff: z.number().int().min(1).max(100).optional(),
      amountOffCents: z.number().int().min(1).optional(), maxUses: z.number().int().min(1).optional(), expiresAt: z.coerce.date().optional() }).safeParse(req.body);
    if (!b.success || (!b.data.percentOff && !b.data.amountOffCents)) return reply.code(400).send({ error: "Dados inválidos" });
    return prisma.coupon.create({ data: b.data });
  });

  /* ------------------------------ logs, saúde, instâncias ------------------------------ */
  app.get("/api/admin/audit", g, async () =>
    prisma.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 200 }));

  app.get("/api/admin/webhook-events", g, async (req) => {
    const { status } = req.query as { status?: string };
    return prisma.webhookEvent.findMany({ where: status ? { processingStatus: status } : undefined, orderBy: { receivedAt: "desc" }, take: 100 });
  });

  app.get("/api/admin/custom-bots", g, async () =>
    prisma.customBotInstance.findMany({ orderBy: { createdAt: "desc" }, include: { credential: { select: { last4: true, rotatedAt: true } } } }));

  app.get("/api/admin/health", g, async () => {
    let db = false;
    try { await prisma.$queryRaw`SELECT 1`; db = true; } catch { /* db fora */ }
    const beat = await prisma.platformSetting.findUnique({ where: { key: "bot_heartbeat" } });
    const hb = beat?.value as { at?: string; guilds?: number; pingMs?: number; customInstances?: number } | undefined;
    const mp = await getMpConfig();
    return {
      api: { ok: true, uptimeSec: Math.round(process.uptime()) },
      database: { ok: db },
      bot: { ok: !!hb?.at && Date.now() - new Date(hb.at).getTime() < 90_000, lastHeartbeat: hb?.at ?? null, guilds: hb?.guilds ?? null, pingMs: hb?.pingMs ?? null, customInstances: hb?.customInstances ?? 0 },
      mercadopago: { configured: !!mp.accessToken, lastCheckOk: mp.lastCheckOk, lastCheckedAt: mp.lastCheckedAt, environment: mp.environment },
    };
  });
}
