# Status real (honesto) — dezembro/2026

**Nada abaixo foi testado contra Discord, Mercado Pago ou Render reais.** O ambiente de desenvolvimento não tinha acesso a essas APIs nem ao download do engine do Prisma. Verificado: build do front-end, 9 testes unitários (regras de Premium, permissões, AES-GCM, assinatura do webhook). A compilação de `api` e `bot` depende de `prisma generate` e precisa ser confirmada por você (`npm run build`).

| Módulo | Estado |
|---|---|
| Login Discord OAuth2, sessão, servidores, permissões reais | Implementado, não testado em produção |
| Instalação do bot, registro de servidor, configs iniciais | Implementado, não testado |
| Isolamento por servidor (guard em todas as rotas `/api/guilds/:id`) | Implementado |
| Moderação (12 comandos), casos, advertências | Implementado, não testado |
| Segurança: anti-spam, anti-link, menções, anti-bot, anti-raid | Implementado, não testado |
| Segurança: canais/cargos suspeitos, verificação | **Pendente** |
| Tickets (painel, categorias, privados, add/remove, fechar, reabrir, transcrição, avaliação) | Implementado, não testado |
| Boas-vindas / saída / cargos automáticos | Implementado (imagem gerada com avatar/membros: só embed com avatar; sem arte composta) |
| IA | Configuração e chave criptografada salvas; **bot não responde com IA** (pendente) |
| XP, Economia, Música, Sorteios, Twitch, YouTube, Eventos/Sugestões | Tabelas criadas; **lógica pendente** |
| Mercado Pago: planos, checkout, webhook (HMAC + consulta à API + idempotência), cancelar/reativar, PIX avulso | Implementado, não testado com credenciais reais |
| Cupons | Cadastro apenas; **não aplicados** na cobrança |
| Painel financeiro Master | Implementado |
| Bot com token próprio | Credencial criptografada, validação, ativação pelo worker; vínculo servidor↔instância pelo painel **pendente** |
| Métricas de mensagens / gráficos | **Pendente** |
| Redis | Não usado |
| Migrações versionadas | Gerar com `prisma migrate dev --name init` (não foi possível aqui) |
