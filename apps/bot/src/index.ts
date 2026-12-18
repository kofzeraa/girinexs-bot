import crypto from "node:crypto";
import { prisma, Prisma } from "@girinexs/db";
import { log } from "@girinexs/shared";
import { createBotClient, registerSlashCommands } from "./client";
import { customCount, stopCustomInstances, syncCustomInstances } from "./custom";

const need = (k: string) => {
  const v = process.env[k];
  if (!v) { log("error", `Variável ausente: ${k}`); process.exit(1); }
  return v;
};

const TOKEN = need("DISCORD_TOKEN");
const CLIENT_ID = need("DISCORD_CLIENT_ID");
need("DATABASE_URL"); need("ENCRYPTION_KEY");

const HOLDER = `${process.env.RENDER_INSTANCE_ID ?? "local"}:${crypto.randomUUID()}`;
const LEASE_SEC = 60;

/**
 * Trava de instância única do bot oficial: um "lease" no banco, renovado a cada 20s.
 * Se outra instância detiver o lease, esta espera — nunca conecta duas vezes o mesmo token.
 */
async function acquireLease(): Promise<boolean> {
  const expires = new Date(Date.now() + LEASE_SEC * 1000).toISOString();
  const value = JSON.stringify({ holder: HOLDER, expires });
  const n = await prisma.$executeRaw(Prisma.sql`
    INSERT INTO "PlatformSetting" ("key","value","updatedAt")
    VALUES ('bot_lease', ${value}::jsonb, now())
    ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value", "updatedAt" = now()
    WHERE ("PlatformSetting"."value"->>'holder') = ${HOLDER}
       OR ("PlatformSetting"."value"->>'expires')::timestamptz < now()`);
  return n > 0;
}

async function releaseLease() {
  await prisma.$executeRaw(Prisma.sql`
    DELETE FROM "PlatformSetting" WHERE "key"='bot_lease' AND ("value"->>'holder') = ${HOLDER}`).catch(() => undefined);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  while (!(await acquireLease())) {
    log("warn", "outra instância do bot oficial detém o lease; aguardando");
    await sleep(15_000);
  }
  log("info", "lease adquirido", { holder: HOLDER });

  await registerSlashCommands(TOKEN, CLIENT_ID);
  const client = createBotClient(null);
  await client.login(TOKEN);

  let stopping = false;
  const beat = async () => {
    if (stopping) return;
    const ok = await acquireLease().catch(() => true); // falha de rede no DB não derruba o bot
    if (!ok) { log("error", "lease perdido para outra instância; encerrando"); process.exit(1); }
    const value = { at: new Date().toISOString(), guilds: client.guilds.cache.size, pingMs: client.ws.ping, customInstances: customCount() };
    await prisma.platformSetting.upsert({ where: { key: "bot_heartbeat" }, update: { value }, create: { key: "bot_heartbeat", value } }).catch(() => undefined);
  };
  await beat();
  const hb = setInterval(() => void beat(), 20_000);
  const custom = setInterval(() => void syncCustomInstances().catch(() => log("error", "falha ao sincronizar instâncias")), 60_000);
  void syncCustomInstances().catch(() => undefined);

  const shutdown = async (sig: string) => {
    if (stopping) return;
    stopping = true;
    log("info", "encerrando bot", { sig });
    clearInterval(hb); clearInterval(custom);
    await stopCustomInstances().catch(() => undefined);
    await client.destroy();
    await releaseLease();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

process.on("unhandledRejection", (r) => log("error", "unhandledRejection", { reason: String((r as Error)?.message ?? r) }));
process.on("uncaughtException", (e) => { log("error", "uncaughtException", { message: e.message }); process.exit(1); });

main().catch((e) => { log("error", "falha ao iniciar bot", { message: String(e?.message ?? e) }); process.exit(1); });
