import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { PageTitle } from "../ui";

/**
 * Retorno do checkout. Esta página NÃO libera Premium: ela só consulta o estado
 * que o servidor confirmou junto ao Mercado Pago.
 */
export default function BillingReturn() {
  const [sp] = useSearchParams();
  const sub = sp.get("sub");
  const [state, setState] = useState<{ status: string; premiumActive: boolean; message?: string } | null>(null);

  useEffect(() => {
    if (!sub) return;
    let stop = false, tries = 0;
    const poll = async () => {
      try { const r = await api<{ status: string; premiumActive: boolean; message?: string }>(`/api/billing/return-status?sub=${sub}`); if (!stop) setState(r); if (r.premiumActive) return; } catch { /* tenta de novo */ }
      if (!stop && ++tries < 20) setTimeout(poll, 3000);
    };
    void poll();
    return () => { stop = true; };
  }, [sub]);

  return (
    <main className="mx-auto max-w-xl px-4 py-12">
      <PageTitle title="Contratação" />
      <div className="card">
        {!state && <p className="text-sm text-gray-400">Consultando o Mercado Pago…</p>}
        {state?.premiumActive && <p className="text-green-300">Pagamento confirmado! O Premium já está ativo.</p>}
        {state && !state.premiumActive && <p className="text-yellow-300">Status atual: <b>{state.status}</b>. {state.message ?? "O Premium será liberado automaticamente assim que o pagamento for confirmado."}</p>}
        <Link to="/dashboard" className="btn-ghost mt-4">Voltar ao painel</Link>
      </div>
    </main>
  );
}
