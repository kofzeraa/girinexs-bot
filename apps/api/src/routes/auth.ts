import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { prisma } from "@girinexs/db";
import { canManageGuild, encryptSecret } from "@girinexs/shared";
import { env, masterIds } from "../env";
import {
  botCall, exchangeCode, inviteUrl, userCall,
  type DiscordUser, type DiscordUserGuild,
} from "../lib/discord";
import { COOKIE, audit, cookieOpts, requireUser, syncUserGuilds } from "../lib/session";

const STATE_COOKIE = "gx_oauth_state";

export async function authRoutes(app: FastifyInstance) {
  app.get("/api/auth/discord", async (_req, reply) => {
    const state = crypto.randomBytes(16).toString("hex");
    reply.setCookie(STATE_COOKIE, state, { ...cookieOpts(), maxAge: 600 });
    const q = new URLSearchParams({
      client_id: env.DISCORD_CLIENT_ID,
      redirect_uri: env.DISCORD_REDIRECT_URI,
      response_type: "code",
      scope: "identify email guilds",
      state,
      prompt: "none",
    });
    return reply.redirect(`https://discord.com/oauth2/authorize?${q}`);
  });

  app.get("/api/auth/discord/callback", async (req, reply) => {
    const { code, state } = req.query as { code?: string; state?: string };
    const saved = req.cookies[STATE_COOKIE];
    reply.clearCookie(STATE_COOKIE, { path: "/" });
    if (!code || !state || !saved || state !== saved) return reply.code(400).send({ error: "State OAuth inválido" });

    const t = await exchangeCode(code, env.DISCORD_REDIRECT_URI);
    const du = await userCall<DiscordUser>("/users/@me", t.access_token);

    const user = await prisma.user.upsert({
      where: { discordId: du.id },
      update: { username: du.global_name ?? du.username, avatar: du.avatar, email: du.email ?? undefined, isMaster: masterIds.has(du.id) },
      create: { discordId: du.id, username: du.global_name ?? du.username, avatar: du.avatar, email: du.email, isMaster: masterIds.has(du.id) },
    });
    if (user.blocked) return reply.code(403).send({ error: "Conta bloqueada" });

    const data = {
      accessTokenEnc: JSON.stringify(encryptSecret(t.access_token)),
      refreshTokenEnc: JSON.stringify(encryptSecret(t.refresh_token)),
      expiresAt: new Date(Date.now() + t.expires_in * 1000),
      scope: t.scope,
    };
    await prisma.discordAccount.upsert({ where: { userId: user.id }, update: data, create: { userId: user.id, ...data } });
    await syncUserGuilds(user.id).catch(() => undefined);

    const jwt = await reply.jwtSign({ uid: user.id }, { expiresIn: "7d" });
    reply.setCookie(COOKIE, jwt, cookieOpts());
    req.appUser = user;
    await audit(req, "auth.login");
    return reply.redirect(`${env.APP_BASE_URL}/dashboard`);
  });

  app.post("/api/auth/logout", async (req, reply) => {
    reply.clearCookie(COOKIE, { path: "/" });
    return { ok: true };
  });

  app.get("/api/me", { preHandler: requireUser }, async (req) => {
    const u = req.appUser!;
    return { id: u.id, discordId: u.discordId, username: u.username, avatar: u.avatar, email: u.email, isMaster: u.isMaster };
  });

  /** Lista servidores do usuário (dados reais do Discord) e se ele pode gerenciá-los. */
  app.get("/api/guilds", { preHandler: requireUser }, async (req, reply) => {
    let guilds: DiscordUserGuild[];
    try {
      guilds = await syncUserGuilds(req.appUser!.id);
    } catch {
      return reply.code(503).send({ error: "Não foi possível consultar o Discord. Faça login novamente." });
    }
    const dbGuilds = await prisma.discordGuild.findMany({ where: { id: { in: guilds.map((g) => g.id) } } });
    const byId = new Map(dbGuilds.map((g) => [g.id, g]));
    return guilds
      .map((g) => {
        const manageable = canManageGuild(g.permissions, g.owner);
        const db = byId.get(g.id);
        return {
          id: g.id, name: g.name, icon: g.icon, manageable,
          botPresent: !!db?.botPresent, suspended: !!db?.suspended,
          memberCount: db?.memberCount ?? null,
          inviteUrl: manageable && !db?.botPresent ? `/api/bot/invite?guild_id=${g.id}` : null,
        };
      })
      .filter((g) => g.manageable);
  });

  /** Botão "ADICIONAR GIRINEXS BOT" */
  app.get("/api/bot/invite", { preHandler: requireUser }, async (req, reply) => {
    const { guild_id } = req.query as { guild_id?: string };
    return reply.redirect(inviteUrl(guild_id && /^\d+$/.test(guild_id) ? guild_id : undefined));
  });

  /** Retorno da instalação: registra o servidor consultando o Discord com o token do bot. */
  app.get("/api/bot/installed", { preHandler: requireUser }, async (req, reply) => {
    const { guild_id } = req.query as { guild_id?: string };
    if (!guild_id || !/^\d+$/.test(guild_id)) return reply.redirect(`${env.APP_BASE_URL}/dashboard?install=cancelled`);

    const mine = (await syncUserGuilds(req.appUser!.id)).find((g) => g.id === guild_id);
    if (!mine || !canManageGuild(mine.permissions, mine.owner)) {
      return reply.code(403).send({ error: "Você não administra este servidor" });
    }
    try {
      const g = await botCall<{ id: string; name: string; icon: string | null; owner_id: string; approximate_member_count?: number }>(
        `/guilds/${guild_id}?with_counts=true`,
      );
      await registerGuild(g.id, { name: g.name, icon: g.icon, ownerId: g.owner_id, memberCount: g.approximate_member_count ?? null });
      await prisma.guildPermission.upsert({
        where: { userId_guildId: { userId: req.appUser!.id, guildId: g.id } },
        update: { canManage: true, syncedAt: new Date() },
        create: { userId: req.appUser!.id, guildId: g.id, canManage: true },
      });
      await audit(req, "bot.installed", { guildId: g.id });
      return reply.redirect(`${env.APP_BASE_URL}/dashboard/${g.id}`);
    } catch {
      return reply.redirect(`${env.APP_BASE_URL}/dashboard?install=pending`);
    }
  });
}

