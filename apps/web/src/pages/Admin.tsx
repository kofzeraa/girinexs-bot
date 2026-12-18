import { useEffect, useState } from "react";
import { NavLink, Route, Routes } from "react-router-dom";
import { api, dateBR, money, useApi } from "../api";
import { ActionButton, ErrorBox, Field, PageTitle, Pending, Spinner, StatusBadge, Toggle } from "../ui";

const NAV: [string, string][] = [
  ["", "Visão geral"], ["usuarios", "Usuários"], ["servidores", "Servidores"], ["instancias", "Instâncias personalizadas"],
  ["planos", "Planos"], ["financeiro", "Financeiro"], ["cupons", "Cupons"], ["modulos", "Recursos"],
  ["gateway", "Gateway (Mercado Pago)"], ["logs", "Logs globais"], ["webhooks", "Webhooks"], ["saude", "Saúde da infraestrutura"],
];

export default function Admin() {
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-6 md:flex-row">
      <aside className="md:w-60 md:shrink-0">
        <p className="mb-3 text-sm font-bold text-brand">Painel Master</p>
        <nav className="flex gap-1 overflow-x-auto md:flex-col">
          {NAV.map(([to, l]) => <NavLink key={to} end={to === ""} to={to ? `/admin/${to}` : "/admin"} className={({ isActive }) => `whitespace-nowrap rounded-lg px-3 py-2 text-sm ${isActive ? "bg-brand text-white shadow-neon" : "text-gray-300 hover:bg-panel"}`}>{l}</NavLink>)}
        </nav>
      </aside>
      <section className="min-w-0 flex-1">
        <Routes>
          <Route index element={<AdminOverview />} />
          <Route path="usuarios" element={<Users />} />
          <Route path="servidores" element={<Guilds />} />
          <Route path="instancias" element={<Instances />} />
          <Route path="planos" element={<Plans />} />
          <Route path="financeiro" element={<Finance />} />
          <Route path="cupons" element={<Coupons />} />
          <Route path="modulos" element={<Modules />} />
          <Route path="gateway" element={<Gateway />} />
          <Route path="logs" element={<AuditLogs />} />
          <Route path="webhooks" element={<Webhooks />} />
          <Route path="saude" element={<Health />} />
        </Routes>
      </section>
    </div>
  );
}

const Table = ({ head, children }: { head: string[]; children: React.ReactNode }) => (
  <div className="card overflow-x-auto"><table className="w-full text-left text-sm"><thead className="text-xs uppercase text-gray-400"><tr>{head.map((h) => <th key={h} className="pb-2 pr-3">{h}</th>)}</tr></thead><tbody>{children}</tbody></table></div>
);
const Tr = ({ children }: { children: React.ReactNode }) => <tr className="border-t border-line [&>td]:py-2 [&>td]:pr-3">{children}</tr>;

function AdminOverview() {
  const { data, loading } = useApi<Record<string, number>>("/api/admin/overview");
  if (loading || !data) return <Spinner />;
  const L: Record<string, string> = { users: "Usuários", guilds: "Servidores", botGuilds: "Com bot instalado", activeSubs: "Assinaturas ativas", openTickets: "Tickets abertos", cases: "Punições registradas" };
  return <><PageTitle title="Visão geral" /><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{Object.entries(data).map(([k, v]) => <div key={k} className="card"><p className="label">{L[k] ?? k}</p><p className="text-2xl font-bold">{v}</p></div>)}</div></>;
}

