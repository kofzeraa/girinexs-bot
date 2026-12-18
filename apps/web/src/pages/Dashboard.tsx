import { Link, useSearchParams } from "react-router-dom";
import { useApi } from "../api";
import { ErrorBox, PageTitle, Spinner } from "../ui";

interface G { id: string; name: string; icon: string | null; botPresent: boolean; suspended: boolean; memberCount: number | null; inviteUrl: string | null }

export default function Dashboard() {
  const { data, error, loading } = useApi<G[]>("/api/guilds");
  const [sp] = useSearchParams();
  if (loading) return <Spinner />;
  return (
    <main className="mx-auto max-w-6xl px-4 py-8">
      <PageTitle title="Meus servidores" sub="Somente servidores onde você é dono ou tem Administrador / Gerenciar Servidor." />
      {sp.get("install") === "pending" && <p className="mb-4 rounded-lg border border-line p-3 text-sm text-yellow-300">Instalação iniciada — o servidor aparece aqui assim que o bot entrar.</p>}
      <ErrorBox error={error} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {data?.map((g) => (
          <div key={g.id} className="card flex items-center gap-4">
            {g.icon ? <img className="h-12 w-12 rounded-full" alt="" src={`https://cdn.discordapp.com/icons/${g.id}/${g.icon}.png?size=64`} />
              : <div className="flex h-12 w-12 items-center justify-center rounded-full bg-line font-bold">{g.name[0]}</div>}
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold">{g.name}</p>
              <p className="text-xs text-gray-400">{g.botPresent ? `Bot conectado${g.memberCount ? ` • ${g.memberCount} membros` : ""}` : "Bot não instalado"}</p>
              {g.suspended && <span className="badge bg-red-500/20 text-red-300">Suspenso</span>}
            </div>
            {g.botPresent && !g.suspended ? <Link className="btn-primary" to={`/dashboard/${g.id}`}>Gerenciar</Link>
              : g.inviteUrl ? <a className="btn-ghost" href={g.inviteUrl}>Adicionar bot</a> : null}
          </div>
        ))}
      </div>
      {data?.length === 0 && <p className="text-sm text-gray-400">Você não administra nenhum servidor.</p>}
      <a className="btn-primary mt-6" href="/api/bot/invite">ADICIONAR GIRINEXS BOT</a>
    </main>
  );
}