export const MODULE_KEYS = [
  "moderation", "security", "tickets", "welcome", "ai", "xp",
  "economy", "music", "giveaways", "twitch", "youtube", "events",
] as const;

/** Cria servidor + configurações iniciais (idempotente). */
export async function registerGuild(
  id: string,
  d: { name: string; icon: string | null; ownerId?: string | null; memberCount?: number | null },
) {
  await prisma.discordGuild.upsert({
    where: { id },
    update: { name: d.name, icon: d.icon, ownerId: d.ownerId ?? undefined, memberCount: d.memberCount ?? undefined, botPresent: true },
    create: { id, name: d.name, icon: d.icon, ownerId: d.ownerId ?? null, memberCount: d.memberCount ?? null, botPresent: true },
  });
  await prisma.guildConfig.upsert({ where: { guildId: id }, update: {}, create: { guildId: id } });
  await prisma.welcomeConfig.upsert({ where: { guildId: id }, update: {}, create: { guildId: id } });
  await prisma.aIConfig.upsert({ where: { guildId: id }, update: {}, create: { guildId: id } });
  for (const key of MODULE_KEYS) {
    await prisma.guildModule.upsert({
      where: { guildId_key: { guildId: id, key } },
      update: {},
      create: { guildId: id, key, enabled: ["moderation", "security", "tickets", "welcome"].includes(key) },
    });
  }
}
