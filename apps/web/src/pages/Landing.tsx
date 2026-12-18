import { useApi, money, type Me } from "../api";

interface PublicPlan {
  id: string; name: string; description: string | null; tier: string; priceCents: number;
  frequency: number; frequencyType: string; features: string[]; purchasable: boolean;
}

const FEATURES: { name: string; ready: boolean; text: string }[] = [
  { name: "Moderação", ready: true, text: "ban, kick, timeout, warn, clear, purge, lock, slowmode e histórico de casos." },
  { name: "Segurança", ready: true, text: "Anti-spam, anti-link, menções em excesso, anti-bot e anti-raid (alguns no Premium)." },
  { name: "Tickets", ready: true, text: "Painel, categorias, canais privados, transcrição, reabertura e avaliação." },
  { name: "Boas-vindas", ready: true, text: "Mensagem de entrada/saída, imagem, cargos automáticos e embed." },
  { name: "Inteligência artificial", ready: false, text: "Configuração e limites prontos; resposta no Discord ainda em desenvolvimento." },
  { name: "XP, Economia, Música, Sorteios, Twitch, YouTube, Eventos", ready: false, text: "Estrutura de dados pronta; comandos do bot em desenvolvimento." },
];

const FAQ = [
  ["Preciso informar o token do meu bot?", "Não. O bot oficial é compartilhado; cada servidor tem configurações, plano e dados independentes. O bot próprio é opcional (plano Business)."],
  ["Quem pode configurar um servidor?", "Quem é dono ou tem Administrador/Gerenciar Servidor no Discord — verificado diretamente na API do Discord."],
  ["Quando o Premium é liberado?", "Somente depois que o Mercado Pago confirma o pagamento. Voltar à página de sucesso não libera nada."],
  ["Posso cancelar?", "Sim, pelo painel. O acesso continua até o fim do período já pago."],
];

export function Landing({ me }: { me: Me | null }) {
  const { data: plans } = useApi<PublicPlan[]>("/api/plans");
  return (
    <main>
      <section className="relative overflow-hidden border-b border-line">
        <div className="pointer-events-none absolute -top-32 left-1/2 h-80 w-[40rem] -translate-x-1/2 rounded-full bg-brand/20 blur-3xl" />
        <div className="relative mx-auto max-w-4xl px-4 py-20 text-center">
          <h1 className="text-4xl font-extrabold sm:text-6xl">Gerencie seu servidor com o <span className="text-brand">Girinexs BOT</span></h1>
          <p className="mx-auto mt-5 max-w-2xl text-gray-300">Moderação, segurança, tickets e boas-vindas configurados por um painel web. Cada servidor com suas próprias regras, plano e personalização.</p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            {me ? <a href="/dashboard" className="btn-primary">Abrir painel</a> : <a href="/api/auth/discord" className="btn-primary">Entrar com Discord</a>}
            <a href={me ? "/api/bot/invite" : "/api/auth/discord"} className="btn-ghost">ADICIONAR GIRINEXS BOT</a>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-14">
        <h2 className="mb-6 text-2xl font-bold">Funcionalidades</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <div key={f.name} className="card">
              <span className={`badge ${f.ready ? "bg-green-500/20 text-green-300" : "bg-yellow-500/20 text-yellow-300"}`}>{f.ready ? "Disponível" : "Em desenvolvimento"}</span>
              <h3 className="mt-3 font-semibold">{f.name}</h3>
              <p className="mt-1 text-sm text-gray-400">{f.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 pb-14">
        <h2 className="mb-6 text-2xl font-bold">Planos</h2>
        <div className="grid gap-4 md:grid-cols-3">
          {plans?.map((p) => (
            <div key={p.id} className="card">
              <h3 className="text-lg font-bold">{p.name}</h3>
              <p className="mt-1 text-2xl font-extrabold text-brand">
                {p.priceCents === 0 ? "Grátis" : `${money(p.priceCents)}`}
                {p.priceCents > 0 && <span className="text-sm font-normal text-gray-400"> / {p.frequency > 1 ? p.frequency : ""} {p.frequencyType === "months" ? "mês" : "dia(s)"}</span>}
              </p>
              {p.description && <p className="mt-2 text-sm text-gray-400">{p.description}</p>}
              <ul className="mt-3 space-y-1 text-sm">{(p.features ?? []).map((f) => <li key={f}>• {f}</li>)}</ul>
            </div>
          ))}
          {plans && plans.length === 0 && <p className="text-sm text-gray-400">Nenhum plano publicado ainda.</p>}
        </div>
      </section>

      <section className="mx-auto max-w-3xl px-4 pb-20">
        <h2 className="mb-6 text-2xl font-bold">Perguntas frequentes</h2>
        <div className="space-y-3">
          {FAQ.map(([q, a]) => (
            <details key={q} className="card"><summary className="cursor-pointer font-semibold">{q}</summary><p className="mt-2 text-sm text-gray-400">{a}</p></details>
          ))}
        </div>
      </section>
    </main>
  );
}

export function Docs() {
  const cmds: [string, string][] = [
    ["/ban, /kick", "Expulsa/bane um membro (respeita hierarquia de cargos). Registra caso e log."],
    ["/timeout, /untimeout", "Silencia por 1 min–28 dias / remove."],
    ["/warn, /warnings", "Advertências ativas por membro."],
    ["/clear, /purge", "Apaga mensagens (até 100 / até 500). Mensagens com +14 dias não podem ser apagadas em massa."],
    ["/lock, /unlock, /slowmode", "Tranca, destranca e define modo lento."],
    ["/modlogs", "Histórico de punições de um membro."],
    ["/ticket panel|close|add|remove|transcript", "Gerenciamento do sistema de tickets."],
  ];
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="mb-6 text-3xl font-bold">Documentação</h1>
      <h2 className="mb-3 text-xl font-semibold">Comandos</h2>
      <div className="space-y-2">{cmds.map(([c, d]) => <div key={c} className="card"><code className="text-brand">{c}</code><p className="mt-1 text-sm text-gray-400">{d}</p></div>)}</div>
      <h2 className="mb-3 mt-8 text-xl font-semibold">Configurando os módulos</h2>
      <ol className="list-decimal space-y-2 pl-5 text-sm text-gray-300">
        <li>Entre com o Discord e adicione o bot ao servidor em <b>Meus servidores</b>.</li>
        <li>Em <b>Configurações</b>, ative/desative módulos. Mudanças chegam ao bot em até 20 segundos.</li>
        <li><b>Moderação:</b> defina o canal de logs e cargos de moderação em <b>Moderação</b>.</li>
        <li><b>Segurança:</b> ajuste limites do anti-spam/anti-link; anti-raid, anti-bot e menções exigem Premium.</li>
        <li><b>Tickets:</b> escolha categoria e cargos de suporte e publique o painel com <code>/ticket panel</code>.</li>
        <li><b>Boas-vindas:</b> use <code>{"{user}"}</code>, <code>{"{username}"}</code>, <code>{"{server}"}</code> e <code>{"{memberCount}"}</code>.</li>
      </ol>
    </main>
  );
}
