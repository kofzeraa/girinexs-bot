import {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelType, PermissionFlagsBits as P,
  SlashCommandBuilder, StringSelectMenuBuilder, type ButtonInteraction, type ChatInputCommandInteraction,
  type Guild, type GuildMember, type Interaction, type StringSelectMenuInteraction, type TextChannel,
} from "discord.js";
import { Prisma, prisma } from "@girinexs/db";
import { brandEmbed, isStaff, sendLog, type GuildData } from "./store";

export const ticketCommands = [
  new SlashCommandBuilder().setName("ticket").setDescription("Sistema de atendimento")
    .addSubcommand((s) => s.setName("panel").setDescription("Publica o painel de tickets")
      .addChannelOption((o) => o.setName("canal").setDescription("Canal do painel (padrão: atual)").addChannelTypes(ChannelType.GuildText)))
    .addSubcommand((s) => s.setName("close").setDescription("Fecha este ticket"))
    .addSubcommand((s) => s.setName("add").setDescription("Adiciona um atendente/membro ao ticket")
      .addUserOption((o) => o.setName("usuario").setDescription("Usuário").setRequired(true)))
    .addSubcommand((s) => s.setName("remove").setDescription("Remove um membro do ticket")
      .addUserOption((o) => o.setName("usuario").setDescription("Usuário").setRequired(true)))
    .addSubcommand((s) => s.setName("transcript").setDescription("Gera a transcrição deste ticket")),
].map((c) => c.toJSON());

interface TicketCfg {
  categoryId?: string | null; supportRoleIds?: string[]; panelTitle?: string; panelDescription?: string;
  categories?: string[]; maxOpenPerUser?: number;
}
const cfgOf = (d: GuildData) => (d.config.ticketConfig ?? {}) as TicketCfg;

function isTicketStaff(m: GuildMember, d: GuildData) {
  return isStaff(m, d, P.ManageChannels) || (cfgOf(d).supportRoleIds ?? []).some((r) => m.roles.cache.has(r));
}

async function nextNumber(guildId: string, create: (n: number) => Promise<unknown>) {
  for (let k = 0; k < 5; k++) {
    const last = await prisma.ticket.findFirst({ where: { guildId }, orderBy: { number: "desc" }, select: { number: true } });
    const n = (last?.number ?? 0) + 1;
    try { return await create(n); }
    catch (e) { if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") continue; throw e; }
  }
  throw new Error("Falha ao numerar ticket");
}

async function buildTranscript(ticketId: string) {
  const t = await prisma.ticket.findUniqueOrThrow({ where: { id: ticketId }, include: { messages: { orderBy: { createdAt: "asc" } } } });
  const lines = t.messages.map((m) => `[${m.createdAt.toISOString()}] ${m.authorTag}: ${m.content}`);
  return new AttachmentBuilder(Buffer.from(`Ticket #${String(t.number).padStart(4, "0")} — opener ${t.openerId}\n\n${lines.join("\n")}`, "utf8"), { name: `ticket-${t.number}.txt` });
}

async function saveMessages(ticketId: string, ch: TextChannel) {
  const collected: { authorId: string; authorTag: string; content: string; createdAt: Date }[] = [];
  let before: string | undefined;
  for (let n = 0; n < 10; n++) { // até 1000 mensagens
    const batch = await ch.messages.fetch({ limit: 100, before });
    if (batch.size === 0) break;
    for (const m of batch.values()) {
      const text = [m.content, ...m.attachments.map((a) => a.url)].filter(Boolean).join(" ");
      if (text) collected.push({ authorId: m.author.id, authorTag: m.author.tag, content: text.slice(0, 2000), createdAt: m.createdAt });
    }
    before = batch.last()!.id;
  }
  await prisma.$transaction([
    prisma.ticketMessage.deleteMany({ where: { ticketId } }),
    prisma.ticketMessage.createMany({ data: collected.map((c) => ({ ticketId, ...c })) }),
  ]);
}

async function openTicket(i: ButtonInteraction | StringSelectMenuInteraction, d: GuildData, category: string | null) {
  const guild = i.guild!;
  const cfg = cfgOf(d);
  const max = cfg.maxOpenPerUser ?? (d.ent.limits.advancedTickets ? 3 : 1);
  const open = await prisma.ticket.count({ where: { guildId: guild.id, openerId: i.user.id, status: "open" } });
  if (open >= max) return i.reply({ content: `Você já tem ${open} ticket(s) aberto(s) (limite ${max}).`, ephemeral: true });
  await i.deferReply({ ephemeral: true });

  const t = (await nextNumber(guild.id, (number) => prisma.ticket.create({ data: { guildId: guild.id, number, openerId: i.user.id, category } }))) as { id: string; number: number };
  const staffRoles = (cfg.supportRoleIds ?? []).filter((r) => guild.roles.cache.has(r));
  const ch = await guild.channels.create({
    name: `ticket-${String(t.number).padStart(4, "0")}`, type: ChannelType.GuildText,
    parent: cfg.categoryId && guild.channels.cache.get(cfg.categoryId)?.type === ChannelType.GuildCategory ? cfg.categoryId : undefined,
    topic: `Ticket de ${i.user.tag} (${i.user.id})`,
    permissionOverwrites: [
      { id: guild.roles.everyone.id, deny: [P.ViewChannel] },
      { id: i.user.id, allow: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles] },
      { id: guild.members.me!.id, allow: [P.ViewChannel, P.SendMessages, P.ManageChannels, P.ReadMessageHistory] },
      ...staffRoles.map((id) => ({ id, allow: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles] })),
    ],
  });
  await prisma.ticket.update({ where: { id: t.id }, data: { channelId: ch.id } });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("tk:close").setLabel("Fechar ticket").setStyle(ButtonStyle.Danger));
  await ch.send({
    content: `<@${i.user.id}> ${staffRoles.map((r) => `<@&${r}>`).join(" ")}`,
    embeds: [brandEmbed(d, `Ticket #${String(t.number).padStart(4, "0")}`, `Olá! Descreva o que você precisa${category ? ` (categoria: **${category}**)` : ""}. Um atendente responderá em breve.`)],
    components: [row],
  });
  await sendLog(guild, d, brandEmbed(d, "Ticket aberto", `#${t.number} por <@${i.user.id}> em <#${ch.id}>`));
  return i.editReply(`Ticket criado: <#${ch.id}>`);
}

