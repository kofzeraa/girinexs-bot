import { Link, Navigate, Route, Routes } from "react-router-dom";
import { api, useApi, type Me } from "./api";
import { Spinner } from "./ui";
import Admin from "./pages/Admin";
import BillingReturn from "./pages/BillingReturn";
import Dashboard from "./pages/Dashboard";
import { Docs, Landing } from "./pages/Landing";
import GuildPanel from "./pages/GuildPanel";

export function TopBar({ me }: { me: Me | null }) {
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-ink/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
        <Link to="/" className="flex items-center gap-2 text-lg font-extrabold">
          <span className="h-3 w-3 rounded-full bg-brand shadow-neon" /> Girinexs <span className="text-brand">BOT</span>
        </Link>
        <nav className="flex items-center gap-3 text-sm">
          <Link to="/docs" className="text-gray-300 hover:text-white">Documentação</Link>
          {me ? (
            <>
              <Link to="/dashboard" className="btn-ghost">Painel</Link>
              {me.isMaster && <Link to="/admin" className="btn-ghost">Master</Link>}
              <button className="text-gray-400 hover:text-white" onClick={async () => { await api("/api/auth/logout", { method: "POST", body: {} }); window.location.href = "/"; }}>Sair</button>
            </>
          ) : (
            <a href="/api/auth/discord" className="btn-primary">Entrar com Discord</a>
          )}
        </nav>
      </div>
    </header>
  );
}

export default function App() {
  const { data: me, loading } = useApi<Me>("/api/me"); // 401 => null (visitante)
  if (loading) return <Spinner />;
  const guard = (el: JSX.Element) => (me ? el : <Navigate to="/" replace />);
  return (
    <>
      <TopBar me={me} />
      <Routes>
        <Route path="/" element={<Landing me={me} />} />
        <Route path="/docs" element={<Docs />} />
        <Route path="/dashboard" element={guard(<Dashboard />)} />
        <Route path="/dashboard/:guildId/*" element={guard(<GuildPanel me={me!} />)} />
        <Route path="/billing/return" element={guard(<BillingReturn />)} />
        <Route path="/admin/*" element={me?.isMaster ? <Admin /> : <Navigate to="/" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}
