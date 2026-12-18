import type { Client } from "discord.js";
import { prisma } from "@girinexs/db";
import { decryptSecret, log } from "@girinexs/shared";
import { createBotClient, registerSlashCommands } from "./client";

/**
 * Instâncias de bot próprio (token do cliente).
 * - cada uma é um Client separado, com credencial descriptografada só em memória;
 * - o cliente não executa código: usa exatamente os mesmos handlers do bot oficial;
 * - limite de instâncias simultâneas por worker (MAX_CUSTOM_INSTANCES).
 */
const running = new Map<string, Client>();
const MAX = Number(process.env.MAX_CUSTOM_INSTANCES ?? 5);

export const customCount = () => running.size;

export async function syncCustomInstances() {
  const rows = await prisma.customBotInstance.findMany({
    where: { status: { in: ["validating", "active"] } }, include: { credential: true },
  });
  const wanted = new Set(rows.map((r) => r.id));

  for (const [id, c] of running) {
    if (!wanted.has(id)) { await c.destroy(); running.delete(id); log("info", "instância personalizada encerrada", { id }); }
  }

  for (const r of rows) {
    if (running.has(r.id)) continue;
    if (!r.credential) { await prisma.customBotInstance.update({ where: { id: r.id }, data: { status: "inactive" } }); continue; }
    if (running.size >= MAX) { await prisma.customBotInstance.update({ where: { id: r.id }, data: { status: "error", lastError: "Capacidade do worker esgotada" } }); continue; }
    try {
      const token = decryptSecret({ ciphertext: r.credential.ciphertext, iv: r.credential.iv, authTag: r.credential.authTag });
      await registerSlashCommands(token, r.clientId);
      const client = createBotClient(r.id);
      await client.login(token);
      running.set(r.id, client);
      await prisma.customBotInstance.update({ where: { id: r.id }, data: { status: "active", lastError: null } });
      log("info", "instância personalizada ativa", { id: r.id });
    } catch {
      // nunca registra o token nem a mensagem completa do erro
      await prisma.customBotInstance.update({ where: { id: r.id }, data: { status: "error", lastError: "Falha ao conectar. Verifique o token e os intents." } });
      log("warn", "instância personalizada falhou ao conectar", { id: r.id });
    }
  }
}

export async function stopCustomInstances() {
  for (const c of running.values()) await c.destroy();
  running.clear();
}
