import { PermissionFlagsBits as P, type Client, type GuildMember, type Message } from "discord.js";
import { prisma } from "@girinexs/db";
import { log } from "@girinexs/shared";
import { createCase } from "./moderation";
import { brandEmbed, getGuildData, isStaff, render, sendLog, servedBy, type GuildData } from "./store";

interface SecCfg {
  antiSpam?: { enabled?: boolean; maxMessages?: number; perSeconds?: number };
  antiLink?: { enabled?: boolean; allowedDomains?: string[] };
  antiRaid?: { enabled?: boolean; joins?: number; perSeconds?: number };
  antiBot?: { enabled?: boolean };
  maxMentions?: { enabled?: boolean; limit?: number };
}
const sec = (d: GuildData) => (d.config.security ?? {}) as SecCfg;

const spamMap = new Map<string, number[]>();
const joinMap = new Map<string, number[]>();
const lockdown = new Map<string, number>();
const LINK_RE = /(?:https?:\/\/|www\.|discord\.gg\/)[^\s<>]+/gi;

// limpeza periódica para não crescer sem limite
setInterval(() => {
  const cut = Date.now() - 120_000;
  for (const [k, v] of spamMap) { const f = v.filter((t) => t > cut); f.length ? spamMap.set(k, f) : spamMap.delete(k); }
  for (const [k, v] of joinMap) { const f = v.filter((t) => t > cut); f.length ? joinMap.set(k, f) : joinMap.delete(k); }
  for (const [k, v] of lockdown) if (v < Date.now()) lockdown.delete(k);
}, 60_000).unref();

async function autoPunish(m: GuildMember, d: GuildData, action: "timeout" | "kick", why: string, minutes = 5) {
  try {
    if (action === "timeout" && m.moderatable) await m.timeout(minutes * 60_000, why);
    else if (action === "kick" && m.kickable) await m.kick(why);
    else return;
    const c = await createCase(m.guild.id, `auto-${action}`, m.id, m.client.user!.id, why, action === "timeout" ? minutes * 60 : undefined);
    await sendLog(m.guild, d, brandEmbed(d, `Segurança — caso #${c.caseNumber}`, `<@${m.id}>: ${why}`));
  } catch (e) { log("warn", "falha na punição automática", { guild: m.guild.id }); }
}