function Users() {
  const [q, setQ] = useState("");
  const { data, reload } = useApi<{ id: string; discordId: string; username: string; isMaster: boolean; blocked: boolean; createdAt: string }[]>(`/api/admin/users?q=${encodeURIComponent(q)}`);
  return <><PageTitle title="Usuários" /><input className="input mb-3 max-w-sm" placeholder="Buscar por nome ou ID Discord" value={q} onChange={(e) => setQ(e.target.value)} />
    <Table head={["Usuário", "Discord ID", "Criado", "Status", ""]}>{data?.map((u) => <Tr key={u.id}><td>{u.username}{u.isMaster && <span className="badge ml-2 bg-brand/30">master</span>}</td><td>{u.discordId}</td><td>{dateBR(u.createdAt)}</td><td>{u.blocked ? <StatusBadge s="cancelled" /> : <StatusBadge s="active" />}</td>
      <td>{!u.isMaster && <ActionButton className="btn-ghost" onClick={async () => { await api(`/api/admin/users/${u.id}/block`, { method: "POST", body: { blocked: !u.blocked } }); reload(); }}>{u.blocked ? "Desbloquear" : "Bloquear"}</ActionButton>}</td></Tr>)}</Table></>;
}

function Guilds() {
  const { data, reload } = useApi<{ id: string; name: string; memberCount: number | null; botPresent: boolean; suspended: boolean; installedAt: string }[]>("/api/admin/guilds");
  return <><PageTitle title="Servidores conectados" /><Table head={["Servidor", "Membros", "Bot", "Instalado", ""]}>{data?.map((g) => <Tr key={g.id}><td>{g.name}<br /><span className="text-xs text-gray-500">{g.id}</span></td><td>{g.memberCount ?? "—"}</td><td>{g.botPresent ? "Presente" : "Ausente"}</td><td>{dateBR(g.installedAt)}</td>
    <td><ActionButton className={g.suspended ? "btn-ghost" : "btn-danger"} confirm={g.suspended ? undefined : "Suspender este servidor?"} onClick={async () => { await api(`/api/admin/guilds/${g.id}/suspend`, { method: "POST", body: { suspended: !g.suspended } }); reload(); }}>{g.suspended ? "Reativar" : "Suspender"}</ActionButton></td></Tr>)}</Table></>;
}

function Instances() {
  const { data } = useApi<{ id: string; appName: string; clientId: string; status: string; lastError: string | null; credential: { last4: string } | null }[]>("/api/admin/custom-bots");
  return <><PageTitle title="Instâncias personalizadas" sub="Tokens nunca são exibidos; apenas os 4 últimos caracteres." /><Table head={["App", "Client ID", "Status", "Token", "Erro"]}>{data?.map((i) => <Tr key={i.id}><td>{i.appName}</td><td>{i.clientId}</td><td><StatusBadge s={i.status} /></td><td>••••{i.credential?.last4 ?? ""}</td><td className="text-red-400">{i.lastError ?? ""}</td></Tr>)}</Table></>;
}

