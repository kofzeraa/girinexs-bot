import { useEffect, useState } from "react";
import { NavLink, Route, Routes, useParams } from "react-router-dom";
import { api, dateBR, money, useApi, type Me } from "../api";
import {
  ActionButton, ChannelSelect, ErrorBox, Field, PageTitle, Pending, RoleMulti, Spinner, StatusBadge, Toggle,
  type DiscordData,
} from "../ui";

const NAV: [string, string][] = [
  ["", "Visão geral"], ["moderacao", "Moderação"], ["seguranca", "Segurança"], ["tickets", "Tickets"],
  ["boas-vindas", "Boas-vindas"], ["ia", "Inteligência artificial"], ["xp", "Níveis e XP"], ["economia", "Economia"],
  ["musica", "Música"], ["sorteios", "Sorteios"], ["twitch", "Twitch"], ["youtube", "YouTube"], ["eventos", "Eventos"],
  ["logs", "Logs"], ["personalizacao", "Personalização"], ["premium", "Premium"], ["configuracoes", "Configurações"],
];

function useGuild() {
  const { guildId } = useParams();
  const id = guildId!;
  const discord = useApi<DiscordData>(`/api/guilds/${id}/discord-data`);
  return { id, discord: discord.data };
}

export default function GuildPanel({ me }: { me: Me }) {
  const { guildId } = useParams();
  const ov = useApi<{ guild: { name: string } }>(`/api/guilds/${guildId}/overview`);
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-6 md:flex-row">
      <aside className="md:w-56 md:shrink-0">
        <p className="mb-3 truncate text-sm font-bold text-brand">{ov.data?.guild.name ?? "…"}</p>
        <nav className="flex gap-1 overflow-x-auto md:flex-col">
          {NAV.map(([to, label]) => (
            <NavLink key={to} end={to === ""} to={to ? `/dashboard/${guildId}/${to}` : `/dashboard/${guildId}`}
              className={({ isActive }) => `whitespace-nowrap rounded-lg px-3 py-2 text-sm transition ${isActive ? "bg-brand text-white shadow-neon" : "text-gray-300 hover:bg-panel"}`}>
              {label}
            </NavLink>
          ))}
        </nav>
      </aside>
      <section className="min-w-0 flex-1">
        {ov.error ? <ErrorBox error={ov.error} /> : (
          <Routes>
            <Route index element={<Overview />} />
            <Route path="moderacao" element={<Moderation />} />
            <Route path="seguranca" element={<Security />} />
            <Route path="tickets" element={<Tickets />} />
            <Route path="boas-vindas" element={<Welcome />} />
            <Route path="ia" element={<AI />} />
            <Route path="xp" element={<Pending name="Níveis e XP" note="Tabelas Level/XPTransaction criadas. A lógica de XP no bot ainda não foi implementada." />} />
            <Route path="economia" element={<Pending name="Economia" note="Tabelas de carteira e transações criadas. Comandos do bot ainda não implementados." />} />
            <Route path="musica" element={<Pending name="Música" note="Exige serviço de áudio separado (ex.: Lavalink) e teste de voz em produção. Não implementado." />} />
            <Route path="sorteios" element={<Pending name="Sorteios" note="Tabela Giveaway criada. Criação/encerramento pelo bot ainda não implementados." />} />
            <Route path="twitch" element={<Pending name="Twitch" note="Tabela criada. Exige credenciais da API oficial da Twitch e worker de verificação — não implementado." />} />
            <Route path="youtube" element={<Pending name="YouTube" note="Tabela criada. Exige chave da YouTube Data API e worker de verificação — não implementado." />} />
            <Route path="eventos" element={<Pending name="Eventos e sugestões" note="Tabelas Event/Suggestion criadas. Comandos e botões do bot ainda não implementados." />} />
            <Route path="logs" element={<Logs />} />
            <Route path="personalizacao" element={<Customization />} />
            <Route path="premium" element={<Premium me={me} />} />
            <Route path="configuracoes" element={<Settings />} />
          </Routes>
        )}
      </section>
    </div>
  );
}

