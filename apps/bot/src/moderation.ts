import {
  ChannelType, PermissionFlagsBits as P, SlashCommandBuilder, type ChatInputCommandInteraction,
  type GuildMember, type GuildTextBasedChannel, type Message,
} from "discord.js";
import { Prisma, prisma } from "@girinexs/db";
import { brandEmbed, isStaff, sendLog, type GuildData } from "./store";

const reason = (o: SlashCommandBuilder) => o;

export const moderationCommands = [
  new SlashCommandBuilder().setName("ban").setDescription("Bane um membro")
    .addUserOption((o) => o.setName("usuario").setDescription("Membro").setRequired(true))
    .addStringOption((o) => o.setName("motivo").setDescription("Motivo").setMaxLength(400))
    .addIntegerOption((o) => o.setName("apagar_dias").setDescription("Dias de mensagens a apagar (0-7)").setMinValue(0).setMaxValue(7)),
  new SlashCommandBuilder().setName("kick").setDescription("Expulsa um membro")
    .addUserOption((o) => o.setName("usuario").setDescription("Membro").setRequired(true))
    .addStringOption((o) => o.setName("motivo").setDescription("Motivo").setMaxLength(400)),
  new SlashCommandBuilder().setName("timeout").setDescription("Silencia um membro temporariamente")
    .addUserOption((o) => o.setName("usuario").setDescription("Membro").setRequired(true))
    .addIntegerOption((o) => o.setName("minutos").setDescription("Duração em minutos (1-40320)").setRequired(true).setMinValue(1).setMaxValue(40320))
    .addStringOption((o) => o.setName("motivo").setDescription("Motivo").setMaxLength(400)),
  new SlashCommandBuilder().setName("untimeout").setDescription("Remove o silenciamento")
    .addUserOption((o) => o.setName("usuario").setDescription("Membro").setRequired(true)),
  new SlashCommandBuilder().setName("warn").setDescription("Adverte um membro")
    .addUserOption((o) => o.setName("usuario").setDescription("Membro").setRequired(true))
    .addStringOption((o) => o.setName("motivo").setDescription("Motivo").setRequired(true).setMaxLength(400)),
  new SlashCommandBuilder().setName("warnings").setDescription("Lista advertências de um membro")
    .addUserOption((o) => o.setName("usuario").setDescription("Membro").setRequired(true)),
  new SlashCommandBuilder().setName("clear").setDescription("Apaga mensagens recentes (até 100)")
    .addIntegerOption((o) => o.setName("quantidade").setDescription("1-100").setRequired(true).setMinValue(1).setMaxValue(100))
    .addUserOption((o) => o.setName("usuario").setDescription("Apagar só deste usuário")),
  new SlashCommandBuilder().setName("purge").setDescription("Limpeza em massa (até 500, só mensagens com menos de 14 dias)")
    .addIntegerOption((o) => o.setName("quantidade").setDescription("1-500").setRequired(true).setMinValue(1).setMaxValue(500)),
  new SlashCommandBuilder().setName("lock").setDescription("Tranca o canal para membros comuns")
    .addChannelOption((o) => o.setName("canal").setDescription("Canal (padrão: atual)").addChannelTypes(ChannelType.GuildText)),
  new SlashCommandBuilder().setName("unlock").setDescription("Destranca o canal")
    .addChannelOption((o) => o.setName("canal").setDescription("Canal (padrão: atual)").addChannelTypes(ChannelType.GuildText)),
  new SlashCommandBuilder().setName("slowmode").setDescription("Define o modo lento")
    .addIntegerOption((o) => o.setName("segundos").setDescription("0 desliga (máx 21600)").setRequired(true).setMinValue(0).setMaxValue(21600))
    .addChannelOption((o) => o.setName("canal").setDescription("Canal (padrão: atual)").addChannelTypes(ChannelType.GuildText)),
  new SlashCommandBuilder().setName("modlogs").setDescription("Histórico de punições de um membro")
    .addUserOption((o) => o.setName("usuario").setDescription("Membro").setRequired(true)),
].map((c) => c.toJSON());

export const MOD_COMMAND_NAMES = new Set(moderationCommands.map((c) => c.name));

const NEEDS: Record<string, bigint> = {
  ban: P.BanMembers, kick: P.KickMembers, timeout: P.ModerateMembers, untimeout: P.ModerateMembers,
  warn: P.ModerateMembers, warnings: P.ModerateMembers, modlogs: P.ModerateMembers,
  clear: P.ManageMessages, purge: P.ManageMessages, lock: P.ManageChannels, unlock: P.ManageChannels, slowmode: P.ManageChannels,
};