interface PlanRow { id: string; slug: string; name: string; description: string | null; tier: string; priceCents: number; frequency: number; frequencyType: string; features: string[]; limits: Record<string, number | boolean>; active: boolean; mercadopagoPlanId: string | null }
function Plans() {
  const { data, reload } = useApi<PlanRow[]>("/api/admin/plans");
  const [edit, setEdit] = useState<PlanRow | null>(null);
  if (!data) return <Spinner />;
  const blank: PlanRow = { id: "", slug: "", name: "", description: "", tier: "PREMIUM", priceCents: 0, frequency: 1, frequencyType: "months", features: [], limits: { maxGuilds: 1, aiMessagesPerDay: 500, advancedSecurity: true, advancedTickets: true, customization: true, detailedStats: true, customBotInstance: false }, active: false, mercadopagoPlanId: null };
  return <>
    <PageTitle title="Planos" sub="Preço, frequência, limites e recursos. Depois de salvar, sincronize com o Mercado Pago (POST /preapproval_plan)." />
    <button className="btn-primary mb-3" onClick={() => setEdit(blank)}>Novo plano</button>
    <Table head={["Plano", "Tier", "Preço", "Frequência", "Ativo", "ID Mercado Pago", ""]}>{data.map((p) => <Tr key={p.id}><td>{p.name}</td><td>{p.tier}</td><td>{money(p.priceCents)}</td><td>{p.frequency} {p.frequencyType}</td><td>{p.active ? "Sim" : "Não"}</td><td className="text-xs">{p.mercadopagoPlanId ?? "—"}</td>
      <td className="flex gap-2"><button className="btn-ghost" onClick={() => setEdit(p)}>Editar</button>{p.tier !== "FREE" && <ActionButton className="btn-ghost" onClick={async () => { await api(`/api/admin/plans/${p.id}/sync-mp`, { method: "POST", body: {} }); reload(); }}>Sincronizar MP</ActionButton>}</td></Tr>)}</Table>
    {edit && <div className="card mt-4 space-y-3">
      <h3 className="font-semibold">{edit.id ? "Editar plano" : "Novo plano"}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Slug"><input className="input" value={edit.slug} disabled={!!edit.id} onChange={(e) => setEdit({ ...edit, slug: e.target.value })} /></Field>
        <Field label="Nome"><input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
        <Field label="Tier"><select className="input" value={edit.tier} onChange={(e) => setEdit({ ...edit, tier: e.target.value })}><option>FREE</option><option>PREMIUM</option><option>BUSINESS</option></select></Field>
        <Field label="Preço (R$)"><input className="input" type="number" step="0.01" value={edit.priceCents / 100} onChange={(e) => setEdit({ ...edit, priceCents: Math.round(Number(e.target.value) * 100) })} /></Field>
        <Field label="Frequência"><input className="input" type="number" min={1} value={edit.frequency} onChange={(e) => setEdit({ ...edit, frequency: Number(e.target.value) })} /></Field>
        <Field label="Unidade"><select className="input" value={edit.frequencyType} onChange={(e) => setEdit({ ...edit, frequencyType: e.target.value })}><option value="months">meses</option><option value="days">dias</option></select></Field>
      </div>
      <Field label="Descrição"><input className="input" value={edit.description ?? ""} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field>
      <Field label="Benefícios (um por linha)"><textarea className="input" rows={4} value={edit.features.join("\n")} onChange={(e) => setEdit({ ...edit, features: e.target.value.split("\n").map((x) => x.trim()).filter(Boolean) })} /></Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Servidores permitidos"><input className="input" type="number" value={Number(edit.limits.maxGuilds ?? 1)} onChange={(e) => setEdit({ ...edit, limits: { ...edit.limits, maxGuilds: Number(e.target.value) } })} /></Field>
        <Field label="Mensagens de IA / dia"><input className="input" type="number" value={Number(edit.limits.aiMessagesPerDay ?? 0)} onChange={(e) => setEdit({ ...edit, limits: { ...edit.limits, aiMessagesPerDay: Number(e.target.value) } })} /></Field>
      </div>
      <div className="flex flex-wrap gap-4">
        {(["advancedSecurity", "advancedTickets", "customization", "detailedStats", "customBotInstance"] as const).map((k) => <Toggle key={k} label={k} checked={!!edit.limits[k]} onChange={(v) => setEdit({ ...edit, limits: { ...edit.limits, [k]: v } })} />)}
      </div>
      <Toggle label="Plano ativo (visível para contratação)" checked={edit.active} onChange={(v) => setEdit({ ...edit, active: v })} />
      <div className="flex gap-2">
        <ActionButton onClick={async () => {
          const { id, mercadopagoPlanId: _m, ...body } = edit;
          await api(id ? `/api/admin/plans/${id}` : "/api/admin/plans", { method: id ? "PUT" : "POST", body });
          setEdit(null); reload();
        }}>Salvar</ActionButton>
        <button className="btn-ghost" onClick={() => setEdit(null)}>Fechar</button>
      </div>
    </div>}
  </>;
}

