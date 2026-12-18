import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "@girinexs/db";
import { encryptSecret, maskSecret } from "@girinexs/shared";
import { getGuildEntitlement } from "../lib/entitlement";
import { audit, requireUser, syncUserGuilds } from "../lib/session";

/** Valida o token chamando o Discord; o token nunca é devolvido nem logado. */
async function validateBotToken(token: string, clientId: string): Promise<{ ok: boolean; reason?: string }> {
  try {
    const res = await fetch("https://discord.com/api/v10/users/@me", { headers: { Authorization: `Bot ${token}` } });
    if (!res.ok) return { ok: false, reason: "Token rejeitado pelo Discord" };
    const me = (await res.json()) as { id: string };
    if (me.id !== clientId) return { ok: false, reason: "O Client ID não corresponde ao token" };
    return { ok: true };
  } catch {
    return { ok: false, reason: "Não foi possível contatar o Discord" };
  }
}

/** Exige que o usuário administre ao menos um servidor com plano que libere instâncias próprias. */
async function userHasCustomBotPlan(userId: string, isMaster: boolean): Promise<boolean> {
  if (isMaster) return true;
  const perms = await prisma.guildPermission.findMany({ where: { userId, canManage: true } });
  for (const p of perms) {
    if ((await getGuildEntitlement(p.guildId)).limits.customBotInstance) return true;
  }
  return false;
}

const MAX_INSTANCES_PER_USER = 3;

export async function customBotRoutes(app: FastifyInstance) {
  const g = { preHandler: requireUser };

  app.get("/api/custom-bots", g, async (req) => {
    const rows = await prisma.customBotInstance.findMany({
      where: { ownerId: req.appUser!.id }, include: { credential: { select: { last4: true, rotatedAt: true } } },
    });
    return rows.map((r) => ({
      id: r.id, appName: r.appName, clientId: r.clientId, status: r.status, lastError: r.lastError,
      token: r.credential ? maskSecret(`xxxx${r.credential.last4}`) : null, rotatedAt: r.credential?.rotatedAt ?? null,
    }));
  });

  app.post("/api/custom-bots", g, async (req, reply) => {
    const b = z.object({ appName: z.string().min(2).max(50), clientId: z.string().regex(/^\d{15,25}$/), token: z.string().min(50).max(200) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Dados inválidos" });
    await syncUserGuilds(req.appUser!.id).catch(() => undefined);
    if (!(await userHasCustomBotPlan(req.appUser!.id, req.appUser!.isMaster))) {
      return reply.code(402).send({ error: "Instâncias personalizadas exigem o plano Business em algum dos seus servidores" });
    }
    if ((await prisma.customBotInstance.count({ where: { ownerId: req.appUser!.id } })) >= MAX_INSTANCES_PER_USER) {
      return reply.code(409).send({ error: "Limite de instâncias atingido" });
    }
    const v = await validateBotToken(b.data.token, b.data.clientId);
    if (!v.ok) return reply.code(400).send({ error: v.reason });
    const enc = encryptSecret(b.data.token);
    const inst = await prisma.customBotInstance.create({
      data: {
        ownerId: req.appUser!.id, appName: b.data.appName, clientId: b.data.clientId, status: "inactive",
        credential: { create: { ...enc, last4: b.data.token.slice(-4) } },
      },
    });
    await audit(req, "custombot.create", { metadata: { instanceId: inst.id } });
    return { id: inst.id, status: inst.status };
  });

  async function own(req: any, reply: any) {
    const { id } = req.params as { id: string };
    const inst = await prisma.customBotInstance.findFirst({ where: { id, ownerId: req.appUser!.id }, include: { credential: true } });
    if (!inst) { reply.code(404).send({ error: "Instância não encontrada" }); return null; }
    return inst;
  }

  /** Ativa: revalida o token e marca "active"; o worker do bot sobe a instância no próximo ciclo. */
  app.post("/api/custom-bots/:id/activate", g, async (req, reply) => {
    const inst = await own(req, reply); if (!inst) return;
    if (!inst.credential) return reply.code(400).send({ error: "Sem credencial" });
    if (!(await userHasCustomBotPlan(req.appUser!.id, req.appUser!.isMaster))) return reply.code(402).send({ error: "Plano incompatível" });
    // O worker é quem possui a chave para descriptografar e conectar; aqui só sinalizamos.
    await prisma.customBotInstance.update({ where: { id: inst.id }, data: { status: "validating", lastError: null } });
    await audit(req, "custombot.activate", { metadata: { instanceId: inst.id } });
    return { status: "validating" };
  });

  app.put("/api/custom-bots/:id/token", g, async (req, reply) => {
    const inst = await own(req, reply); if (!inst) return;
    const b = z.object({ token: z.string().min(50).max(200) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Dados inválidos" });
    const v = await validateBotToken(b.data.token, inst.clientId);
    if (!v.ok) return reply.code(400).send({ error: v.reason });
    const enc = encryptSecret(b.data.token);
    await prisma.encryptedCredential.upsert({
      where: { instanceId: inst.id },
      update: { ...enc, last4: b.data.token.slice(-4), rotatedAt: new Date() },
      create: { instanceId: inst.id, ...enc, last4: b.data.token.slice(-4) },
    });
    await prisma.customBotInstance.update({ where: { id: inst.id }, data: { status: "inactive" } });
    await audit(req, "custombot.rotate", { metadata: { instanceId: inst.id } });
    return { ok: true };
  });

  /** Revogar: apaga a credencial e desativa. */
  app.delete("/api/custom-bots/:id", g, async (req, reply) => {
    const inst = await own(req, reply); if (!inst) return;
    await prisma.encryptedCredential.deleteMany({ where: { instanceId: inst.id } });
    await prisma.customBotInstance.update({ where: { id: inst.id }, data: { status: "inactive" } });
    await audit(req, "custombot.revoke", { metadata: { instanceId: inst.id } });
    return { ok: true };
  });
}