export async function createCase(guildId: string, action: string, targetId: string, moderatorId: string, why?: string | null, durationSec?: number) {
  for (let i = 0; i < 5; i++) {
    const last = await prisma.moderationCase.findFirst({ where: { guildId }, orderBy: { caseNumber: "desc" }, select: { caseNumber: true } });
    try {
      return await prisma.moderationCase.create({
        data: { guildId, caseNumber: (last?.caseNumber ?? 0) + 1, action, targetId, moderatorId, reason: why ?? null, durationSec },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") continue; // corrida no número do caso
      throw e;
    }
  }
  throw new Error("Não foi possível numerar o caso");
}

function canAct(mod: GuildMember, target: GuildMember): string | null {
  if (target.id === mod.guild.ownerId) return "Não é possível punir o dono do servidor.";
  if (target.id === mod.id) return "Você não pode aplicar isso em si mesmo.";
  if (mod.id !== mod.guild.ownerId && target.roles.highest.position >= mod.roles.highest.position)
    return "O cargo deste membro é igual ou superior ao seu.";
  return null;
}

async function logCase(i: ChatInputCommandInteraction, data: GuildData, c: { caseNumber: number; action: string; targetId: string; reason: string | null; durationSec?: number | null }) {
  const e = brandEmbed(data, `Caso #${c.caseNumber} — ${c.action}`)
    .addFields(
      { name: "Alvo", value: `<@${c.targetId}> (${c.targetId})`, inline: true },
      { name: "Moderador", value: `<@${i.user.id}>`, inline: true },
      { name: "Motivo", value: c.reason ?? "Não informado" },
    );
  if (c.durationSec) e.addFields({ name: "Duração", value: `${Math.round(c.durationSec / 60)} min`, inline: true });
  await sendLog(i.guild!, data, e);
}

export async function handleModeration(i: ChatInputCommandInteraction, data: GuildData): Promise<void> {
  const guild = i.guild!;
  const mod = i.member as GuildMember;
  if (!data.modules.moderation) return void (await i.reply({ content: "O módulo de moderação está desativado neste servidor.", ephemeral: true }));
  if (!isStaff(mod, data, NEEDS[i.commandName])) return void (await i.reply({ content: "Você não tem permissão para usar este comando.", ephemeral: true }));
  const why = i.options.getString("motivo");

  switch (i.commandName) {
    case "ban": {
      const user = i.options.getUser("usuario", true);
      const member = await guild.members.fetch(user.id).catch(() => null);
      if (member) {
        const bad = canAct(mod, member);
        if (bad) return void (await i.reply({ content: bad, ephemeral: true }));
        if (!member.bannable) return void (await i.reply({ content: "Não consigo banir este membro (hierarquia de cargos do bot).", ephemeral: true }));
      } else if (user.id === i.user.id) return void (await i.reply({ content: "Você não pode banir a si mesmo.", ephemeral: true }));
      await guild.members.ban(user.id, { reason: `${i.user.tag}: ${why ?? "sem motivo"}`, deleteMessageSeconds: (i.options.getInteger("apagar_dias") ?? 0) * 86400 });
      const c = await createCase(guild.id, "ban", user.id, i.user.id, why);
      await logCase(i, data, c);
      return void (await i.reply({ content: `🔨 <@${user.id}> foi banido. Caso #${c.caseNumber}.`, ephemeral: true }));
    }
    case "kick": {
      const m = await guild.members.fetch(i.options.getUser("usuario", true).id).catch(() => null);
      if (!m) return void (await i.reply({ content: "Membro não encontrado no servidor.", ephemeral: true }));
      const bad = canAct(mod, m);
      if (bad) return void (await i.reply({ content: bad, ephemeral: true }));
      if (!m.kickable) return void (await i.reply({ content: "Não consigo expulsar este membro.", ephemeral: true }));
      await m.kick(`${i.user.tag}: ${why ?? "sem motivo"}`);
      const c = await createCase(guild.id, "kick", m.id, i.user.id, why);
      await logCase(i, data, c);
      return void (await i.reply({ content: `👢 <@${m.id}> foi expulso. Caso #${c.caseNumber}.`, ephemeral: true }));
    }
    case "timeout": {
      const m = await guild.members.fetch(i.options.getUser("usuario", true).id).catch(() => null);
      if (!m) return void (await i.reply({ content: "Membro não encontrado no servidor.", ephemeral: true }));
      const bad = canAct(mod, m);
      if (bad) return void (await i.reply({ content: bad, ephemeral: true }));
      if (!m.moderatable) return void (await i.reply({ content: "Não consigo silenciar este membro.", ephemeral: true }));
      const min = i.options.getInteger("minutos", true);
      await m.timeout(min * 60_000, `${i.user.tag}: ${why ?? "sem motivo"}`);
      const c = await createCase(guild.id, "timeout", m.id, i.user.id, why, min * 60);
      await logCase(i, data, c);
      return void (await i.reply({ content: `🔇 <@${m.id}> silenciado por ${min} min. Caso #${c.caseNumber}.`, ephemeral: true }));
    }
    case "untimeout": {
      const m = await guild.members.fetch(i.options.getUser("usuario", true).id).catch(() => null);
      if (!m) return void (await i.reply({ content: "Membro não encontrado.", ephemeral: true }));
      await m.timeout(null);
      const c = await createCase(guild.id, "untimeout", m.id, i.user.id, null);
      await logCase(i, data, c);
      return void (await i.reply({ content: `🔊 Silenciamento de <@${m.id}> removido. Caso #${c.caseNumber}.`, ephemeral: true }));
    }
    case "warn": {
      const user = i.options.getUser("usuario", true);
      if (user.bot) return void (await i.reply({ content: "Bots não recebem advertências.", ephemeral: true }));
      const m = await guild.members.fetch(user.id).catch(() => null);
      if (m) { const bad = canAct(mod, m); if (bad) return void (await i.reply({ content: bad, ephemeral: true })); }
      await prisma.warning.create({ data: { guildId: guild.id, userId: user.id, moderatorId: i.user.id, reason: why! } });
      const total = await prisma.warning.count({ where: { guildId: guild.id, userId: user.id, active: true } });
      const c = await createCase(guild.id, "warn", user.id, i.user.id, why);
      await logCase(i, data, c);
      await user.send(`⚠️ Você recebeu uma advertência em **${guild.name}**: ${why}`).catch(() => undefined);
      return void (await i.reply({ content: `⚠️ <@${user.id}> advertido (${total} ativa${total > 1 ? "s" : ""}). Caso #${c.caseNumber}.`, ephemeral: true }));
    }
    case "warnings": {
      const user = i.options.getUser("usuario", true);
      const ws = await prisma.warning.findMany({ where: { guildId: guild.id, userId: user.id, active: true }, orderBy: { createdAt: "desc" }, take: 15 });
      const e = brandEmbed(data, `Advertências de ${user.username}`, ws.length ? ws.map((w, n) => `**${n + 1}.** ${w.reason} — <@${w.moderatorId}> • <t:${Math.floor(w.createdAt.getTime() / 1000)}:d>`).join("\n") : "Nenhuma advertência ativa.");
      return void (await i.reply({ embeds: [e], ephemeral: true }));
    }
    case "modlogs": {
      const user = i.options.getUser("usuario", true);
      const cs = await prisma.moderationCase.findMany({ where: { guildId: guild.id, targetId: user.id }, orderBy: { createdAt: "desc" }, take: 15 });
      const e = brandEmbed(data, `Histórico de ${user.username}`, cs.length ? cs.map((c) => `**#${c.caseNumber}** ${c.action} — ${c.reason ?? "sem motivo"} • <@${c.moderatorId}> • <t:${Math.floor(c.createdAt.getTime() / 1000)}:d>`).join("\n") : "Sem registros.");
      return void (await i.reply({ embeds: [e], ephemeral: true }));
    }
    case "clear": {
      const ch = i.channel as GuildTextBasedChannel;
      await i.deferReply({ ephemeral: true });
      const n = i.options.getInteger("quantidade", true);
      const only = i.options.getUser("usuario");
      let msgs = await ch.messages.fetch({ limit: 100 });
      let arr: Message[] = [...msgs.values()];
      if (only) arr = arr.filter((m) => m.author.id === only.id);
      const del = await ch.bulkDelete(arr.slice(0, n), true);
      const c = await createCase(guild.id, "clear", only?.id ?? "0", i.user.id, `${del.size} mensagens em #${ch.name}`);
      await logCase(i, data, { ...c, targetId: only?.id ?? "0" });
      return void (await i.editReply(`🧹 ${del.size} mensagens apagadas (mensagens com mais de 14 dias não podem ser apagadas em massa).`));
    }
    case "purge": {
      const ch = i.channel as GuildTextBasedChannel;
      await i.deferReply({ ephemeral: true });
      let left = i.options.getInteger("quantidade", true), total = 0;
      while (left > 0) {
        const del = await ch.bulkDelete(Math.min(100, left), true);
        total += del.size; left -= 100;
        if (del.size === 0) break;
      }
      const c = await createCase(guild.id, "purge", "0", i.user.id, `${total} mensagens em #${ch.name}`);
      await logCase(i, data, { ...c, targetId: "0" });
      return void (await i.editReply(`🧹 ${total} mensagens removidas.`));
    }
    case "lock":
    case "unlock": {
      const ch = (i.options.getChannel("canal") ?? i.channel) as import("discord.js").TextChannel;
      const lock = i.commandName === "lock";
      await ch.permissionOverwrites.edit(guild.roles.everyone, { SendMessages: lock ? false : null }, { reason: `${i.user.tag}: ${i.commandName}` });
      const c = await createCase(guild.id, i.commandName, "0", i.user.id, `#${ch.name}`);
      await logCase(i, data, { ...c, targetId: "0" });
      return void (await i.reply({ content: lock ? `🔒 <#${ch.id}> trancado.` : `🔓 <#${ch.id}> destrancado.`, ephemeral: true }));
    }
    case "slowmode": {
      const ch = (i.options.getChannel("canal") ?? i.channel) as import("discord.js").TextChannel;
      const s = i.options.getInteger("segundos", true);
      await ch.setRateLimitPerUser(s);
      return void (await i.reply({ content: s ? `🐢 Modo lento de ${s}s em <#${ch.id}>.` : `Modo lento desligado em <#${ch.id}>.`, ephemeral: true }));
    }
  }
}
