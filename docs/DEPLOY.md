# Deploy passo a passo

## 1. Discord Developer Portal (https://discord.com/developers/applications)
1. **New Application** → "Girinexs BOT". Copie o **Application ID** (= `DISCORD_CLIENT_ID`).
2. **Bot** → *Reset Token* e copie (= `DISCORD_TOKEN`; nunca em repositório/frontend).
3. **Bot → Privileged Gateway Intents**: ative **Server Members Intent** e **Message Content Intent** (obrigatórios para boas-vindas, anti-raid, anti-link e anti-spam). Acima de 100 servidores o Discord exige verificação desses intents.
4. **OAuth2** → copie o **Client Secret** (= `DISCORD_CLIENT_SECRET`).
5. **OAuth2 → Redirects**, cadastre exatamente:
   - `https://SEU-DOMINIO/api/auth/discord/callback` (= `DISCORD_REDIRECT_URI`)
   - `https://SEU-DOMINIO/api/bot/installed` (retorno da instalação do bot)
6. Seu ID de usuário Discord (modo desenvolvedor → copiar ID) vai em `MASTER_DISCORD_IDS` para acessar `/admin`.
- Escopos usados: login `identify email guilds`; instalação `bot applications.commands`.

## 2. Render
1. Suba o repositório no GitHub (sem `.env`).
2. Render → **New → Blueprint** → selecione o repositório (usa `render.yaml`): cria `girinexs-web`, `girinexs-bot` (worker, 1 instância) e `girinexs-database`.
3. Preencha as variáveis `sync:false`:
   - `ENCRYPTION_KEY` (`openssl rand -base64 32`) — **igual no web e no bot**; se perdê-la, tokens salvos ficam ilegíveis.
   - `APP_BASE_URL` = `https://SEU-DOMINIO` · `DISCORD_*` · `MASTER_DISCORD_IDS`
   - `MERCADOPAGO_*` (ou configure depois no painel Master → Gateway)
4. Deploy. O `preDeployCommand` aplica o schema e cria os planos base (inativos, preço 0).
5. Health check: `/healthz`. Logs são JSON estruturado, sem tokens.
6. **Domínio próprio**: web service → Settings → Custom Domains → adicione o domínio e crie o CNAME indicado no seu DNS; o HTTPS é emitido automaticamente. Atualize `APP_BASE_URL`, `DISCORD_REDIRECT_URI` e os redirects no Discord.
7. Redis: não é usado pelo código atual (variável opcional reservada).

O bot nunca roda em duas instâncias: um *lease* no banco bloqueia a segunda; em deploys o Render encerra a antiga (SIGTERM → graceful shutdown) e a nova assume em até ~60s.

## 3. Mercado Pago
1. Painel de desenvolvedor → crie a aplicação e pegue **Access Token** (teste ou produção) e **Public Key**.
2. Em **Webhooks**, URL `https://SEU-DOMINIO/api/webhooks/mercadopago`, eventos: `subscription_preapproval`, `subscription_authorized_payment`, `subscription_preapproval_plan`, `payment`. Copie a **assinatura secreta** → painel Master → Gateway (ou `MERCADOPAGO_WEBHOOK_SECRET`). Sem ela todos os webhooks são recusados.
3. Painel Master → Gateway → **Testar conexão**.
4. Master → Planos: defina nome/preço/benefícios, marque **ativo** e clique **Sincronizar MP** (cria via `POST /preapproval_plan`).
5. Teste com contas de teste do Mercado Pago (sandbox) o ciclo completo: assinar → webhook → Premium liberado → cancelar.

### Sandbox → Produção
1. Troque o Access Token pelo de **produção** (Gateway, ambiente = Produção) e atualize a assinatura secreta do webhook de produção.
2. Os planos criados em sandbox não valem em produção: clique **Sincronizar MP** de novo após limpar o campo do ID do plano no banco (ou crie planos novos).
3. Refaça um pagamento real de baixo valor e confira em Master → Webhooks que o evento foi `processed`.

## 4. Convidar o bot
Dashboard → **ADICIONAR GIRINEXS BOT** → escolha o servidor. O retorno registra o servidor e libera o painel.
