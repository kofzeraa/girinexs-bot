import { useState, type ReactNode } from "react";
import { ApiError } from "./api";

export const Spinner = () => <div className="p-6 text-sm text-gray-400">Carregando…</div>;

export function ErrorBox({ error }: { error: Error | null }) {
  if (!error) return null;
  return <div className="rounded-lg border border-brand-dark bg-brand-dark/20 p-3 text-sm text-red-300">{error.message}</div>;
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-gray-500">{hint}</span>}
    </label>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className="flex items-center gap-3 text-sm">
      <span className={`relative h-6 w-11 rounded-full transition ${checked ? "bg-brand shadow-neon" : "bg-line"}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${checked ? "left-[22px]" : "left-0.5"}`} />
      </span>
      {label}
    </button>
  );
}

export interface DiscordData {
  channels: { id: string; name: string; type: number; parentId: string | null }[];
  roles: { id: string; name: string; color: number }[];
}

export function ChannelSelect({ data, value, onChange, types = [0], allowNone = true }: {
  data: DiscordData | null; value: string | null | undefined; onChange: (v: string | null) => void; types?: number[]; allowNone?: boolean;
}) {
  return (
    <select className="input" value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
      {allowNone && <option value="">— nenhum —</option>}
      {data?.channels.filter((c) => types.includes(c.type)).map((c) => <option key={c.id} value={c.id}>{types.includes(4) && types.length === 1 ? c.name : `#${c.name}`}</option>)}
    </select>
  );
}

export function RoleMulti({ data, value, onChange }: { data: DiscordData | null; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {data?.roles.map((r) => {
        const on = value.includes(r.id);
        return (
          <button key={r.id} type="button" onClick={() => onChange(on ? value.filter((x) => x !== r.id) : [...value, r.id])}
            className={`badge border ${on ? "border-brand bg-brand/20 text-white" : "border-line text-gray-400"}`}>
            {r.name}
          </button>
        );
      })}
      {!data?.roles.length && <span className="text-xs text-gray-500">Nenhum cargo carregado.</span>}
    </div>
  );
}

/** Botão que executa uma ação assíncrona, mostrando estado e erro. */
export function ActionButton({ onClick, children, className = "btn-primary", confirm }: {
  onClick: () => Promise<unknown>; children: ReactNode; className?: string; confirm?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col gap-1">
      <button className={className} disabled={busy} onClick={async () => {
        if (confirm && !window.confirm(confirm)) return;
        setBusy(true); setErr(null);
        try { await onClick(); } catch (e) { setErr(e instanceof ApiError || e instanceof Error ? e.message : "Erro"); } finally { setBusy(false); }
      }}>{busy ? "Aguarde…" : children}</button>
      {err && <span className="text-xs text-red-400">{err}</span>}
    </span>
  );
}

export function PageTitle({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className="mb-5">
      <h1 className="text-2xl font-bold">{title}</h1>
      {sub && <p className="mt-1 text-sm text-gray-400">{sub}</p>}
    </div>
  );
}

export function Pending({ name, note }: { name: string; note: string }) {
  return (
    <div className="card border-dashed">
      <span className="badge bg-yellow-500/20 text-yellow-300">Pendente de implementação</span>
      <h2 className="mt-3 text-lg font-semibold">{name}</h2>
      <p className="mt-1 text-sm text-gray-400">{note}</p>
    </div>
  );
}

export function StatusBadge({ s }: { s: string }) {
  const good = ["authorized", "approved", "active", "processed", "open"];
  const bad = ["rejected", "cancelled", "payment_failed", "expired", "failed", "error"];
  const cls = good.includes(s) ? "bg-green-500/20 text-green-300" : bad.includes(s) ? "bg-red-500/20 text-red-300" : "bg-yellow-500/20 text-yellow-300";
  return <span className={`badge ${cls}`}>{s}</span>;
}
