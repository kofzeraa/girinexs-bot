import { prisma } from "@girinexs/db";

export const MODULE_KEYS = [
  "moderation", "security", "tickets", "welcome", "ai", "xp",
  "economy", "music", "giveaways", "twitch", "youtube", "events",
];
const DEFAULT_ON = new Set(["moderation", "security", "tickets", "welcome"]);

/** Registra servidor + configurações iniciais quando o bot entra (idempotente). */
export async function registerGuildFromBot(
  id: string,
  d: { name: string; icon: string | null; ownerId: string; memberCount: number },
  customBotId: string | null,
) {
  await prisma.discordGuild.upsert({
    where: { id },
    update: { name: d.name, icon: d.icon, ownerId: d.ownerId, memberCount: d.memberCount, botPresent: true, customBotId },
    create: { id, name: d.name, icon: d.icon, ownerId: d.ownerId, memberCount: d.memberCount, botPresent: true, customBotId },
  });
  await prisma.guildConfig.upsert({ where: { guildId: id }, update: {}, create: { guildId: id } });
  await prisma.welcomeConfig.upsert({ where: { guildId: id }, update: {}, create: { guildId: id } });
  await prisma.aIConfig.upsert({ where: { guildId: id }, update: {}, create: { guildId: id } });
  for (const key of MODULE_KEYS) {
    await prisma.guildModule.upsert({
      where: { guildId_key: { guildId: id, key } }, update: {},
      create: { guildId: id, key, enabled: DEFAULT_ON.has(key) },
    });
  }
}
