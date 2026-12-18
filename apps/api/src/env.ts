import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.string().default("development"),
  PORT: z.coerce.number().default(3000),
  DATABASE_URL: z.string().min(1),
  DISCORD_TOKEN: z.string().min(1),
  DISCORD_CLIENT_ID: z.string().min(1),
  DISCORD_CLIENT_SECRET: z.string().min(1),
  DISCORD_REDIRECT_URI: z.string().url(),
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET precisa ter 32+ caracteres"),
  ENCRYPTION_KEY: z.string().min(1),
  APP_BASE_URL: z.string().url(),
  /** IDs Discord dos donos da plataforma, separados por vírgula */
  MASTER_DISCORD_IDS: z.string().default(""),
  // Mercado Pago: pode vir do ambiente OU ser salvo (criptografado) pelo painel Master
  MERCADOPAGO_ACCESS_TOKEN: z.string().optional(),
  MERCADOPAGO_PUBLIC_KEY: z.string().optional(),
  MERCADOPAGO_WEBHOOK_SECRET: z.string().optional(),
  MERCADOPAGO_ENVIRONMENT: z.enum(["sandbox", "production"]).default("sandbox"),
  REDIS_URL: z.string().optional(),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error(
    JSON.stringify({
      level: "error",
      msg: "Variáveis de ambiente inválidas",
      issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
    }),
  );
  process.exit(1);
}

export const env = parsed.data;
export const masterIds = new Set(
  env.MASTER_DISCORD_IDS.split(",").map((s) => s.trim()).filter(Boolean),
);