/* ----------------------------- Visão geral ----------------------------- */
interface Overview {
  guild: { name: string; memberCount: number | null }; botOnline: boolean; punishments: number; activeWarnings: number; openTickets: number;
  enabledModules: string[]; plan: { tier: string; accessUntil: string | null }; recentActivity: { action: string; at: string }[];
}
function Overview() {
  const { id } = useGuild();
  const { data, error, loading } = useApi<Overview>(`/api/guilds/${id}/overview`);
  if (loading) return <Spinner />;
  if (!data) return <ErrorBox error={error} />;
  const stat = (l: string, v: string | number) => <div className="card"><p className="label">{l}</p><p className="text-2xl font-bold">{v}</p></div>;
  return (
    <>
      <PageTitle title="Visão geral" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stat("Status do bot", data.botOnline ? "Online" : "Offline")}
        {stat("Membros", data.guild.memberCount ?? "—")}
        {stat("Punições", data.punishments)}
        {stat("Tickets abertos", data.openTickets)}
        {stat("Advertências ativas", data.activeWarnings)}
        {stat("Plano", data.plan.tier)}
        {stat("Módulos ativos", data.enabledModules.length)}
      </div>
      <p className="mt-3 text-xs text-gray-500">Total de mensagens e gráficos de uso: indisponíveis (a coleta de métricas de mensagens ainda não foi implementada).</p>
      <h2 className="mb-2 mt-6 font-semibold">Últimas atividades</h2>
      <div className="card space-y-1 text-sm">
        {data.recentActivity.length ? data.recentActivity.map((a, i) => <div key={i} className="flex justify-between"><span>{a.action}</span><span className="text-gray-500">{dateBR(a.at)}</span></div>) : "Nenhuma atividade registrada."}
      </div>
    </>
  );
}

/* ----------------------------- Config genérica ----------------------------- */
interface Cfg {
  primaryColor: string; secondaryColor: string; displayName: string | null; footerText: string | null; bannerUrl: string | null;
  logChannelId: string | null; modRoleIds: string[]; security: Sec; ticketConfig: TicketCfg;
}
interface Sec {
  antiSpam?: { enabled?: boolean; maxMessages?: number; perSeconds?: number };
  antiLink?: { enabled?: boolean; allowedDomains?: string[] };
  antiRaid?: { enabled?: boolean; joins?: number; perSeconds?: number };
  antiBot?: { enabled?: boolean };
  maxMentions?: { enabled?: boolean; limit?: number };
}
interface TicketCfg { categoryId?: string | null; supportRoleIds?: string[]; panelTitle?: string; panelDescription?: string; categories?: string[]; maxOpenPerUser?: number }

function useConfig() {
  const { id, discord } = useGuild();
  const q = useApi<Cfg>(`/api/guilds/${id}/config`);
  const [form, setForm] = useState<Cfg | null>(null);
  useEffect(() => { if (q.data) setForm(q.data); }, [q.data]);
  const save = async (patch: Partial<Cfg>) => { await api(`/api/guilds/${id}/config`, { method: "PUT", body: patch }); q.reload(); };
  return { id, discord, form, setForm, save, loading: q.loading, error: q.error };
}

