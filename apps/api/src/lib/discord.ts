import { env } from "../env";

const API = "https://discord.com/api/v10";

export class DiscordError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit & { auth: string }): Promise<T> {
  const { auth, ...rest } = init;
  const res = await fetch(`${API}${path}`, {
    ...rest,
    headers: { Authorization: auth, "Content-Type": "application/json", ...(rest.headers ?? {}) },
  });
  if (!res.ok) throw new DiscordError(res.status, `Discord ${res.status} em ${path}`);
  return (await res.json()) as T;
}

export const userCall = <T>(path: string, accessToken: string) =>
  call<T>(path, { auth: `Bearer ${accessToken}` });

export const botCall = <T>(path: string, init: Omit<RequestInit, "headers"> = {}) =>
  call<T>(path, { ...init, auth: `Bot ${env.DISCORD_TOKEN}` });

export interface TokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  scope: string;
}

async function tokenRequest(params: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(`${API}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.DISCORD_CLIENT_ID,
      client_secret: env.DISCORD_CLIENT_SECRET,
      ...params,
    }),
  });
  if (!res.ok) throw new DiscordError(res.status, "Falha na troca de token OAuth2");
  return (await res.json()) as TokenResponse;
}

export const exchangeCode = (code: string, redirectUri: string) =>
  tokenRequest({ grant_type: "authorization_code", code, redirect_uri: redirectUri });

export const refreshAccessToken = (refreshToken: string) =>
  tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken });

export interface DiscordUser {
  id: string;
  username: string;
  global_name?: string | null;
  avatar: string | null;
  email?: string | null;
}

export interface DiscordUserGuild {
  id: string;
  name: string;
  icon: string | null;
  owner: boolean;
  permissions: string;
}

/** Permissões solicitadas ao instalar o bot (ajuste conforme os módulos ativos). */
export const BOT_PERMISSIONS = String(
  (1n << 1n) | // Kick
    (1n << 2n) | // Ban
    (1n << 4n) | // Manage Channels
    (1n << 10n) | // View Channel
    (1n << 11n) | // Send Messages
    (1n << 13n) | // Manage Messages
    (1n << 14n) | // Embed Links
    (1n << 15n) | // Attach Files
    (1n << 16n) | // Read Message History
    (1n << 28n) | // Manage Roles
    (1n << 40n), // Moderate Members (timeout)
);

export function inviteUrl(guildId?: string): string {
  const q = new URLSearchParams({
    client_id: env.DISCORD_CLIENT_ID,
    scope: "bot applications.commands",
    permissions: BOT_PERMISSIONS,
    response_type: "code",
    redirect_uri: `${env.APP_BASE_URL}/api/bot/installed`,
  });
  if (guildId) {
    q.set("guild_id", guildId);
    q.set("disable_guild_select", "true");
  }
  return `https://discord.com/oauth2/authorize?${q.toString()}`;
}
