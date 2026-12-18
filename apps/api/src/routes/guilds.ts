import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { asJson, prisma } from "@girinexs/db";
import { encryptSecret } from "@girinexs/shared";
import { botCall } from "../lib/discord";
import { getGuildEntitlement } from "../lib/entitlement";
import { audit, requireGuildAccess } from "../lib/session";
import { MODULE_KEYS } from "./auth";

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const snowflake = z.string().regex(/^\d{15,25}$/);

const configSchema = z.object({
  primaryColor: hex.optional(),
  secondaryColor: hex.optional(),
  displayName: z.string().max(32).nullable().optional(),
  footerText: z.string().max(200).nullable().optional(),
  bannerUrl: z.string().url().max(500).nullable().optional(),
  logChannelId: snowflake.nullable().optional(),
  modRoleIds: z.array(snowflake).max(25).optional(),
  security: z.object({
    antiSpam: z.object({ enabled: z.boolean(), maxMessages: z.number().int().min(2).max(30), perSeconds: z.number().int().min(2).max(60) }).partial().optional(),
    antiLink: z.object({ enabled: z.boolean(), allowedDomains: z.array(z.string().max(100)).max(50) }).partial().optional(),
    antiRaid: z.object({ enabled: z.boolean(), joins: z.number().int().min(3).max(100), perSeconds: z.number().int().min(5).max(120) }).partial().optional(),
    antiBot: z.object({ enabled: z.boolean() }).partial().optional(),
    maxMentions: z.object({ enabled: z.boolean(), limit: z.number().int().min(2).max(50) }).partial().optional(),
  }).optional(),
  ticketConfig: z.object({
    categoryId: snowflake.nullable().optional(),
    supportRoleIds: z.array(snowflake).max(25).optional(),
    panelTitle: z.string().max(100).optional(),
    panelDescription: z.string().max(500).optional(),
    categories: z.array(z.string().max(40)).max(10).optional(),
    maxOpenPerUser: z.number().int().min(1).max(10).optional(),
  }).optional(),
});

const welcomeSchema = z.object({
  enabled: z.boolean().optional(),
  channelId: snowflake.nullable().optional(),
  joinMessage: z.string().max(1500).optional(),
  leaveMessage: z.string().max(1500).nullable().optional(),
  imageUrl: z.string().url().max(500).nullable().optional(),
  autoRoleIds: z.array(snowflake).max(10).optional(),
  useEmbed: z.boolean().optional(),
});

const aiSchema = z.object({
  enabled: z.boolean().optional(),
  provider: z.enum(["openai", "anthropic", "custom"]).nullable().optional(),
  model: z.string().max(80).nullable().optional(),
  apiKey: z.string().min(8).max(300).optional(), // só entrada; nunca devolvida
  clearApiKey: z.boolean().optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().int().min(50).max(4000).optional(),
  personality: z.string().max(1500).nullable().optional(),
  serverRules: z.string().max(6000).nullable().optional(),
  allowedChannels: z.array(snowflake).max(50).optional(),
});

