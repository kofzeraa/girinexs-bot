import { prisma } from "./client";

// Cria apenas a estrutura mínima de planos (editável depois no painel Master).
// Preços iniciam em 0 e planos pagos iniciam INATIVOS: o administrador define
// o valor real e só então sincroniza com o Mercado Pago.
async function main() {
  const plans = [
    { slug: "free", name: "Gratuito", tier: "FREE", priceCents: 0, active: true, sortOrder: 0,
      limits: { maxGuilds: 1, aiMessagesPerDay: 0, advancedSecurity: false, advancedTickets: false, customization: false, detailedStats: false, customBotInstance: false },
      features: ["Moderação básica", "Boas-vindas", "Segurança básica", "Tickets básicos"] },
    { slug: "premium", name: "Premium", tier: "PREMIUM", priceCents: 0, active: false, sortOrder: 1,
      limits: { maxGuilds: 1, aiMessagesPerDay: 500, advancedSecurity: true, advancedTickets: true, customization: true, detailedStats: true, customBotInstance: false },
      features: ["IA ampliada", "Personalização avançada", "Estatísticas detalhadas", "Tickets avançados", "Segurança avançada"] },
    { slug: "business", name: "Business", tier: "BUSINESS", priceCents: 0, active: false, sortOrder: 2,
      limits: { maxGuilds: 5, aiMessagesPerDay: 5000, advancedSecurity: true, advancedTickets: true, customization: true, detailedStats: true, customBotInstance: true },
      features: ["Instâncias personalizadas", "Maior capacidade", "Integrações exclusivas", "Suporte prioritário"] },
  ];
  for (const p of plans) {
    await prisma.plan.upsert({ where: { slug: p.slug }, update: {}, create: p });
  }
  console.log("Seed concluído");
}

main().finally(() => prisma.$disconnect());