function Moderation() {
  const { id, discord, form, setForm, save, loading, error } = useConfig();
  const cases = useApi<{ items: { id: string; caseNumber: number; action: string; targetId: string; moderatorId: string; reason: string | null; createdAt: string }[]; total: number }>(`/api/guilds/${id}/cases`);
  if (loading || !form) return <Spinner />;
  return (
    <>
      <PageTitle title="Moderação" sub="Comandos: /ban /kick /timeout /untimeout /warn /warnings /clear /purge /lock /unlock /slowmode /modlogs" />
      <ErrorBox error={error} />
      <div className="card space-y-4">
        <Field label="Canal de logs"><ChannelSelect data={discord} value={form.logChannelId} onChange={(v) => setForm({ ...form, logChannelId: v })} /></Field>
        <Field label="Cargos autorizados a moderar" hint="Além de quem já tem a permissão correspondente no Discord."><RoleMulti data={discord} value={form.modRoleIds} onChange={(v) => setForm({ ...form, modRoleIds: v })} /></Field>
        <ActionButton onClick={() => save({ logChannelId: form.logChannelId, modRoleIds: form.modRoleIds })}>Salvar</ActionButton>
      </div>
      <h2 className="mb-2 mt-6 font-semibold">Painel de punições ({cases.data?.total ?? 0})</h2>
      <div className="card overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase text-gray-400"><tr><th className="pb-2">Caso</th><th>Ação</th><th>Alvo</th><th>Moderador</th><th>Motivo</th><th>Data</th></tr></thead>
          <tbody>{cases.data?.items.map((c) => <tr key={c.id} className="border-t border-line"><td className="py-2">#{c.caseNumber}</td><td>{c.action}</td><td>{c.targetId}</td><td>{c.moderatorId}</td><td>{c.reason ?? "—"}</td><td>{dateBR(c.createdAt)}</td></tr>)}</tbody>
        </table>
        {cases.data?.items.length === 0 && <p className="py-3 text-sm text-gray-400">Nenhuma punição registrada.</p>}
      </div>
    </>
  );
}

function Security() {
  const { form, setForm, save, loading, error } = useConfig();
  if (loading || !form) return <Spinner />;
  const s = form.security ?? {};
  const set = (patch: Sec) => setForm({ ...form, security: { ...s, ...patch } });
  const num = (v: string) => Number(v) || 0;
  return (
    <>
      <PageTitle title="Segurança" sub="Configurações independentes por servidor. Equipe com Gerenciar Mensagens é isenta." />
      <ErrorBox error={error} />
      <div className="space-y-4">
        <div className="card space-y-3">
          <Toggle label="Anti-spam" checked={!!s.antiSpam?.enabled} onChange={(v) => set({ antiSpam: { ...s.antiSpam, enabled: v } })} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Máx. mensagens"><input className="input" type="number" value={s.antiSpam?.maxMessages ?? 6} onChange={(e) => set({ antiSpam: { ...s.antiSpam, maxMessages: num(e.target.value) } })} /></Field>
            <Field label="Em quantos segundos"><input className="input" type="number" value={s.antiSpam?.perSeconds ?? 5} onChange={(e) => set({ antiSpam: { ...s.antiSpam, perSeconds: num(e.target.value) } })} /></Field>
          </div>
        </div>
        <div className="card space-y-3">
          <Toggle label="Anti-link" checked={!!s.antiLink?.enabled} onChange={(v) => set({ antiLink: { ...s.antiLink, enabled: v } })} />
          <Field label="Domínios permitidos (um por linha)"><textarea className="input" rows={3} value={(s.antiLink?.allowedDomains ?? []).join("\n")} onChange={(e) => set({ antiLink: { ...s.antiLink, allowedDomains: e.target.value.split("\n").map((x) => x.trim()).filter(Boolean) } })} /></Field>
        </div>
        <div className="card space-y-3">
          <p className="text-xs text-yellow-300">Recursos abaixo exigem plano Premium (segurança avançada).</p>
          <Toggle label="Anti-raid (lockdown de 5 min)" checked={!!s.antiRaid?.enabled} onChange={(v) => set({ antiRaid: { ...s.antiRaid, enabled: v } })} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Entradas"><input className="input" type="number" value={s.antiRaid?.joins ?? 8} onChange={(e) => set({ antiRaid: { ...s.antiRaid, joins: num(e.target.value) } })} /></Field>
            <Field label="Em segundos"><input className="input" type="number" value={s.antiRaid?.perSeconds ?? 10} onChange={(e) => set({ antiRaid: { ...s.antiRaid, perSeconds: num(e.target.value) } })} /></Field>
          </div>
          <Toggle label="Anti-bot (expulsa bots adicionados)" checked={!!s.antiBot?.enabled} onChange={(v) => set({ antiBot: { enabled: v } })} />
          <Toggle label="Limite de menções" checked={!!s.maxMentions?.enabled} onChange={(v) => set({ maxMentions: { ...s.maxMentions, enabled: v } })} />
          <Field label="Máx. menções por mensagem"><input className="input" type="number" value={s.maxMentions?.limit ?? 5} onChange={(e) => set({ maxMentions: { ...s.maxMentions, limit: num(e.target.value) } })} /></Field>
        </div>
        <p className="text-xs text-gray-500">Ainda não implementados: proteção contra criação/exclusão suspeita de canais, alterações suspeitas de cargos e sistema de verificação.</p>
        <ActionButton onClick={() => save({ security: s })}>Salvar segurança</ActionButton>
      </div>
    </>
  );
}

function Tickets() {
  const { id, discord, form, setForm, save, loading, error } = useConfig();
  const list = useApi<{ id: string; number: number; openerId: string; status: string; category: string | null; rating: number | null; createdAt: string }[]>(`/api/guilds/${id}/tickets`);
  if (loading || !form) return <Spinner />;
  const t = form.ticketConfig ?? {};
  const set = (p: TicketCfg) => setForm({ ...form, ticketConfig: { ...t, ...p } });
  return (
    <>
      <PageTitle title="Tickets" sub="Publique o painel com /ticket panel no canal desejado." />
      <ErrorBox error={error} />
      <div className="card space-y-4">
        <Field label="Categoria dos tickets (canal de categoria)"><ChannelSelect data={discord} types={[4]} value={t.categoryId} onChange={(v) => set({ categoryId: v })} /></Field>
        <Field label="Cargos de atendimento"><RoleMulti data={discord} value={t.supportRoleIds ?? []} onChange={(v) => set({ supportRoleIds: v })} /></Field>
        <Field label="Título do painel"><input className="input" value={t.panelTitle ?? ""} onChange={(e) => set({ panelTitle: e.target.value })} /></Field>
        <Field label="Descrição do painel"><textarea className="input" rows={3} value={t.panelDescription ?? ""} onChange={(e) => set({ panelDescription: e.target.value })} /></Field>
        <Field label="Categorias de atendimento (uma por linha)"><textarea className="input" rows={3} value={(t.categories ?? []).join("\n")} onChange={(e) => set({ categories: e.target.value.split("\n").map((x) => x.trim()).filter(Boolean) })} /></Field>
        <Field label="Máx. tickets abertos por usuário"><input className="input" type="number" min={1} max={10} value={t.maxOpenPerUser ?? 1} onChange={(e) => set({ maxOpenPerUser: Number(e.target.value) || 1 })} /></Field>
        <ActionButton onClick={() => save({ ticketConfig: t })}>Salvar tickets</ActionButton>
      </div>
      <h2 className="mb-2 mt-6 font-semibold">Tickets recentes</h2>
      <div className="card overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase text-gray-400"><tr><th className="pb-2">#</th><th>Autor</th><th>Categoria</th><th>Status</th><th>Avaliação</th><th>Aberto em</th></tr></thead>
          <tbody>{list.data?.map((x) => <tr key={x.id} className="border-t border-line"><td className="py-2">{x.number}</td><td>{x.openerId}</td><td>{x.category ?? "—"}</td><td><StatusBadge s={x.status} /></td><td>{x.rating ? "⭐".repeat(x.rating) : "—"}</td><td>{dateBR(x.createdAt)}</td></tr>)}</tbody>
        </table>
        {list.data?.length === 0 && <p className="py-3 text-sm text-gray-400">Nenhum ticket.</p>}
      </div>
    </>
  );
}

interface Welcome { enabled: boolean; channelId: string | null; joinMessage: string; leaveMessage: string | null; imageUrl: string | null; autoRoleIds: string[]; useEmbed: boolean }
function Welcome() {
  const { id, discord } = useGuild();
  const q = useApi<Welcome>(`/api/guilds/${id}/welcome`);
  const [f, setF] = useState<Welcome | null>(null);
  useEffect(() => { if (q.data) setF(q.data); }, [q.data]);
  if (!f) return <Spinner />;
  return (
    <>
      <PageTitle title="Boas-vindas" sub="Variáveis: {user} {username} {server} {memberCount}" />
      <div className="card space-y-4">
        <Toggle label="Ativado" checked={f.enabled} onChange={(v) => setF({ ...f, enabled: v })} />
        <Field label="Canal"><ChannelSelect data={discord} value={f.channelId} onChange={(v) => setF({ ...f, channelId: v })} /></Field>
        <Field label="Mensagem de entrada"><textarea className="input" rows={3} value={f.joinMessage} onChange={(e) => setF({ ...f, joinMessage: e.target.value })} /></Field>
        <Field label="Mensagem de saída (opcional)"><textarea className="input" rows={2} value={f.leaveMessage ?? ""} onChange={(e) => setF({ ...f, leaveMessage: e.target.value || null })} /></Field>
        <Field label="URL da imagem (opcional)"><input className="input" value={f.imageUrl ?? ""} onChange={(e) => setF({ ...f, imageUrl: e.target.value || null })} /></Field>
        <Field label="Cargos automáticos"><RoleMulti data={discord} value={f.autoRoleIds} onChange={(v) => setF({ ...f, autoRoleIds: v })} /></Field>
        <Toggle label="Enviar como embed (mostra o avatar do membro)" checked={f.useEmbed} onChange={(v) => setF({ ...f, useEmbed: v })} />
        <ActionButton onClick={async () => { await api(`/api/guilds/${id}/welcome`, { method: "PUT", body: { ...f } }); q.reload(); }}>Salvar</ActionButton>
      </div>
    </>
  );
}

interface AIc { enabled: boolean; provider: string | null; model: string | null; hasApiKey: boolean; temperature: number; maxTokens: number; personality: string | null; serverRules: string | null; allowedChannels: string[]; dailyLimit: number }
function AI() {
  const { id, discord } = useGuild();
  const q = useApi<AIc>(`/api/guilds/${id}/ai`);
  const [f, setF] = useState<AIc | null>(null);
  const [key, setKey] = useState("");
  useEffect(() => { if (q.data) setF(q.data); }, [q.data]);
  if (!f) return <Spinner />;
  return (
    <>
      <PageTitle title="Inteligência artificial" />
      <Pending name="Resposta da IA no Discord" note="Estas configurações são salvas (chave criptografada), mas o bot ainda NÃO responde mensagens com IA: a integração com o provedor não foi implementada." />
      <div className="card mt-4 space-y-4">
        <p className="text-xs text-gray-400">Limite diário do plano: {f.dailyLimit} mensagens.</p>
        <Toggle label="Ativado (exige Premium)" checked={f.enabled} onChange={(v) => setF({ ...f, enabled: v })} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Provedor"><select className="input" value={f.provider ?? ""} onChange={(e) => setF({ ...f, provider: e.target.value || null })}><option value="">—</option><option value="openai">OpenAI</option><option value="anthropic">Anthropic</option><option value="custom">Outro (API compatível)</option></select></Field>
          <Field label="Modelo"><input className="input" value={f.model ?? ""} onChange={(e) => setF({ ...f, model: e.target.value || null })} /></Field>
          <Field label="Temperatura"><input className="input" type="number" step="0.1" min={0} max={2} value={f.temperature} onChange={(e) => setF({ ...f, temperature: Number(e.target.value) })} /></Field>
          <Field label="Limite de tokens"><input className="input" type="number" value={f.maxTokens} onChange={(e) => setF({ ...f, maxTokens: Number(e.target.value) })} /></Field>
        </div>
        <Field label={f.hasApiKey ? "API Key (já salva — preencha para substituir)" : "API Key"}><input className="input" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} /></Field>
        <Field label="Personalidade"><textarea className="input" rows={2} value={f.personality ?? ""} onChange={(e) => setF({ ...f, personality: e.target.value || null })} /></Field>
        <Field label="Regras do servidor" hint="Sem texto cadastrado aqui, a IA deve informar que não há regras cadastradas."><textarea className="input" rows={4} value={f.serverRules ?? ""} onChange={(e) => setF({ ...f, serverRules: e.target.value || null })} /></Field>
        <Field label="Canais permitidos"><div className="flex flex-wrap gap-2">{discord?.channels.filter((c) => c.type === 0).map((c) => { const on = f.allowedChannels.includes(c.id); return <button key={c.id} type="button" className={`badge border ${on ? "border-brand bg-brand/20" : "border-line text-gray-400"}`} onClick={() => setF({ ...f, allowedChannels: on ? f.allowedChannels.filter((x) => x !== c.id) : [...f.allowedChannels, c.id] })}>#{c.name}</button>; })}</div></Field>
        <ActionButton onClick={async () => {
          const { hasApiKey: _h, dailyLimit: _d, ...body } = f;
          await api(`/api/guilds/${id}/ai`, { method: "PUT", body: { ...body, ...(key ? { apiKey: key } : {}) } });
          setKey(""); q.reload();
        }}>Salvar</ActionButton>
      </div>
    </>
  );
}

function Logs() {
  const { id } = useGuild();
  const { data, loading } = useApi<{ id: string; action: string; userId: string | null; createdAt: string; metadata: unknown }[]>(`/api/guilds/${id}/logs`);
  if (loading) return <Spinner />;
  return (
    <>
      <PageTitle title="Logs" sub="Ações feitas pelo painel neste servidor." />
      <div className="card overflow-x-auto text-sm">
        {data?.map((l) => <div key={l.id} className="flex justify-between border-b border-line py-2 last:border-0"><span>{l.action}</span><span className="text-gray-500">{dateBR(l.createdAt)}</span></div>)}
        {data?.length === 0 && "Sem registros."}
      </div>
    </>
  );
}

function Customization() {
  const { form, setForm, save, loading, error } = useConfig();
  if (loading || !form) return <Spinner />;
  return (
    <>
      <PageTitle title="Personalização" sub="Disponível a partir do plano Premium." />
      <ErrorBox error={error} />
      <div className="card space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Cor principal"><input className="h-10 w-full rounded border border-line bg-ink" type="color" value={form.primaryColor} onChange={(e) => setForm({ ...form, primaryColor: e.target.value })} /></Field>
          <Field label="Cor secundária"><input className="h-10 w-full rounded border border-line bg-ink" type="color" value={form.secondaryColor} onChange={(e) => setForm({ ...form, secondaryColor: e.target.value })} /></Field>
        </div>
        <Field label="Nome de exibição"><input className="input" maxLength={32} value={form.displayName ?? ""} onChange={(e) => setForm({ ...form, displayName: e.target.value || null })} /></Field>
        <Field label="Rodapé das mensagens"><input className="input" maxLength={200} value={form.footerText ?? ""} onChange={(e) => setForm({ ...form, footerText: e.target.value || null })} /></Field>
        <Field label="URL do banner"><input className="input" value={form.bannerUrl ?? ""} onChange={(e) => setForm({ ...form, bannerUrl: e.target.value || null })} /></Field>
        <p className="text-xs text-gray-500">Cor e rodapé já se aplicam aos embeds do bot. Nome de exibição e banner são salvos, mas ainda não usados pelo bot.</p>
        <ActionButton onClick={() => save({ primaryColor: form.primaryColor, secondaryColor: form.secondaryColor, displayName: form.displayName, footerText: form.footerText, bannerUrl: form.bannerUrl })}>Salvar</ActionButton>
      </div>
    </>
  );
}

/* ------------------------------ Premium / Minha assinatura ------------------------------ */
interface Plan { id: string; name: string; tier: string; priceCents: number; frequency: number; frequencyType: string; features: string[]; purchasable: boolean }
interface SubInfo {
  entitlement: { tier: string; accessUntil: string | null };
  subscriptions: { id: string; planName: string; amountCents: number; status: string; startedAt: string | null; currentPeriodEnd: string | null; nextBillingAt: string | null; mercadopagoSubscriptionId: string | null; recurring: boolean }[];
  payments: { id: string; amountCents: number; method: string | null; kind: string; status: string; paidAt: string | null; createdAt: string; externalPaymentId: string }[];
}

function Premium({ me }: { me: Me }) {
  const { id } = useGuild();
  const plans = useApi<Plan[]>("/api/plans");
  const sub = useApi<SubInfo>(`/api/guilds/${id}/subscription`);
  const [email, setEmail] = useState(me.email ?? "");
  const [pix, setPix] = useState<{ paymentId: string; qrCode: string | null; qrCodeBase64: string | null; status: string } | null>(null);

  useEffect(() => {
    if (!pix || pix.status === "approved") return;
    const t = setInterval(async () => {
      const r = await api<{ status: string }>(`/api/billing/pix/${pix.paymentId}`).catch(() => null);
      if (r && r.status !== pix.status) { setPix({ ...pix, status: r.status }); sub.reload(); }
    }, 5000);
    return () => clearInterval(t);
  }, [pix, sub]);

  if (sub.loading || plans.loading) return <Spinner />;
  const body = (planId: string) => ({ planId, guildId: id, ...(email ? { payerEmail: email } : {}) });
  return (
    <>
      <PageTitle title="Premium" sub="O acesso só é liberado depois que o Mercado Pago confirma o pagamento." />
      <ErrorBox error={sub.error} />
      <div className="card mb-6">
        <p className="label">Plano atual</p>
        <p className="text-xl font-bold">{sub.data?.entitlement.tier} {sub.data?.entitlement.accessUntil && <span className="text-sm font-normal text-gray-400">até {dateBR(sub.data.entitlement.accessUntil)}</span>}</p>
      </div>

      <h2 className="mb-2 font-semibold">Escolher plano</h2>
      <Field label="E-mail do pagador (Mercado Pago)"><input className="input mb-4 max-w-sm" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <div className="grid gap-4 md:grid-cols-2">
        {plans.data?.filter((p) => p.tier !== "FREE").map((p) => (
          <div key={p.id} className="card">
            <h3 className="font-bold">{p.name}</h3>
            <p className="text-xl font-extrabold text-brand">{p.priceCents ? money(p.priceCents) : "—"} <span className="text-sm font-normal text-gray-400">/ {p.frequency > 1 ? p.frequency : ""} {p.frequencyType === "months" ? "mês" : "dia(s)"}</span></p>
            <ul className="my-2 space-y-1 text-sm">{(p.features ?? []).map((f) => <li key={f}>• {f}</li>)}</ul>
            {p.purchasable ? (
              <div className="flex flex-wrap gap-2">
                <ActionButton onClick={async () => { const r = await api<{ checkoutUrl: string }>("/api/billing/checkout", { method: "POST", body: body(p.id) }); window.location.href = r.checkoutUrl; }}>Assinar (recorrente)</ActionButton>
                <ActionButton className="btn-ghost" onClick={async () => setPix(await api("/api/billing/pix", { method: "POST", body: body(p.id) }))}>Pagar 1 período via PIX</ActionButton>
              </div>
            ) : <p className="text-xs text-gray-500">Indisponível para contratação no momento.</p>}
          </div>
        ))}
      </div>

      {pix && (
        <div className="card mt-4">
          <h3 className="font-semibold">Pagamento PIX — <StatusBadge s={pix.status} /></h3>
          <p className="text-xs text-gray-400">PIX avulso libera apenas um período e não renova sozinho.</p>
          {pix.qrCodeBase64 && <img className="my-3 h-48 w-48 rounded bg-white p-2" alt="QR Code PIX" src={`data:image/png;base64,${pix.qrCodeBase64}`} />}
          {pix.qrCode && <><textarea readOnly className="input" rows={3} value={pix.qrCode} /><button className="btn-ghost mt-2" onClick={() => void navigator.clipboard.writeText(pix.qrCode!)}>Copiar código</button></>}
        </div>
      )}

      <h2 className="mb-2 mt-8 font-semibold">Minha assinatura</h2>
      {sub.data?.subscriptions.length === 0 && <p className="text-sm text-gray-400">Nenhuma contratação para este servidor.</p>}
      <div className="space-y-3">
        {sub.data?.subscriptions.map((s) => (
          <div key={s.id} className="card text-sm">
            <div className="flex flex-wrap items-center gap-3"><b>{s.planName}</b><StatusBadge s={s.status} /><span>{money(s.amountCents)}</span><span className="text-gray-500">{s.recurring ? "Recorrente" : "PIX avulso"}</span></div>
            <div className="mt-2 grid gap-1 text-gray-400 sm:grid-cols-2">
              <span>Contratada: {dateBR(s.startedAt)}</span><span>Acesso até: {dateBR(s.currentPeriodEnd)}</span>
              <span>Próxima cobrança: {dateBR(s.nextBillingAt)}</span><span className="truncate">ID: {s.mercadopagoSubscriptionId ?? "—"}</span>
            </div>
            {s.recurring && (
              <div className="mt-3 flex flex-wrap gap-2">
                <ActionButton className="btn-ghost" onClick={async () => { await api(`/api/guilds/${id}/subscription/${s.id}/refresh`, { method: "POST", body: {} }); sub.reload(); }}>Consultar pagamentos</ActionButton>
                {s.status === "paused" && <ActionButton className="btn-ghost" onClick={async () => { await api(`/api/guilds/${id}/subscription/${s.id}/reactivate`, { method: "POST", body: {} }); sub.reload(); }}>Reativar</ActionButton>}
                {["authorized", "paused", "payment_failed"].includes(s.status) && <ActionButton className="btn-danger" confirm="Cancelar a assinatura? O acesso continua até o fim do período já pago." onClick={async () => { await api(`/api/guilds/${id}/subscription/${s.id}/cancel`, { method: "POST", body: {} }); sub.reload(); }}>Cancelar assinatura</ActionButton>}
                <a className="btn-ghost" target="_blank" rel="noreferrer" href="https://www.mercadopago.com.br/subscriptions">Gerenciar no Mercado Pago</a>
              </div>
            )}
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-gray-500">Para alterar de plano, contrate o novo plano: a assinatura anterior é cancelada automaticamente quando a nova for autorizada.</p>

      <h2 className="mb-2 mt-8 font-semibold">Histórico de pagamentos</h2>
      <div className="card overflow-x-auto">
        <table className="w-full text-left text-sm"><thead className="text-xs uppercase text-gray-400"><tr><th className="pb-2">Data</th><th>Valor</th><th>Tipo</th><th>Método</th><th>Status</th><th>ID</th></tr></thead>
          <tbody>{sub.data?.payments.map((p) => <tr key={p.id} className="border-t border-line"><td className="py-2">{dateBR(p.paidAt ?? p.createdAt)}</td><td>{money(p.amountCents)}</td><td>{p.kind === "pix_oneoff" ? "PIX avulso" : "Assinatura"}</td><td>{p.method ?? "—"}</td><td><StatusBadge s={p.status} /></td><td>{p.externalPaymentId}</td></tr>)}</tbody></table>
        {sub.data?.payments.length === 0 && <p className="py-3 text-sm text-gray-400">Sem pagamentos.</p>}
      </div>
    </>
  );
}

/* -------------------------------- Configurações -------------------------------- */
function Settings() {
  const { id } = useGuild();
  const mods = useApi<{ key: string; enabled: boolean; globallyDisabled: boolean }[]>(`/api/guilds/${id}/modules`);
  const custom = useApi<{ id: string; appName: string; clientId: string; status: string; lastError: string | null; token: string | null }[]>("/api/custom-bots");
  const [f, setF] = useState({ appName: "", clientId: "", token: "" });
  const LABEL: Record<string, string> = { moderation: "Moderação", security: "Segurança", tickets: "Tickets", welcome: "Boas-vindas", ai: "IA", xp: "XP", economy: "Economia", music: "Música", giveaways: "Sorteios", twitch: "Twitch", youtube: "YouTube", events: "Eventos" };
  const IMPL = new Set(["moderation", "security", "tickets", "welcome"]);
  if (mods.loading) return <Spinner />;
  return (
    <>
      <PageTitle title="Configurações" />
      <h2 className="mb-2 font-semibold">Módulos</h2>
      <div className="card space-y-3">
        {mods.data?.map((m) => (
          <div key={m.key} className="flex items-center justify-between">
            <Toggle label={LABEL[m.key] ?? m.key} checked={m.enabled && !m.globallyDisabled} onChange={async (v) => { if (!m.globallyDisabled) { await api(`/api/guilds/${id}/modules/${m.key}`, { method: "PUT", body: { enabled: v } }); mods.reload(); } }} />
            {m.globallyDisabled ? <span className="badge bg-red-500/20 text-red-300">Desativado pela plataforma</span> : !IMPL.has(m.key) && <span className="badge bg-yellow-500/20 text-yellow-300">Sem implementação no bot</span>}
          </div>
        ))}
      </div>

      <h2 className="mb-2 mt-8 font-semibold">Bot próprio (token do cliente) — plano Business</h2>
      <div className="card space-y-3">
        {custom.data?.map((c) => (
          <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3 text-sm last:border-0">
            <div><b>{c.appName}</b> <StatusBadge s={c.status} /><p className="text-xs text-gray-500">Client ID {c.clientId} • token {c.token ?? "—"}</p>{c.lastError && <p className="text-xs text-red-400">{c.lastError}</p>}</div>
            <div className="flex gap-2">
              <ActionButton className="btn-ghost" onClick={async () => { await api(`/api/custom-bots/${c.id}/activate`, { method: "POST", body: {} }); custom.reload(); }}>Ativar</ActionButton>
              <ActionButton className="btn-danger" confirm="Revogar credencial e desativar esta instância?" onClick={async () => { await api(`/api/custom-bots/${c.id}`, { method: "DELETE" }); custom.reload(); }}>Revogar</ActionButton>
            </div>
          </div>
        ))}
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Nome da aplicação"><input className="input" value={f.appName} onChange={(e) => setF({ ...f, appName: e.target.value })} /></Field>
          <Field label="Client ID"><input className="input" value={f.clientId} onChange={(e) => setF({ ...f, clientId: e.target.value })} /></Field>
          <Field label="Token do bot"><input className="input" type="password" autoComplete="off" value={f.token} onChange={(e) => setF({ ...f, token: e.target.value })} /></Field>
        </div>
        <ActionButton onClick={async () => { await api("/api/custom-bots", { method: "POST", body: f }); setF({ appName: "", clientId: "", token: "" }); custom.reload(); }}>Validar e salvar credencial</ActionButton>
        <p className="text-xs text-gray-500">O token é validado no Discord, criptografado no servidor e nunca é exibido novamente. Para o bot próprio responder em um servidor, convide-o por lá e vincule o servidor à instância (vínculo pelo painel ainda não implementado).</p>
      </div>
    </>
  );
}