async function closeTicket(i: ButtonInteraction | ChatInputCommandInteraction, d: GuildData) {
  const ch = i.channel as TextChannel;
  const t = await prisma.ticket.findUnique({ where: { channelId: ch.id } });
  if (!t || t.status !== "open") return i.reply({ content: "Este canal não é um ticket aberto.", ephemeral: true });
  const member = i.member as GuildMember;
  if (member.id !== t.openerId && !isTicketStaff(member, d)) return i.reply({ content: "Apenas o autor ou a equipe pode fechar.", ephemeral: true });
  await i.deferReply();
  await saveMessages(t.id, ch);
  await prisma.ticket.update({ where: { id: t.id }, data: { status: "closed", closedAt: new Date() } });
  await ch.permissionOverwrites.edit(t.openerId, { SendMessages: false }).catch(() => undefined);
  const rate = new ActionRowBuilder<ButtonBuilder>().addComponents(
    ...[1, 2, 3, 4, 5].map((n) => new ButtonBuilder().setCustomId(`tk:rate:${t.id}:${n}`).setLabel("⭐".repeat(n)).setStyle(ButtonStyle.Secondary)));
  const staff = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId("tk:reopen").setLabel("Reabrir").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId("tk:delete").setLabel("Excluir canal").setStyle(ButtonStyle.Danger));
  await i.editReply({ embeds: [brandEmbed(d, "Ticket fechado", `Fechado por <@${i.user.id}>. <@${t.openerId}>, avalie o atendimento abaixo.`)], components: [rate, staff] });
  await sendLog(i.guild!, d, brandEmbed(d, "Ticket fechado", `#${t.number} fechado por <@${i.user.id}>`), [await buildTranscript(t.id)]);
}