function Finance() {
  const fin = useApi<{ revenueTotalCents: number; revenueMonthCents: number; payments: Record<string, number>; subscriptions: Record<string, number>; premiumClients: number; topPlans: { plan: string; count: number }[] }>("/api/admin/finance");
  const [flt, setFlt] = useState({ status: "", client: "", from: "", to: "" });
  const qs = new URLSearchParams(Object.entries(flt).filter(([, v]) => v)).toString();
  const tx = useApi<{ total: number; items: { id: string; client: string; guild: string; plan: string | null; amountCents: number; method: string | null; status: string; externalPaymentId: string; date: string }[] }>(`/api/admin/transactions?${qs}`);
  if (!fin.data) return <Spinner />;
  const d = fin.data;
  const stat = (l: string, v: string | number) => <div className="card"><p className="label">{l}</p><p className="text-2xl font-bold">{v}</p></div>;
  return <>
    <PageTitle title="Financeiro" sub="Valores vêm de pagamentos confirmados no Mercado Pago." />
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {stat("Receita total", money(d.revenueTotalCents))}{stat("Receita do mês", money(d.revenueMonthCents))}
      {stat("Assinaturas ativas", d.subscriptions.authorized ?? 0)}{stat("Assinaturas canceladas", d.subscriptions.cancelled ?? 0)}
      {stat("Pagamentos aprovados", d.payments.approved ?? 0)}{stat("Pendentes", (d.payments.pending ?? 0) + (d.payments.in_process ?? 0))}
      {stat("Recusados", d.payments.rejected ?? 0)}{stat("Servidores Premium", d.premiumClients)}
    </div>
    <h2 className="mb-2 mt-6 font-semibold">Planos mais contratados</h2>
    <div className="card text-sm">{d.topPlans.length ? d.topPlans.map((t) => <div key={t.plan} className="flex justify-between"><span>{t.plan}</span><b>{t.count}</b></div>) : "Sem assinaturas ativas."}</div>
    <h2 className="mb-2 mt-6 font-semibold">Transações ({tx.data?.total ?? 0})</h2>
    <div className="mb-3 grid gap-2 sm:grid-cols-4">
      <select className="input" value={flt.status} onChange={(e) => setFlt({ ...flt, status: e.target.value })}><option value="">Todos status</option><option>approved</option><option>pending</option><option>rejected</option><option>refunded</option></select>
      <input className="input" placeholder="Cliente" value={flt.client} onChange={(e) => setFlt({ ...flt, client: e.target.value })} />
      <input className="input" type="date" value={flt.from} onChange={(e) => setFlt({ ...flt, from: e.target.value })} />
      <input className="input" type="date" value={flt.to} onChange={(e) => setFlt({ ...flt, to: e.target.value })} />
    </div>
    <Table head={["Cliente", "Servidor", "Plano", "Valor", "Método", "Status", "ID", "Data"]}>{tx.data?.items.map((t) => <Tr key={t.id}><td>{t.client}</td><td>{t.guild}</td><td>{t.plan ?? "—"}</td><td>{money(t.amountCents)}</td><td>{t.method ?? "—"}</td><td><StatusBadge s={t.status} /></td><td>{t.externalPaymentId}</td><td>{dateBR(t.date)}</td></Tr>)}</Table>
  </>;
}

function Coupons() {
  const { data, reload } = useApi<{ id: string; code: string; percentOff: number | null; amountOffCents: number | null; usedCount: number; active: boolean }[]>("/api/admin/coupons");
  const [f, setF] = useState({ code: "", percentOff: 10 });
  return <><PageTitle title="Cupons" />
    <Pending name="Aplicação de cupons no checkout" note="O cadastro funciona, mas os cupons ainda não são aplicados ao valor cobrado no Mercado Pago (exigiria plano/valor dedicado)." />
    <div className="card my-4 flex flex-wrap items-end gap-3"><Field label="Código"><input className="input" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field><Field label="% de desconto"><input className="input" type="number" value={f.percentOff} onChange={(e) => setF({ ...f, percentOff: Number(e.target.value) })} /></Field>
      <ActionButton onClick={async () => { await api("/api/admin/coupons", { method: "POST", body: f }); reload(); }}>Criar</ActionButton></div>
    <Table head={["Código", "Desconto", "Usos"]}>{data?.map((c) => <Tr key={c.id}><td>{c.code}</td><td>{c.percentOff ? `${c.percentOff}%` : money(c.amountOffCents ?? 0)}</td><td>{c.usedCount}</td></Tr>)}</Table></>;
}

