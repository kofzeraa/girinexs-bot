import { EmbedBuilder, type GuildMember, PermissionsBitField } from "discord.js";
import {
  prisma, getGuildEntitlement,
  type DiscordGuild, type Entitlement, type GuildConfig, type WelcomeConfig,
} from "@girinexs/db";

export interface GuildData {
  guild: DiscordGuild;
  config: GuildConfig;
  welcome: WelcomeConfig | null;
  modules: Record<string, boolean>;
  ent: Entitlement;
}

const TTL = 20_000; // mudanças feitas no painel chegam ao bot em até 20s
const cache = new Map<string, { at: number; data: GuildData | null }>();
let disabled: { at: number; keys: Set<string> } = { at: 0, keys: new Set() };

async function globallyDisabled(): Promise<Set<string>> {
  if (Date.now() - disabled.at < TTL) return disabled.keys;
  const row = await prisma.platformSetting.findUnique({ where: { key: "disabled_modules" } });
  disabled = { at: Date.now(), keys: new Set((row?.value as string[] | undefined) ?? []) };
  return disabled.keys;
}

export async function getGuildData(guildId: string): Promise<GuildData | null> {
  const hit = cache.get(guildId);
  if (hit && Date.now() - hit.at < TTL) return hit.data;
  const guild = await prisma.discordGuild.findUnique({ where: { id: guildId } });
  if (!guild) { cache.set(guildId, { at: Date.now(), data: null }); return null; }
  const [config, welcome, mods, ent, off] = await Promise.all([
    prisma.guildConfig.upsert({ where: { guildId }, update: {}, create: { guildId } }),
    prisma.welcomeConfig.findUnique({ where: { guildId } }),
    prisma.guildModule.findMany({ where: { guildId } }),
    getGuildEntitlement(guildId),
    globallyDisabled(),
  ]);
  const modules: Record<string, boolean> = {};
  for (const m of mods) modules[m.key] = m.enabled && !m.forcedOff && !off.has(m.key);
  const data = { guild, config, welcome, modules, ent };
  cache.set(guildId, { at: Date.now(), data });
  return data;
}

export const invalidate = (guildId: string) => cache.delete(guildId);

/** Servidor suspenso ou vinculado a OUTRO bot não é atendido por esta instância. */
export function servedBy(data: GuildData | null, customId: string | null): data is GuildData {
  if (!data || data.guild.suspended) return false;
  return (data.guild.customBotId ?? null) === customId;
}

export function brandEmbed(data: GuildData, title?: string, description?: string): EmbedBuilder {
  const color = parseInt((data.ent.limits.customization ? data.config.primaryColor : "#E50914").replace("#", ""), 16);
  const e = new EmbedBuilder().setColor(color).setTimestamp();
  if (title) e.setTitle(title);
  if (description) e.setDescription(description);
  const footer = data.ent.limits.customization ? data.config.footerText : null;
  e.setFooter({ text: footer ?? "Girinexs BOT" });
  return e;
}

/** Autorizado = tem a permissão do Discord exigida OU possui um dos cargos de moderação configurados. */
export function isStaff(member: GuildMember, data: GuildData, perm: bigint): boolean {
  if (member.permissions.has(PermissionsBitField.Flags.Administrator)) return true;
  if (member.permissions.has(perm)) return true;
  return data.config.modRoleIds.some((r) => member.roles.cache.has(r));
}

export async function sendLog(guild: import("discord.js").Guild, data: GuildData, embed: EmbedBuilder, files: import("discord.js").AttachmentBuilder[] = []) {
  if (!data.config.logChannelId) return;
  const ch = guild.channels.cache.get(data.config.logChannelId);
  if (ch?.isTextBased() && "send" in ch) await ch.send({ embeds: [embed], files }).catch(() => undefined);
}

export function render(tpl: string, vars: Record<string, string | number>): string {
  return tpl.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}
