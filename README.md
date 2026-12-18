# Girinexs BOT

Plataforma SaaS de bot Discord com painel web, Premium via Mercado Pago e deploy no Render.

```
apps/api      Fastify: OAuth Discord, API por servidor, Mercado Pago, webhook, painel Master (serve o front)
apps/bot      Worker discord.js: moderação, segurança, tickets, boas-vindas, instâncias com token próprio
apps/web      React + TypeScript + Tailwind (site público, painel do cliente, painel Master)
packages/db   Prisma (schema PostgreSQL) + cálculo de plano efetivo por servidor
packages/shared  Criptografia AES-256-GCM, regras de acesso Premium, validação de webhook, logger sem segredos
```

## Desenvolvimento local
1. `cp .env.example .env` e preencha (gere `ENCRYPTION_KEY` com `openssl rand -base64 32`).
2. PostgreSQL local e `DATABASE_URL` apontando para ele.
3. `npm install && npm run db:generate && npm run build`
4. `npm run db:migrate` (primeira vez cria o schema) e `npm run seed -w @girinexs/db`
5. Terminal 1: `npm run dev -w @girinexs/api` · Terminal 2: `npm run dev -w @girinexs/bot` · Terminal 3: `npm run dev -w @girinexs/web`
6. Testes de regras de pagamento/criptografia: `cd packages/shared && npx tsx --test test/billing.test.ts`

> Recomendado antes do primeiro deploy: `cd packages/db && npx prisma migrate dev --name init` e commitar a pasta `prisma/migrations`. Sem ela, o deploy usa `prisma db push` (cria o schema, mas não versiona mudanças).

Veja `docs/DEPLOY.md` (passo a passo Discord + Render + Mercado Pago) e `docs/STATUS.md` (o que está real e o que está pendente).