export function registerEventHandlers(client: Client, customId: string | null) {
  client.on("guildCreate", async (g) => {
    try {
      const { registerGuildFromBot } = await import("./register");
      await registerGuildFromBot(g.id, { name: g.name, icon: g.icon, ownerId: g.ownerId, memberCount: g.memberCount }, customId);
      log("info", "servidor registrado", { guild: g.id });
    } catch { log("error", "falha ao registrar servidor", { guild: g.id }); }
  });

  client.on("guildDelete", async (g) => {
    if (!g.available) return; // queda temporária do Discord, não remoção
    await prisma.discordGuild.updateMany({ where: { id: g.id }, data: { botPresent: false } }).catch(() => undefined);
  });

  client.on("guildMemberAdd", async (m) => {
    try {
      const d = await getGuildData(m.guild.id);
      if (!servedBy(d, customId)) return;
      const now = Date.now();
      const s = sec(d);
      const adv = d.ent.limits.advancedSecurity;

      // Anti-bot (avançado)
      if (m.user.bot && adv && d.modules.security && s.antiBot?.enabled && m.id !== client.user!.id) {
        await autoPunish(m, d, "kick", "Anti-bot: bots não autorizados são removidos");
        return;
      }
      // Anti-raid (avançado)
      if (adv && d.modules.security && s.antiRaid?.enabled && !m.user.bot) {
        const win = (s.antiRaid.perSeconds ?? 10) * 1000;
        const arr = (joinMap.get(m.guild.id) ?? []).filter((t) => now - t < win);
        arr.push(now); joinMap.set(m.guild.id, arr);
        if (arr.length >= (s.antiRaid.joins ?? 8) && !lockdown.has(m.guild.id)) {
          lockdown.set(m.guild.id, now + 5 * 60_000);
          await sendLog(m.guild, d, brandEmbed(d, "🚨 Possível raid detectado", `${arr.length} entradas em ${win / 1000}s. Novos membros serão expulsos por 5 minutos.`));
        }
        if ((lockdown.get(m.guild.id) ?? 0) > now) { await autoPunish(m, d, "kick", "Anti-raid: servidor em lockdown"); return; }
      }
      // Boas-vindas
      if (d.modules.welcome && d.welcome?.enabled) {
        const w = d.welcome;
        for (const r of w.autoRoleIds) await m.roles.add(r, "Cargo automático").catch(() => undefined);
        if (w.channelId) {
          const ch = m.guild.channels.cache.get(w.channelId);
          if (ch?.isTextBased() && !ch.isDMBased() && "send" in ch) {
            const text = render(w.joinMessage, { user: `<@${m.id}>`, username: m.user.username, server: m.guild.name, memberCount: m.guild.memberCount });
            if (w.useEmbed) {
              const e = brandEmbed(d, undefined, text).setThumbnail(m.user.displayAvatarURL());
              if (w.imageUrl) e.setImage(w.imageUrl);
              await ch.send({ embeds: [e] }).catch(() => undefined);
            } else await ch.send(text).catch(() => undefined);
          }
        }
      }
      await prisma.discordGuild.update({ where: { id: m.guild.id }, data: { memberCount: m.guild.memberCount } }).catch(() => undefined);
    } catch { log("error", "erro em guildMemberAdd"); }
  });

  client.on("guildMemberRemove", async (m) => {
    try {
      const d = await getGuildData(m.guild.id);
      if (!servedBy(d, customId) || !d.modules.welcome || !d.welcome?.enabled || !d.welcome.leaveMessage || !d.welcome.channelId) return;
      const ch = m.guild.channels.cache.get(d.welcome.channelId);
      if (ch?.isTextBased() && !ch.isDMBased() && "send" in ch)
        await ch.send(render(d.welcome.leaveMessage, { user: m.user.tag, username: m.user.username, server: m.guild.name, memberCount: m.guild.memberCount })).catch(() => undefined);
    } catch { log("error", "erro em guildMemberRemove"); }
  });

  client.on("messageCreate", async (msg: Message) => {
    if (!msg.guild || msg.author.bot || !msg.member) return;
    try {
      const d = await getGuildData(msg.guild.id);
      if (!servedBy(d, customId) || !d.modules.security) return;
      if (isStaff(msg.member, d, P.ManageMessages)) return; // equipe é isenta
      const s = sec(d);

      if (s.antiLink?.enabled) {
        const links = msg.content.match(LINK_RE) ?? [];
        const allowed = (s.antiLink.allowedDomains ?? []).map((x) => x.toLowerCase());
        const bad = links.some((l) => {
          try { const h = new URL(l.startsWith("http") ? l : `https://${l}`).hostname.toLowerCase(); return !allowed.some((a) => h === a || h.endsWith(`.${a}`)); }
          catch { return true; }
        });
        if (bad) {
          await msg.delete().catch(() => undefined);
          const w = await msg.channel.send(`<@${msg.author.id}>, links não são permitidos aqui.`);
          setTimeout(() => void w.delete().catch(() => undefined), 5000);
          return;
        }
      }
      if (d.ent.limits.advancedSecurity && s.maxMentions?.enabled) {
        const n = msg.mentions.users.size + msg.mentions.roles.size;
        if (n > (s.maxMentions.limit ?? 5)) {
          await msg.delete().catch(() => undefined);
          await autoPunish(msg.member, d, "timeout", `Excesso de menções (${n})`, 10);
          return;
        }
      }
      if (s.antiSpam?.enabled) {
        const key = `${msg.guild.id}:${msg.author.id}`;
        const win = (s.antiSpam.perSeconds ?? 5) * 1000;
        const arr = (spamMap.get(key) ?? []).filter((t) => Date.now() - t < win);
        arr.push(Date.now()); spamMap.set(key, arr);
        if (arr.length > (s.antiSpam.maxMessages ?? 6)) {
          spamMap.delete(key);
          await autoPunish(msg.member, d, "timeout", "Anti-spam: excesso de mensagens", 5);
        }
      }
    } catch { /* eventos de mensagem nunca devem derrubar o worker */ }
  });
}
