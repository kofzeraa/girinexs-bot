import type { FastifyReply, FastifyRequest } from "fastify";
import { asJson, prisma, type User } from "@girinexs/db";
import { canManageGuild, decryptSecret, encryptSecret } from "@girinexs/shared";
import { env } from "../env";
import { refreshAccessToken, userCall, type DiscordUserGuild } from "./discord";

declare module "fastify" {
  interface FastifyRequest {
    appUser?: User;
  }
}

export const COOKIE = "gx_session";

export function cookieOpts() {
  return {
    path: "/",
    httpOnly: true,
    sameSite: "lax" as const,
    secure: env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * 7,
  };
}

/** Carrega o usuário a partir do JWT do cookie; bloqueados nunca passam. */
export async function requireUser(req: FastifyRequest, reply: FastifyReply) {
  try {
    const payload = await req.jwtVerify<{ uid: string }>({ onlyCookie: true });
    const user = await prisma.user.findUnique({ where: { id: payload.uid } });
    if (!user || user.blocked) return reply.code(401).send({ error: "Não autenticado" });
    req.appUser = user;
  } catch {
    return reply.code(401).send({ error: "Não autenticado" });
  }
}

export async function requireMaster(req: FastifyRequest, reply: FastifyReply) {
  await requireUser(req, reply);
  if (reply.sent) return;
  if (!req.appUser?.isMaster) return reply.code(403).send({ error: "Acesso restrito ao proprietário da plataforma" });
}

/** Token de acesso do usuário no Discord, renovado quando expira. */
export async function getUserAccessToken(userId: string): Promise<string> {
  const acc = await prisma.discordAccount.findUniqueOrThrow({ where: { userId } });
  if (acc.expiresAt.getTime() > Date.now() + 60_000) return decryptSecret(JSON.parse(acc.accessTokenEnc));
  if (!acc.refreshTokenEnc) throw new Error("Sessão Discord expirada; faça login novamente");
  const t = await refreshAccessToken(decryptSecret(JSON.parse(acc.refreshTokenEnc)));
  await prisma.discordAccount.update({
    where: { userId },
    data: {
      accessTokenEnc: JSON.stringify(encryptSecret(t.access_token)),
      refreshTokenEnc: JSON.stringify(encryptSecret(t.refresh_token)),
      expiresAt: new Date(Date.now() + t.expires_in * 1000),
      scope: t.scope,
    },
  });
  return t.access_token;
}

/** Reconsulta as permissões reais do usuário no Discord e grava em GuildPermission. */
export async function syncUserGuilds(userId: string): Promise<DiscordUserGuild[]> {
  const token = await getUserAccessToken(userId);
  const guilds = await userCall<DiscordUserGuild[]>("/users/@me/guilds", token);
  const known = await prisma.discordGuild.findMany({
    where: { id: { in: guilds.map((g) => g.id) } },
    select: { id: true },
  });
  const knownIds = new Set(known.map((k) => k.id));
  for (const g of guilds) {
    if (!knownIds.has(g.id)) continue; // só guarda permissão de servidores onde o bot está registrado
    const can = canManageGuild(g.permissions, g.owner);
    await prisma.guildPermission.upsert({
      where: { userId_guildId: { userId, guildId: g.id } },
      update: { canManage: can, syncedAt: new Date() },
      create: { userId, guildId: g.id, canManage: can },
    });
  }
  return guilds;
}

const PERM_TTL_MS = 5 * 60_000;

/**
 * Autorização por servidor: usada em TODA rota /api/guilds/:guildId/*.
 * Master pode tudo; demais precisam de permissão real (cache de 5 min) e servidor não suspenso.
 */
export async function requireGuildAccess(req: FastifyRequest, reply: FastifyReply) {
  await requireUser(req, reply);
  if (reply.sent) return;
  const { guildId } = req.params as { guildId?: string };
  if (!guildId || !/^\d{15,25}$/.test(guildId)) return reply.code(400).send({ error: "guildId inválido" });

  const guild = await prisma.discordGuild.findUnique({ where: { id: guildId } });
  if (!guild) return reply.code(404).send({ error: "Servidor não encontrado" });
  if (req.appUser!.isMaster) return;
  if (guild.suspended) return reply.code(403).send({ error: "Servidor suspenso" });

  let perm = await prisma.guildPermission.findUnique({
    where: { userId_guildId: { userId: req.appUser!.id, guildId } },
  });
  if (!perm || Date.now() - perm.syncedAt.getTime() > PERM_TTL_MS) {
    try {
      await syncUserGuilds(req.appUser!.id);
      perm = await prisma.guildPermission.findUnique({
        where: { userId_guildId: { userId: req.appUser!.id, guildId } },
      });
    } catch {
      // se o Discord falhar, não concede acesso
      return reply.code(503).send({ error: "Não foi possível validar permissões no Discord" });
    }
  }
  if (!perm?.canManage) return reply.code(403).send({ error: "Sem permissão neste servidor" });
}

export async function audit(
  req: FastifyRequest,
  action: string,
  opts: { guildId?: string; metadata?: Record<string, unknown> } = {},
) {
  await prisma.auditLog
    .create({
      data: {
        userId: req.appUser?.id,
        guildId: opts.guildId,
        action,
        metadata: asJson(opts.metadata ?? {}),
        ip: req.ip,
      },
    })
    .catch(() => undefined);
}