export async function guildRoutes(app: FastifyInstance) {
  const guard = { preHandler: requireGuildAccess };

  app.get("/api/guilds/:guildId/overview", guard, async (req) => {
    const { guildId } = req.params as { guildId: string };
    const [guild, openTickets, cases, warnings, modules, ent, recent] = await Promise.all([
      prisma.discordGuild.findUniqueOrThrow({ where: { id: guildId } }),
      prisma.ticket.count({ where: { guildId, status: "open" } }),
      prisma.moderationCase.count({ where: { guildId } }),
      prisma.warning.count({ where: { guildId, active: true } }),
      prisma.guildModule.findMany({ where: { guildId } }),
      getGuildEntitlement(guildId),
      prisma.auditLog.findMany({ where: { guildId }, orderBy: { createdAt: "desc" }, take: 10 }),
    ]);
    const beat = await prisma.platformSetting.findUnique({ where: { key: "bot_heartbeat" } });
    const at = (beat?.value as { at?: string } | undefined)?.at;
    return {
      guild: { id: guild.id, name: guild.name, icon: guild.icon, memberCount: guild.memberCount, botPresent: guild.botPresent },
      botOnline: !!at && Date.now() - new Date(at).getTime() < 90_000,
      punishments: cases, activeWarnings: warnings, openTickets,
      enabledModules: modules.filter((m) => m.enabled && !m.forcedOff).map((m) => m.key),
      plan: { tier: ent.tier, accessUntil: ent.accessUntil, limits: ent.limits },
      recentActivity: recent.map((a) => ({ action: a.action, at: a.createdAt })),
    };
  });

  /** Canais e cargos reais do servidor, para os seletores do painel. */
  app.get("/api/guilds/:guildId/discord-data", guard, async (req, reply) => {
    const { guildId } = req.params as { guildId: string };
    try {
      const [channels, roles] = await Promise.all([
        botCall<Array<{ id: string; name: string; type: number; parent_id: string | null }>>(`/guilds/${guildId}/channels`),
        botCall<Array<{ id: string; name: string; color: number; managed: boolean }>>(`/guilds/${guildId}/roles`),
      ]);
      return {
        channels: channels.map((c) => ({ id: c.id, name: c.name, type: c.type, parentId: c.parent_id })),
        roles: roles.filter((r) => !r.managed).map((r) => ({ id: r.id, name: r.name, color: r.color })),
      };
    } catch {
      return reply.code(502).send({ error: "O bot não conseguiu ler este servidor (ainda está nele?)" });
    }
  });

  app.get("/api/guilds/:guildId/config", guard, async (req) => {
    const { guildId } = req.params as { guildId: string };
    return prisma.guildConfig.findUniqueOrThrow({ where: { guildId } });
  });

  app.put("/api/guilds/:guildId/config", guard, async (req, reply) => {
    const { guildId } = req.params as { guildId: string };
    const parsed = configSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Dados inválidos", issues: parsed.error.issues });
    const ent = await getGuildEntitlement(guildId);
    const d = parsed.data;
    const touchesCustomization = d.primaryColor || d.secondaryColor || d.displayName || d.footerText || d.bannerUrl;
    if (touchesCustomization && !ent.limits.customization) {
      return reply.code(402).send({ error: "Personalização visual disponível a partir do plano Premium" });
    }
    const cur = await prisma.guildConfig.findUniqueOrThrow({ where: { guildId } });
    const merge = (a: unknown, b: unknown) => ({ ...(a as object), ...(b as object) });
    const updated = await prisma.guildConfig.update({
      where: { guildId },
      data: {
        ...d,
        security: d.security ? asJson(merge(cur.security, d.security)) : undefined,
        ticketConfig: d.ticketConfig ? asJson(merge(cur.ticketConfig, d.ticketConfig)) : undefined,
      },
    });
    await audit(req, "config.update", { guildId, metadata: { keys: Object.keys(d) } });
    return updated;
  });

  app.get("/api/guilds/:guildId/modules", guard, async (req) => {
    const { guildId } = req.params as { guildId: string };
    const [mods, disabled] = await Promise.all([
      prisma.guildModule.findMany({ where: { guildId } }),
      prisma.platformSetting.findUnique({ where: { key: "disabled_modules" } }),
    ]);
    const off = new Set((disabled?.value as string[] | undefined) ?? []);
    return mods.map((m) => ({ key: m.key, enabled: m.enabled, globallyDisabled: off.has(m.key) }));
  });

  app.put("/api/guilds/:guildId/modules/:key", guard, async (req, reply) => {
    const { guildId, key } = req.params as { guildId: string; key: string };
    if (!(MODULE_KEYS as readonly string[]).includes(key)) return reply.code(404).send({ error: "Módulo inexistente" });
    const body = z.object({ enabled: z.boolean() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Dados inválidos" });
    const m = await prisma.guildModule.update({ where: { guildId_key: { guildId, key } }, data: { enabled: body.data.enabled } });
    await audit(req, "module.toggle", { guildId, metadata: { key, enabled: m.enabled } });
    return { key, enabled: m.enabled };
  });

  app.get("/api/guilds/:guildId/welcome", guard, async (req) => {
    const { guildId } = req.params as { guildId: string };
    return prisma.welcomeConfig.findUniqueOrThrow({ where: { guildId } });
  });

  app.put("/api/guilds/:guildId/welcome", guard, async (req, reply) => {
    const { guildId } = req.params as { guildId: string };
    const p = welcomeSchema.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: "Dados inválidos", issues: p.error.issues });
    const w = await prisma.welcomeConfig.update({ where: { guildId }, data: p.data });
    await audit(req, "welcome.update", { guildId });
    return w;
  });

  app.get("/api/guilds/:guildId/ai", guard, async (req) => {
    const { guildId } = req.params as { guildId: string };
    const { apiKeyEnc, ...rest } = await prisma.aIConfig.findUniqueOrThrow({ where: { guildId } });
    const ent = await getGuildEntitlement(guildId);
    return { ...rest, hasApiKey: !!apiKeyEnc, dailyLimit: ent.limits.aiMessagesPerDay };
  });

  app.put("/api/guilds/:guildId/ai", guard, async (req, reply) => {
    const { guildId } = req.params as { guildId: string };
    const p = aiSchema.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: "Dados inválidos", issues: p.error.issues });
    const ent = await getGuildEntitlement(guildId);
    if (p.data.enabled && ent.limits.aiMessagesPerDay <= 0) {
      return reply.code(402).send({ error: "IA disponível a partir do plano Premium" });
    }
    const { apiKey, clearApiKey, ...rest } = p.data;
    const row = await prisma.aIConfig.update({
      where: { guildId },
      data: {
        ...rest,
        ...(apiKey ? { apiKeyEnc: JSON.stringify(encryptSecret(apiKey)) } : {}),
        ...(clearApiKey ? { apiKeyEnc: null } : {}),
      },
    });
    await audit(req, "ai.update", { guildId, metadata: { keyChanged: !!apiKey || !!clearApiKey } });
    const { apiKeyEnc, ...out } = row;
    return { ...out, hasApiKey: !!apiKeyEnc };
  });

  app.get("/api/guilds/:guildId/cases", guard, async (req) => {
    const { guildId } = req.params as { guildId: string };
    const { page = "1" } = req.query as { page?: string };
    const take = 25;
    const skip = (Math.max(1, Number(page) || 1) - 1) * take;
    const [items, total] = await Promise.all([
      prisma.moderationCase.findMany({ where: { guildId }, orderBy: { createdAt: "desc" }, take, skip }),
      prisma.moderationCase.count({ where: { guildId } }),
    ]);
    return { items, total };
  });

  app.get("/api/guilds/:guildId/tickets", guard, async (req) => {
    const { guildId } = req.params as { guildId: string };
    const { status } = req.query as { status?: string };
    return prisma.ticket.findMany({
      where: { guildId, ...(status ? { status } : {}) },
      orderBy: { createdAt: "desc" }, take: 50,
    });
  });

  app.get("/api/guilds/:guildId/tickets/:ticketId/transcript", guard, async (req, reply) => {
    const { guildId, ticketId } = req.params as { guildId: string; ticketId: string };
    const t = await prisma.ticket.findFirst({ where: { id: ticketId, guildId }, include: { messages: { orderBy: { createdAt: "asc" } } } });
    if (!t) return reply.code(404).send({ error: "Ticket não encontrado" });
    return t;
  });

  app.get("/api/guilds/:guildId/logs", guard, async (req) => {
    const { guildId } = req.params as { guildId: string };
    return prisma.auditLog.findMany({ where: { guildId }, orderBy: { createdAt: "desc" }, take: 100 });
  });
}