function Modules() {
  const { data, reload } = useApi<{ key: string; enabled: boolean }[]>("/api/admin/modules");
  const pol = useApi<{ graceDays: number; pausedPolicy: string }>("/api/admin/billing-policy");
  const [p, setP] = useState<{ graceDays: number; pausedPolicy: string } | null>(null);
  useEffect(() => { if (pol.data) setP(pol.data); }, [pol.data]);
  return <><PageTitle title="Recursos" sub="Desativar um módulo aqui o desliga em todos os servidores (o bot respeita em até 20s)." />
    <div className="card space-y-3">{data?.map((m) => <Toggle key={m.key} label={m.key} checked={m.enabled} onChange={async (v) => { await api(`/api/admin/modules/${m.key}`, { method: "PUT", body: { enabled: v } }); reload(); }} />)}</div>
    <h2 className="mb-2 mt-6 font-semibold">Política de cobrança</h2>
    {p && <div className="card space-y-3"><Field label="Dias de tolerância após pagamento recusado"><input className="input max-w-[8rem]" type="number" value={p.graceDays} onChange={(e) => setP({ ...p, graceDays: Number(e.target.value) })} /></Field>
      <Field label="Assinatura pausada"><select className="input max-w-xs" value={p.pausedPolicy} onChange={(e) => setP({ ...p, pausedPolicy: e.target.value })}><option value="revoke">Revogar acesso imediatamente</option><option value="keep_until_period_end">Manter até o fim do período pago</option></select></Field>
      <ActionButton onClick={async () => { await api("/api/admin/billing-policy", { method: "PUT", body: p }); pol.reload(); }}>Salvar política</ActionButton></div>}</>;
}

function Gateway() {
  const { data, reload, error } = useApi<{ hasAccessToken: boolean; hasWebhookSecret: boolean; publicKey: string | null; environment: string; webhookUrl: string; lastCheckedAt: string | null; lastCheckOk: boolean | null; accountId: string | null }>("/api/admin/mercadopago");
  const [f, setF] = useState({ accessToken: "", publicKey: "", webhookSecret: "", environment: "sandbox" });
  const [res, setRes] = useState<string | null>(null);
  useEffect(() => { if (data) setF((x) => ({ ...x, publicKey: data.publicKey ?? "", environment: data.environment })); }, [data]);
  if (!data) return <><ErrorBox error={error} /><Spinner /></>;
  return <><PageTitle title="Gateway de pagamento — Mercado Pago" sub="Credenciais ficam só no backend, criptografadas. Os campos não exibem valores salvos." />
    <div className="card space-y-3">
      <p className="text-sm">Status: {data.hasAccessToken ? <StatusBadge s={data.lastCheckOk === false ? "error" : data.lastCheckOk ? "active" : "pending"} /> : <span className="text-yellow-300">Access Token não configurado</span>} {data.accountId && <span className="text-gray-400">conta {data.accountId}</span>}</p>
      <p className="text-xs text-gray-400">Última verificação: {dateBR(data.lastCheckedAt)}</p>
      <Field label="URL do webhook (cadastre no painel do Mercado Pago)"><input readOnly className="input" value={data.webhookUrl} /></Field>
      <p className="text-xs text-gray-500">Eventos: subscription_preapproval, subscription_authorized_payment, subscription_preapproval_plan, payment.</p>
      <Field label={data.hasAccessToken ? "Access Token (salvo — preencha para substituir)" : "Access Token"}><input className="input" type="password" autoComplete="off" value={f.accessToken} onChange={(e) => setF({ ...f, accessToken: e.target.value })} /></Field>
      <Field label="Public Key (opcional)"><input className="input" value={f.publicKey} onChange={(e) => setF({ ...f, publicKey: e.target.value })} /></Field>
      <Field label={data.hasWebhookSecret ? "Assinatura secreta do webhook (salva)" : "Assinatura secreta do webhook"} hint="Sem ela todos os webhooks são rejeitados."><input className="input" type="password" autoComplete="off" value={f.webhookSecret} onChange={(e) => setF({ ...f, webhookSecret: e.target.value })} /></Field>
      <Field label="Ambiente"><select className="input max-w-xs" value={f.environment} onChange={(e) => setF({ ...f, environment: e.target.value })}><option value="sandbox">Sandbox</option><option value="production">Produção</option></select></Field>
      <div className="flex flex-wrap gap-2">
        <ActionButton onClick={async () => { const b: Record<string, string> = { environment: f.environment, publicKey: f.publicKey }; if (f.accessToken) b.accessToken = f.accessToken; if (f.webhookSecret) b.webhookSecret = f.webhookSecret; await api("/api/admin/mercadopago", { method: "PUT", body: b }); setF({ ...f, accessToken: "", webhookSecret: "" }); reload(); }}>Salvar</ActionButton>
        <ActionButton className="btn-ghost" onClick={async () => { const r = await api<{ ok: boolean; error?: string }>("/api/admin/mercadopago/test", { method: "POST", body: {} }); setRes(r.ok ? "Conexão OK" : `Falhou: ${r.error}`); reload(); }}>Testar conexão</ActionButton>
      </div>
      {res && <p className="text-sm">{res}</p>}
    </div></>;
}