export async function handleTicketInteraction(i: Interaction, d: GuildData): Promise<boolean> {
  if (i.isChatInputCommand() && i.commandName === "ticket") {
    if (!d.modules.tickets) { await i.reply({ content: "Módulo de tickets desativado.", ephemeral: true }); return true; }
    const sub = i.options.getSubcommand();
    const member = i.member as GuildMember;
    if (sub === "panel") {
      if (!isStaff(member, d, P.ManageGuild)) { await i.reply({ content: "Sem permissão.", ephemeral: true }); return true; }
      const cfg = cfgOf(d);
      const target = (i.options.getChannel("canal") ?? i.channel) as TextChannel;
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("tk:open").setLabel("Abrir atendimento").setStyle(ButtonStyle.Primary));
      await target.send({ embeds: [brandEmbed(d, cfg.panelTitle ?? "Suporte", cfg.panelDescription ?? "Clique no botão abaixo para abrir um atendimento privado.")], components: [row] });
      await i.reply({ content: `Painel publicado em <#${target.id}>.`, ephemeral: true });
      return true;
    }
    if (sub === "close") { await closeTicket(i, d); return true; }
    const t = await prisma.ticket.findUnique({ where: { channelId: i.channelId } });
    if (!t) { await i.reply({ content: "Use este comando dentro de um ticket.", ephemeral: true }); return true; }
    if (!isTicketStaff(member, d)) { await i.reply({ content: "Apenas a equipe pode usar isto.", ephemeral: true }); return true; }
    const ch = i.channel as TextChannel;
    if (sub === "add") {
      const u = i.options.getUser("usuario", true);
      await ch.permissionOverwrites.edit(u.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true });
      await i.reply(`➕ <@${u.id}> adicionado ao ticket.`);
    } else if (sub === "remove") {
      const u = i.options.getUser("usuario", true);
      if (u.id === t.openerId) { await i.reply({ content: "Não é possível remover o autor do ticket.", ephemeral: true }); return true; }
      await ch.permissionOverwrites.delete(u.id);
      await i.reply(`➖ <@${u.id}> removido do ticket.`);
    } else if (sub === "transcript") {
      await i.deferReply({ ephemeral: true });
      await saveMessages(t.id, ch);
      await i.editReply({ content: "Transcrição gerada:", files: [await buildTranscript(t.id)] });
    }
    return true;
  }

  if (i.isButton() && i.customId.startsWith("tk:")) {
    if (!d.modules.tickets) { await i.reply({ content: "Módulo de tickets desativado.", ephemeral: true }); return true; }
    const [, action, tid, n] = i.customId.split(":");
    const member = i.member as GuildMember;
    if (action === "open") {
      const cats = cfgOf(d).categories ?? [];
      if (cats.length === 0) { await openTicket(i, d, null); return true; }
      const sel = new StringSelectMenuBuilder().setCustomId("tk:cat").setPlaceholder("Escolha a categoria").addOptions(cats.slice(0, 10).map((c) => ({ label: c, value: c })));
      await i.reply({ components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(sel)], ephemeral: true });
      return true;
    }
    if (action === "close") { await closeTicket(i, d); return true; }
    const t = await prisma.ticket.findUnique({ where: { channelId: i.channelId } });
    if (action === "reopen") {
      if (!t || !isTicketStaff(member, d)) { await i.reply({ content: "Apenas a equipe pode reabrir.", ephemeral: true }); return true; }
      await prisma.ticket.update({ where: { id: t.id }, data: { status: "open", closedAt: null } });
      await (i.channel as TextChannel).permissionOverwrites.edit(t.openerId, { SendMessages: true });
      await i.update({ components: [] });
      await (i.channel as TextChannel).send(`🔓 Ticket reaberto por <@${i.user.id}>.`);
      return true;
    }
    if (action === "delete") {
      if (!t || !isTicketStaff(member, d)) { await i.reply({ content: "Apenas a equipe pode excluir.", ephemeral: true }); return true; }
      await i.reply("🗑️ Excluindo canal em 5 segundos. A transcrição permanece salva.");
      setTimeout(() => void (i.channel as TextChannel).delete().catch(() => undefined), 5000);
      return true;
    }
    if (action === "rate") {
      const tk = await prisma.ticket.findUnique({ where: { id: tid } });
      if (!tk || tk.guildId !== i.guildId) { await i.reply({ content: "Ticket inválido.", ephemeral: true }); return true; }
      if (i.user.id !== tk.openerId) { await i.reply({ content: "Só quem abriu o ticket pode avaliar.", ephemeral: true }); return true; }
      if (tk.rating) { await i.reply({ content: "Você já avaliou este atendimento.", ephemeral: true }); return true; }
      await prisma.ticket.update({ where: { id: tk.id }, data: { rating: Number(n) } });
      await i.reply({ content: `Obrigado pela avaliação: ${"⭐".repeat(Number(n))}`, ephemeral: true });
      return true;
    }
    return true;
  }

  if (i.isStringSelectMenu() && i.customId === "tk:cat") {
    if (!d.modules.tickets) { await i.reply({ content: "Módulo de tickets desativado.", ephemeral: true }); return true; }
    const allowed = cfgOf(d).categories ?? [];
    const chosen = i.values[0];
    await openTicket(i, d, allowed.includes(chosen) ? chosen : null);
    return true;
  }
  return false;
}
