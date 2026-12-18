import { Client, GatewayIntentBits, Partials, REST, Routes, type Interaction } from "discord.js";
import { log } from "@girinexs/shared";
import { MOD_COMMAND_NAMES, handleModeration, moderationCommands } from "./moderation";
import { registerGuildFromBot } from "./register";
import { registerEventHandlers } from "./events";
import { getGuildData, servedBy } from "./store";
import { handleTicketInteraction, ticketCommands } from "./tickets";

export const allCommands = [...moderationCommands, ...ticketCommands];

/**
 * Intents privilegiados que precisam estar ATIVADOS no Developer Portal:
 * GuildMembers (boas-vindas/anti-raid) e MessageContent (anti-link/anti-spam).
 */
export function createBotClient(customId: string | null): Client {
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildModeration,
      GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent,
    ],
    partials: [Partials.GuildMember],
  });

  registerEventHandlers(client, customId);

  client.on("interactionCreate", async (i: Interaction) => {
    if (!i.guildId || !i.guild) return;
    try {
      const d = await getGuildData(i.guildId);
      if (!servedBy(d, customId)) {
        if (i.isRepliable()) await i.reply({ content: "Este servidor não está habilitado para este bot.", ephemeral: true });
        return;
      }
      if (i.isChatInputCommand() && MOD_COMMAND_NAMES.has(i.commandName)) return void (await handleModeration(i, d));
      await handleTicketInteraction(i, d);
    } catch (e) {
      log("error", "erro em interactionCreate", { message: e instanceof Error ? e.message : "?" });
      if (i.isRepliable()) {
        const msg = { content: "Ocorreu um erro ao executar esta ação.", ephemeral: true };
        (i.deferred || i.replied ? i.followUp(msg) : i.reply(msg)).catch(() => undefined);
      }
    }
  });

  client.on("error", (e) => log("error", "erro do client", { message: e.message }));
  client.on("shardDisconnect", (_ev, id) => log("warn", "shard desconectado (reconexão automática)", { shard: id }));
  client.on("shardReconnecting", (id) => log("info", "shard reconectando", { shard: id }));
  client.on("shardResume", (id) => log("info", "shard retomado", { shard: id }));

  client.once("ready", async (c) => {
    log("info", "bot online", { tag: c.user.tag, guilds: c.guilds.cache.size, custom: customId ?? "oficial" });
    try {
      // Sincroniza servidores onde o bot já está (instalações feitas com o worker offline)
      for (const g of c.guilds.cache.values()) {
        await registerGuildFromBot(g.id, { name: g.name, icon: g.icon, ownerId: g.ownerId, memberCount: g.memberCount }, customId);
      }
    } catch { log("error", "falha ao sincronizar servidores"); }
  });

  return client;
}

export async function registerSlashCommands(token: string, clientId: string) {
  const rest = new REST({ version: "10" }).setToken(token);
  await rest.put(Routes.applicationCommands(clientId), { body: allCommands });
}