function AuditLogs() {
  const { data } = useApi<{ id: string; action: string; userId: string | null; guildId: string | null; createdAt: string }[]>("/api/admin/audit");
  return <><PageTitle title="Logs globais" /><Table head={["Ação", "Usuário", "Servidor", "Data"]}>{data?.map((l) => <Tr key={l.id}><td>{l.action}</td><td>{l.userId ?? "—"}</td><td>{l.guildId ?? "—"}</td><td>{dateBR(l.createdAt)}</td></Tr>)}</Table></>;
}

function Webhooks() {
  const { data } = useApi<{ id: string; eventType: string; eventId: string; processingStatus: string; error: string | null; receivedAt: string }[]>("/api/admin/webhook-events");
  return <><PageTitle title="Eventos de webhook" /><Table head={["Tipo", "ID", "Status", "Recebido", "Erro"]}>{data?.map((w) => <Tr key={w.id}><td>{w.eventType}</td><td className="text-xs">{w.eventId}</td><td><StatusBadge s={w.processingStatus} /></td><td>{dateBR(w.receivedAt)}</td><td className="text-red-400">{w.error ?? ""}</td></Tr>)}</Table></>;
}

function Health() {
  const { data, reload } = useApi<{ api: { ok: boolean; uptimeSec: number }; database: { ok: boolean }; bot: { ok: boolean; lastHeartbeat: string | null; guilds: number | null; pingMs: number | null; customInstances: number }; mercadopago: { configured: boolean; lastCheckOk: boolean | null; environment: string } }>("/api/admin/health");
  if (!data) return <Spinner />;
  const row = (l: string, ok: boolean, extra: string) => <div className="card flex items-center justify-between"><span>{l}</span><span className="flex items-center gap-3 text-sm text-gray-400">{extra}<StatusBadge s={ok ? "active" : "error"} /></span></div>;
  return <><PageTitle title="Saúde da infraestrutura" /><div className="space-y-3">
    {row("API", data.api.ok, `uptime ${data.api.uptimeSec}s`)}{row("Banco de dados", data.database.ok, "")}
    {row("Bot Discord", data.bot.ok, `último heartbeat ${dateBR(data.bot.lastHeartbeat)} • ${data.bot.guilds ?? "?"} servidores • ${data.bot.pingMs ?? "?"}ms • ${data.bot.customInstances} instâncias próprias`)}
    {row("Mercado Pago", data.mercadopago.configured && data.mercadopago.lastCheckOk !== false, `${data.mercadopago.environment}${data.mercadopago.configured ? "" : " • não configurado"}`)}
  </div><button className="btn-ghost mt-4" onClick={reload}>Atualizar</button></>;
}
