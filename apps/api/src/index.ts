import fs from "node:fs";
import path from "node:path";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import jwt from "@fastify/jwt";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import { prisma } from "@girinexs/db";
import { log } from "@girinexs/shared";
import { env } from "./env";
import { expireLapsedSubscriptions } from "./lib/billing-sync";
import { getBillingPolicy } from "./lib/entitlement";
import { COOKIE } from "./lib/session";
import { adminRoutes } from "./routes/admin";
import { authRoutes } from "./routes/auth";
import { billingRoutes } from "./routes/billing";
import { customBotRoutes } from "./routes/custombot";
import { guildRoutes } from "./routes/guilds";

async function main() {
  const app = Fastify({ logger: false, trustProxy: true, bodyLimit: 256 * 1024 });

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", "data:", "https://cdn.discordapp.com"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        connectSrc: ["'self'"],
      },
    },
  });
  await app.register(cookie);
  await app.register(jwt, { secret: env.SESSION_SECRET, cookie: { cookieName: COOKIE, signed: false } });
  await app.register(rateLimit, { max: 120, timeWindow: "1 minute" });

  // Proteção CSRF: cookie SameSite=Lax + checagem de Origin em requisições que alteram estado.
  const appOrigin = new URL(env.APP_BASE_URL).origin;
  app.addHook("onRequest", async (req, reply) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return;
    if (req.url.startsWith("/api/webhooks/")) return; // autenticado por assinatura HMAC
    const origin = req.headers.origin;
    if (origin && origin !== appOrigin) return reply.code(403).send({ error: "Origem não permitida" });
  });

  app.setErrorHandler((err, req, reply) => {
    log("error", "erro não tratado", { url: req.url, message: err.message });
    reply.code(err.statusCode && err.statusCode < 500 ? err.statusCode : 500).send({ error: "Erro interno" });
  });

  app.get("/healthz", async (_req, reply) => {
    try { await prisma.$queryRaw`SELECT 1`; return { ok: true }; }
    catch { return reply.code(503).send({ ok: false }); }
  });

  await app.register(authRoutes);
  await app.register(guildRoutes);
  await app.register(billingRoutes);
  await app.register(adminRoutes);
  await app.register(customBotRoutes);

  // Serve o frontend compilado (SPA) quando existir
  const webDist = path.resolve(__dirname, "../../web/dist");
  if (fs.existsSync(webDist)) {
    await app.register(fastifyStatic, { root: webDist });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith("/api/")) return reply.code(404).send({ error: "Rota inexistente" });
      return reply.sendFile("index.html");
    });
  }

  await app.listen({ port: env.PORT, host: "0.0.0.0" });
  log("info", "API iniciada", { port: env.PORT });

  const timer = setInterval(async () => {
    try {
      const { graceDays } = await getBillingPolicy();
      const n = await expireLapsedSubscriptions(graceDays);
      if (n) log("info", "assinaturas expiradas", { count: n });
    } catch (e) { log("error", "falha no job de expiração"); }
  }, 60 * 60_000);

  const shutdown = async (sig: string) => {
    log("info", "encerrando", { sig });
    clearInterval(timer);
    await app.close();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((e) => { log("error", "falha ao iniciar", { message: String(e?.message ?? e) }); process.exit(1); });
