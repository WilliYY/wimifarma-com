# 11 - Seguranca

## Inatividade e computadores compartilhados

O cookie `WFHOME` vale para a sessão do navegador. A Home separa seus arquivos PHP em diretório privado fora do site, com modo 0700, e usa modo estrito. Após 30 dias sem visita à Home, o acesso exige autenticação. Sair, trocar de operador ou desativar a conta invalida o acesso anterior. O navegador pode restaurar cookies de sessão quando reabre as abas. Use **Sair** para encerrar o acesso no computador compartilhado.

O SSO dos módulos continua assinado e tem validade própria, por padrão de oito horas. Quando as duas fontes do perfil XP recusam a sessão, a Home pode renovar o SSO por `HEAD /` com `X-WF-Home-Session` da própria página. A Home confere sessão, CSRF, usuário ativo e perfil. Uma aba antiga não pode renovar a sessão de outra pessoa. A Home distingue conta desativada de falha temporária do core e responde 503 quando não consegue verificar o acesso.

Formulário vencido nunca executa a ação. A resposta 303 volta à Home por GET com aviso único. Atualizar a página não deve repetir o envio. As verificações de permissão do Ponto continuam obrigatórias.

## XP e Cotação

O monitoramento público do XP retorna apenas o estado do serviço. Estatísticas de vendas, pontuação e usuários ficam no diagnóstico protegido com autenticação da conta mestre. A auditoria local acompanha a venda, o cancelamento e a inativação na mesma transação.

A [Cotação](19-cotacao-tempo-real.md) distingue a origem do login. O navegador revalida a identidade da aba e o CSRF sem renovar as credenciais do operador anterior. Rascunhos não enviados permanecem em memória na aba aberta.

## Origem das batidas de ponto

O PHP registra a origem das novas batidas pessoais no core. Usa o endereço da conexão e aceita `X-Real-IP` apenas se o par imediato for o endereço resolvido de `nginx-proxy-manager-app-1`. O proxy deve sobrescrever esse cabeçalho com `$remote_addr`. Antes de mudar a rede ou o proxy, valide a resolução pelo container web e a configuração efetiva do Nginx. Não use `X-Forwarded-For` enviado pelo cliente para identificar a batida.

O tipo do aparelho é uma estimativa baseada em `Sec-CH-UA-Mobile` e `User-Agent`. Guarda-se a categoria, sem o texto completo do navegador no Ponto. IP e categoria servem para consulta pelo titular e pelo mestre, sem autorizar ou bloquear uma batida. Uma rede compartilhada pode apresentar o mesmo endereço para vários aparelhos. Os horários são definidos pelo servidor e as revisões preservam os originais. Consulte [Ponto](40-ponto.md).

## Correcoes da auditoria - 2026-10-30

- Notas, Usuarios, Codigos, Gestao, Pedidos, Tarefa, XP, Financeiro, Cashback e Cotacao usam limitador persistente no core nos logins diretos. As identidades por usuario, IP e par sao compartilhadas com a Home; renovar a sessao nao remove o bloqueio. Falha no core interrompe a autenticacao, sem fallback para limite apenas em cookie ou memoria local.
- A origem de autenticacao diferencia login direto e SSO. SSO invalido nao permite recuperar a sessao antiga; SSO ausente encerra sessoes originadas na Home. A troca de operador exige identidade atual. `WFNOTAS` participa da limpeza de cookies da Home.
- Financeiro verifica o fechamento ao alterar faturamento e serializa escritas internas repetidas pela chave de idempotencia. Lancamento, totais, auditoria local e resultado idempotente confirmam ou revertem juntos.
- Express passa a exigir `^4.22.3`, com `body-parser` e `proxy-addr` corrigidos nos locks. XP usa Multer `2.5.0`; dependencias transitivas vulneraveis tambem foram atualizadas. A auditoria NPM deve abranger os 17 apps, incluindo dependencias de desenvolvimento.
- Regressoes de comportamento: `node --test scripts/test-module-auth.cjs scripts/test-cashback-cotacao-auth.cjs` e `npm test --prefix apps/financeiro`. Detalhes em `docs/16-testes.md`.

## O que esta parte do sistema faz

Registra cuidados de seguranca ja existentes e riscos encontrados durante a migracao.

## Controles existentes

- `.gitignore` protege `.env`, `mysql/`, backups, dumps, plugins premium e configs locais.
- `.dockerignore` reduz contexto de build.
- `site/cashback/functions.php` envia headers de seguranca em modulos internos.
- CSRF e escape HTML existem nos helpers internos.
- Cookies de sessao usam `HttpOnly` e `SameSite=Lax`.
- A home `/` usa sessao propria `WFHOME` com cookie `HttpOnly`/`SameSite=Lax`, CSRF no formulario de login, botao `Sair` e autenticacao exclusiva em `core_users`; `adm`/`adm` e as credenciais paralelas por ambiente nao autenticam. Desde 2026-05-31, navegadores sem sessao de modulo nem `WFHOME_SSO` valido que tentam abrir paginas protegidas ou logins antigos dos modulos sao redirecionados para essa home, mantendo health checks, badges publicos e endpoints internos tokenizados fora desse redirecionamento.
- O Miauby interno exige uma conta ativa autenticada, mas `module_key='miauw'` e sempre liberado depois do login, inclusive quando existe uma linha historica `can_access=false`. Essa excecao nao vale para `module_key='miauw_whatsapp'`: painel, fila, automacoes e configuracoes do canal continuam sob permissao individual.
- O contador da home usa cookies anonimos `WFHOME_VISITOR` e `WFHOME_VISIT` com `HttpOnly`/`SameSite=Lax`, nao grava IP, user-agent, telefone, login nem payload bruto, e salva somente totais agregados de visitantes unicos e visitas registradas por janela de 30 minutos em `site/wp-content/uploads/wimifarma-runtime/home-counter.json`; o diretorio recebe `.htaccess` gerado para bloquear listagem/acesso direto.
- A Cotacao V2 usa cookie proprio `WFCOTACAOV2`, sessao em Redis e CSRF por token de sessao.
- Na Cotacao V2, importacao Google Sheets e restore de backup sao bloqueados para usuarios sem permissao forte (`adm`, `admin` ou `gerente`), mesmo com sessao e CSRF validos.
- A ponte interna do Miauby para a Cotacao V2 exige `X-Miauw-Internal-Token` e fica indisponivel se `COTACAO_INTERNAL_TOKEN`/`MIAUW_GUARDIAN_TOKEN` nao estiver configurado.
- `/cashback/` e atendido pelo servico Node `apps/cashback`, usa sessao propria `WFCASHBACK`, autentica somente por `core_users`, valida CSRF antes de criar cliente, compra, resgate, configuracao, atendente ou status de WhatsApp, e grava auditoria em Postgres. Atendente novo exige conta core ativa com acesso ao modulo; o backend ignora nome vindo do formulario e sincroniza `cashback_attendants.name` a partir de `core_users.display_name`/`username`.
- O Cashback rapido usa dinheiro em centavos recalculado no servidor, idempotencia por token de emissao, codigo textual atual de cinco digitos e `FOR UPDATE` no resgate. Codigos historicos de quatro digitos continuam aceitos enquanto validos. A reutilizacao de uma combinacao de cinco digitos e permitida somente quando todas as emissoes anteriores daquele numero possuem `expires_at < CURRENT_DATE`; status `usado` ou `cancelado` nao antecipa a liberacao. A geracao usa advisory lock transacional global, consulta os codigos ainda reservados e so entao escolhe entre as 100.000 combinacoes, impedindo duas emissoes concorrentes iguais. Por decisao operacional, um papel ja vencido pode coincidir com uma emissao futura depois da reciclagem; o sistema mostra a validade da emissao atual ao validar o codigo, e o atendente deve comparar essa data com o comprovante apresentado. Consulta e tentativa de uso exigem sessao, aceitam somente correspondencia exata e usam `cashback_quick_voucher_rate_limits`: ate 30 tentativas por usuario em 10 minutos, com bloqueio de 15 minutos para consulta e 30 minutos para resgate. Recibos por ID so aparecem para os vouchers lembrados na sessao que os gerou. O atendente escolhido para o papel nao substitui o `issued_by` do usuario autenticado. Solicitacao de impressao usa CSRF e nao deve ser registrada como impressao concluida.
- Comprovantes de compra identificada usam `cashback_clients.id` como `Codigo do cliente` e so podem ser carregados ou enviados para impressao quando o `purchase_id` foi lembrado em `cashbackPurchaseReceiptIds` na sessao atual. O cadastro com compra inicial segue a mesma allowlist de sessao usada por `save_redeem`; o parametro `receipt_origin` muda apenas onde o recibo aparece e nao autoriza outro ID. O recibo anonimo de `Cashback rapido` nao recebe `client_code`.
- Desde 2026-07-25, tokens, cookies, heartbeat, claim e fila da antiga Wimi Impressora nao sao aceitos: as rotas respondem `410`, dispositivos ativos perdem o token e trabalhos incompletos sao cancelados. As tabelas e os eventos antigos permanecem para auditoria. A impressao local usa apenas o comprovante protegido autorizado na sessao e nao recebe comandos remotos.
- `/cashback/internal/migration-status` e `/cashback/api/internal/summary` exigem `X-Miauw-Internal-Token` ou `X-Cashback-Internal-Token`; sem `CASHBACK_INTERNAL_TOKEN`/`MIAUW_GUARDIAN_TOKEN` configurado, recusam com 503. Esses endpoints retornam resumo/contagem operacional, sem segredo nem payload bruto.
- `/codigos/api.php` e atendido pelo servico Node `apps/codigos`, usa sessao propria `WFCODIGOS`, autentica somente por `core_users`, valida CSRF antes de criar blocos de EAN, criar, editar, reordenar ou apagar codigos e grava auditoria em Postgres/core.
- `/codigos/api/internal/summary` e `/codigos/api/internal/search` exigem `X-Miauw-Internal-Token` ou `X-Codigos-Internal-Token`; sem `CODIGOS_INTERNAL_TOKEN`/`MIAUW_GUARDIAN_TOKEN` configurado, recusam com 503. Esses endpoints retornam apenas resumo/lista de codigos, sem segredo nem payload bruto.
- `/xp/` usa sessao propria `WFXP` no servico Node, exige usuario autenticado para visualizar, restringe alimentacao de dados a `adm`, `admin` ou `gerente`, valida CSRF e valida fotos por tipo real, tamanho e dimensoes antes de salvar.
- `/usuarios/` usa sessao propria `WFUSUARIOS` no servico Node, autentica contra `core_users`, restringe o painel a `adm` ou role `admin`, valida CSRF nas acoes e registra auditoria central sem salvar senha ou hash em logs. Na criacao pelo painel, nomes com espaco/acento sao normalizados no backend para login seguro em `core_users.username`/`username_normalized`, sem relaxar autenticacao ou permissao.
- O painel Usuarios nao recupera senhas antigas por hash. Para a necessidade operacional interna, senhas criadas ou redefinidas pelo ADM ficam em um cofre cifrado `core_user_admin_passwords`, visivel apenas no painel administrativo. `core_users.password_hash` continua sendo a unica credencial usada para autenticar; logs e auditoria nunca devem guardar a senha.
- O modulo Login / Senha (`/login-senha/`) guarda acessos internos em Postgres dedicado com senha cifrada por AES-256-GCM. A permissao `login_senha` e default fechada para usuarios comuns, mesmo quando nao existem linhas legadas em `core_user_module_permissions`. Revelar/copiar senha ou login exige sessao, permissao e CSRF, e registra auditoria sem salvar a senha. Esse modulo nao deve ser exposto ao Miauby WhatsApp, Gemini, contexto generativo ou endpoint interno de leitura sem decisao nova e guardrails proprios.
- Desde 2026-10-25, por decisao operacional, as senhas ativas sao exibidas automaticamente na pagina autorizada pelo POST `reveal` existente, limitado a quatro chamadas simultaneas no navegador. Preservar AES-256-GCM, `no-store`, CSRF, revalidacao do usuario/escopo e auditoria sem valores de senha. A senha permanece fora do HTML inicial, de logs e de armazenamento local/sessionStorage; o olho permite ocultar manualmente, sincronizando a linha com o editor. Dados reais do cofre nao devem ser usados em screenshots ou fixtures de teste.
- Desde 2026-10-29, somente o username exato `adm` pode arquivar/excluir acessos ativos ou arquivados e limpar o historico, em ambos os cofres. A restricao vale no servidor para `archive`, `delete`, `delete_archived` e `clear_archived`, mesmo quando o POST possui sessao/CSRF validos e role `admin` ou `gerente`. A busca por categoria/nome/login nunca inclui o segredo cifrado ou revelado.
- Na mesma revisao, o lockfile exclusivo de `apps/login-senha` foi atualizado dentro das faixas existentes para Express 4.22.3, body-parser 1.20.9, proxy-addr 2.0.8 e qs 6.16.1, corrigindo os alertas de indisponibilidade e confianca de IP encontrados pelo npm audit. Nao houve nova dependencia direta nem migracao para Express 5. A instalacao limpa terminou sem vulnerabilidades conhecidas nessa verificacao.
- `/gestao/` usa sessao propria `WFGESTAO` persistida no Postgres da Gestao, autentica somente contra `core_users`, restringe acesso a `adm`, `admin` ou `gerente`, valida CSRF nas acoes e usa queries parametrizadas para lancar contas, adicionar itens/juros, registrar pagamentos parciais, confirmar saldo, cancelar ou reabrir contas. Desde 2026-05-30 nao ha fallback `wf_users` nem `mysql2` no app.
- `/pedidos/api/internal/arrival-summary` e `/pedidos/api/internal/confirm-arrival` exigem `X-Miauw-Internal-Token` ou `X-Pedidos-Internal-Token`; sem `PEDIDOS_INTERNAL_TOKEN`, `MIAUW_GUARDIAN_TOKEN`, `MIAUW_AGENT_INTERNAL_TOKEN` ou `MIAUW_WHATSAPP_INTERNAL_TOKEN` configurado, recusam com 503. O resumo retorna apenas titulos/valores/datas de pedidos aguardando chegada, e a confirmacao grava somente chegada auditada, nao pagamento.
- `/financeiro/api/internal/cash-closing-status` e demais endpoints internos do Financeiro exigem `X-Miauw-Internal-Token` ou `X-Financeiro-Internal-Token`; sem `FINANCEIRO_INTERNAL_TOKEN`, `MIAUW_GUARDIAN_TOKEN`, `MIAUW_AGENT_INTERNAL_TOKEN` ou `MIAUW_WHATSAPP_INTERNAL_TOKEN` configurado, recusam com 503. O status de fechamento retorna apenas resumo do dia para automacoes, sem payload bruto nem segredo.
- Em 2026-05-31, a home `/`, Codigos, Financeiro e o painel `/miauw/whatsapp/` passaram a enviar o baseline de headers `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `Content-Security-Policy` e `Strict-Transport-Security` em HTTPS. A CSP da home e do painel WhatsApp permite `unsafe-inline` somente para preservar os templates atuais com CSS/JS embutidos; objetos e frame externo seguem bloqueados.
- Em 2026-05-31, `site/cashback`, `site/financeiro` e `site/tarefa` ganharam `.htaccess` local com `Options -Indexes` e bloqueio de `*.php`, `*.phtml` e `*.phar` por HTTP. Isso preserva assets e includes internos, mas impede que telas antigas em PHP/MySQL voltem a responder se o proxy Node/Postgres for removido por engano.
- Em 2026-06-02, a auditoria de protecao adicionou bloqueio direto para `wp-config.php`, `readme.html`, `license.txt`, arquivos comuns de backup/log/dump/chave e metadados de plugins (`readme`, `changelog`, `license`). `site/wp-content/plugins/.htaccess` bloqueia listagem, metadados e artefatos sensiveis em plugins, e `site/wp-content/plugins/backuply/.htaccess` tambem bloqueia execucao HTTP direta de PHP do Backuply sem impedir o WordPress de carregar o plugin por filesystem.
- Em 2026-06-02, `site/miauw/relatorios/.htaccess` passou a negar acesso web ao diretorio inteiro de relatorios/diagnosticos gerados. Arquivos gerados continuam preservados no filesystem, mas nao devem ser baixados pelo navegador.
- Em 2026-06-02, `/miauw/agent/health` ficou publico apenas com resumo minimo sem modelos, tools ou flags internas; `/miauw/agent/status` passou a exigir `X-Miauw-Agent-Token` ou `X-Miauw-Internal-Token`, reutilizando `MIAUW_AGENT_INTERNAL_TOKEN`/`MIAUW_GUARDIAN_TOKEN`. O agente tambem envia `Cache-Control: no-store`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy` e `Permissions-Policy`.
- Em 2026-05-31, `apps/cotacao` e `apps/miauw-agent` tiveram dependencias de producao atualizadas para resolver vulnerabilidades moderadas de `qs`, `ws`, `engine.io`, `socket.io-adapter` e a cadeia ociosa `googleapis`. A Cotacao mantem integracao Google Sheets por `fetch` direto, sem pacote `googleapis` instalado.
- Em 2026-05-31, `/miauby/` entrou como rota canonica controlada do Miauby e redireciona para `/miauw/`, preservando HTTPS no publico, enquanto o motor oficial do chat interno ainda e PHP; `/miauby/agent/` e `/miauby/whatsapp/` sao apenas aliases dos servicos Node ja protegidos. O app sombra `wimifarma-miauby-app` permanece sem proxy publico; suas rotas de status/paridade/readiness continuam internas e tokenizadas.
- HSTS e aplicado somente quando a requisicao e HTTPS.
- `Permissions-Policy` bloqueia camera e geolocalizacao; microfone fica liberado apenas para a propria origem (`microphone=(self)`) para permitir o botao de audio do Miauby, que ainda exige clique explicito do usuario.
- O login Node do Cashback usa somente `core_users` e `core_login_rate_limits` no Postgres, alem do bloqueio por sessao; nao ha fallback MySQL no app desde 2026-05-30. O login PHP do Miauby tambem usa core por padrao, mantendo `wf_users`/`wf_login_rate_limits` apenas como rollback opt-in onde ainda existir.
- A Cotacao V2 tambem limita tentativas de login por sessao e por chave em memoria `IP + usuario`, regenera a sessao apos login valido e envia headers de seguranca equivalentes aos modulos Node administrativos.
- `xmlrpc.php` do WordPress fica bloqueado por `.htaccess` enquanto nao houver uso operacional confirmado de XML-RPC.
- `site/wp-content/uploads/.htaccess` e `site/xp/uploads/.htaccess` bloqueiam listagem e execucao de scripts em pastas de upload versionadas.
- `scripts/check-secrets.ps1` faz uma varredura local dos arquivos versionados antes de push para detectar chaves, tokens, blocos de chave privada e atribuicoes obvias de segredo.
- Miauby possui rotinas de redacao/evita expor alguns dados sensiveis em diagnosticos.
- `/miauw/diagnostico.php` e restrito a `admin`, `gerente` ou `adm`, usa CSRF nas acoes e sanitiza textos de memorias, padroes e diagnosticos antes de exibir.
- A Fase 5 do Miauby exige confirmacao humana para acoes fortes antes de gravar dados e registra traces sanitizados em `miauw_tool_traces`.
- A Fase 6 do Miauby adiciona evals para manter dados incompletos fora de escrita, exigir confirmacao para escrita forte por risco e preservar a regra de nao inventar dados.
- A Fase 7 do Miauby expoe apenas health publico minimo em `/miauw/agent/health`; `status`, `run` e `stream` do servico sombra exigem `X-Miauw-Agent-Token` ou `X-Miauw-Internal-Token` com `MIAUW_AGENT_INTERNAL_TOKEN`/`MIAUW_GUARDIAN_TOKEN`.
- A Fase 8 chama o servico sombra somente pelo PHP/adaptador com token interno. A comparacao automatica fica desligada por padrao (`MIAUW_AGENT_SHADOW_ON_SEND=false`) e os traces gravam apenas dados sanitizados de comparacao.
- A Fase 9 permite usar o Node como motor oficial apenas por `MIAUW_ENGINE=node` e somente para usuarios em `MIAUW_AGENT_ENGINE_ALLOWED_USERS`; `MIAUW_MAINTENANCE_MODE=true` bloqueia envio de usuarios comuns durante o corte acelerado.

- A Fase 10 preserva a personalidade do Miauby no Node sem relaxar guardrails: humor e bordoes nao autorizam inventar dado, expor bastidor ou executar acao forte sem confirmacao.
- A Fase 11 envia contratos de tools do PHP para o Node como contexto seguro. Esses contratos nao carregam segredos, nao liberam escrita direta no Node e mantem `execution_owner`/`confirmation_owner` no PHP.
- A Fase 12 permite ao Node executar somente `consultar_contrato_tool_miauby`, uma tool de leitura segura sobre contratos ja sanitizados. Ela nao consulta banco, nao grava dados e nao muda `writes_enabled=false`.
- A Fase 13 adiciona `/miauw/agent-tools.php` como ponte interna protegida por `X-Miauw-Agent-Token`/`MIAUW_AGENT_INTERNAL_TOKEN`. Ela aceita somente tools de leitura baixa explicitamente listadas, registra trace sanitizado e mantem `writes_enabled=false`; o Node segue sem acesso direto a banco ou segredos de modulo.
- A Fase 19 usa audio por gravacao temporaria/transcricao confirmada pelo servidor PHP, sem enviar chave ao navegador. Microfone so liga por clique, o arquivo nao e armazenado, o player do rascunho fica local no navegador, a transcricao vira rascunho revisavel e voz nao pode executar escrita operacional direta; acoes fortes continuam exigindo confirmacao no fluxo auditado.
- A Fase 20 mostra audio enviado como player local e gera resposta falada temporaria no PHP sem gravar arquivo no banco/disco. A transcricao continua como texto interno para contexto e auditoria, audio curto demais e bloqueado para reduzir chute, e falha de TTS cai para texto normal sem liberar escrita por voz.
- A Fase 21 permite `blob:`/`data:` apenas em `media-src` para os players temporarios do chat/widget, mantendo scripts, frames e origens externas bloqueados. O seletor de voz no diagnostico salva somente um ID de voz permitido em `miauw_configuracoes`, nunca chave, sample de audio ou arquivo de voz.
- O bridge WhatsApp do Miauby (`apps/miauw-whatsapp`) nasce desligado no repositorio, exige token de webhook quando ligado, usa allowlist de remetentes, bloqueia grupos por padrao, limita respostas por mensagem, aplica rate limit por remetente e global, respeita intervalo minimo entre envios, pausa em erro temporario do transporte e guarda no Postgres apenas hash/mascara e identificadores cifrados para resposta/allowlist, sem payload bruto da Evolution. A comparacao de remetente considera equivalencias com/sem DDI `55` e com/sem nono digito brasileiro. Permissoes de cards por contato ficam vinculadas ao hash do telefone autorizado.
- Numeros locais na allowlist podem usar `MIAUW_WHATSAPP_DEFAULT_DDD`, mas qualquer comparacao por sufixo deve exigir no minimo 8 digitos. Nunca aceitar tokens curtos como DDD isolado, final de telefone de 2 a 4 digitos ou partes geradas por espaco como liberacao valida.
- O audio do bridge WhatsApp fica desligado por padrao. Quando ligado, audio recebido passa por allowlist antes de qualquer download, tem tamanho limitado por `MIAUW_WHATSAPP_AUDIO_MAX_BYTES`, e os bytes ficam somente em memoria para transcricao Gemini. O banco pode guardar transcricao e metadados sanitizados da midia, nunca audio bruto, URL temporaria, token ou payload completo do transporte. Desde 2026-06-03, transcricao que pareca glossario/seed inventado ou grande demais para a duracao e bloqueada antes do roteador, sem consultar modulo nem executar comando. Resposta em audio usa TTS configuravel e deve cair para texto se falhar, sem repetir envio em loop.
- Antes de acionar o core/tools pelo WhatsApp, o bridge deve conferir se o card detectado na mensagem ou na tool retornada esta liberado para o telefone. Se nao estiver, responder bloqueado e orientar ajuste no painel, sem chamar execucao interna.
- O modo hibrido do WhatsApp pode usar Gemini para conversa simples, mas comandos internos continuam roteados para o core Miauby com permissao/guardrail. Em ambiente revisado, `MIAUW_WHATSAPP_ALLOW_COMMANDS_WITHOUT_PREFIX=true` permite comandos operacionais claros sem a palavra `miauby`, desde que o remetente esteja em allowlist, o card esteja liberado e a acao vire pendencia/confirmacao. Chaves Gemini devem ficar apenas no `.env`, e o contexto enviado ao Gemini deve ser sanitizado, sem telefone completo, token, payload bruto, dados financeiros/clientes ou credenciais.
- `site/miauw/agent-context.php` e endpoint interno tokenizado para compartilhar com o WhatsApp o mesmo treino aprovado, perfil de voz e contratos de tools do Miauby interno. Ele aceita apenas POST com `X-Miauw-Agent-Token`/`X-Miauw-Internal-Token`, nao executa escrita e nao deve ser chamado sem token.
- `site/miauw/agent-actions.php` e endpoint interno tokenizado para preparar e executar acoes confirmadas vindas do WhatsApp. A execucao depende de `MIAUW_WHATSAPP_CONFIRMED_ACTIONS_ENABLED=true`, allowlist de tools, allowlist de remetentes no bridge e pendencia vigente em `miauw_whatsapp_confirmations`; texto solto `sim/nao` sem pendencia nao executa nada.
- O painel do bridge WhatsApp pode exigir login por `MIAUW_WHATSAPP_DASHBOARD_USER` e `MIAUW_WHATSAPP_DASHBOARD_PASSWORD`; a sessao usa cookie `HttpOnly`, `SameSite=Lax`, assinatura HMAC e TTL configuravel, enquanto `/miauw/whatsapp/health` permanece publico e sem segredo para monitoramento. A edicao de allowlist, nome/numero e cards liberados no painel exige a sessao do painel e token CSRF derivado da sessao.
- Marcar erro como resolvido pelo painel apenas atualiza `resolved_at`; nao apaga historico, payload sanitizado nem evidencia de falha.

## Arquivos envolvidos

- `.gitignore`
- `.dockerignore`
- `.env.example`
- `apps/cashback/src/server.ts`
- `apps/cotacao/src/server.js`
- `apps/codigos/src/server.ts`
- `apps/miauw-agent/src/server.ts`
- `apps/miauw-whatsapp/src/server.ts`
- `site/miauw/agent-tools.php`
- `site/miauw/agent-actions.php`
- `site/cashback/config.php`
- `site/cashback/functions.php`
- `apps/xp/src/server.ts`
- `site/xp/uploads/.htaccess`
- `site/wp-content/uploads/.htaccess`
- `site/wp-content/plugins/.htaccess`
- `site/wp-content/plugins/backuply/.htaccess`
- `apps/gestao/src/server.ts`
- `apps/cotacao/src/server.js`
- `site/_legacy-disabled/.htaccess`
- `site/_legacy-disabled/2026-05-29/` (quarentena de legado PHP sem acesso web)
- `site/wp-config.php`
- `site/miauw/miauw-funcoes.php`
- `site/miauw/config.local.example.php`
- `scripts/check-secrets.ps1`
- `cotacao-data/`

## Regras que precisam ser preservadas

- Nunca versionar segredos.
- Nunca publicar MySQL.
- Validar e escapar entrada/saida.
- Usar prepared statements.
- Proteger jobs por token quando forem chamados externamente.
- Revisar permissao antes de expor qualquer endpoint novo.
- Uploads de fotos do XP devem continuar restritos a imagens reais JPG/PNG/WEBP, sem aceitar nome original como destino e sem permitir execucao/listagem na pasta publica.
- Dados da Gestao sao administrativos e financeiros; nao expor contas, categorias livres, itens, pagamentos, saldos ou observacoes em endpoints publicos, logs detalhados ou contexto generativo sem filtro/confirmacao futura. `wimifarma-gestao-db` nao deve ser publicado fora da rede Docker.
- Diagnosticos internos do Miauby nao devem exibir stack trace, payload bruto, caminho completo, chave, token, CPF, telefone ou email no painel operacional.
- Traces do Miauby nao devem persistir segredo, chave, token, senha, payload bruto externo, SQL cru ou stack trace completo.
- Acoes fortes por Miauby devem permanecer pendentes ate confirmacao explicita do operador; cancelar deve limpar a acao pendente sem executar escrita.
- Toda nova tool de escrita forte deve entrar no registry com risco correto e ganhar eval antes de ser liberada para uso generativo.
- Nao versionar `COTACAO_POSTGRES_PASSWORD`, `COTACAO_SESSION_SECRET` nem volumes de `cotacao-data/`.
- Nao versionar `CASHBACK_POSTGRES_PASSWORD`, `CASHBACK_SESSION_SECRET`, `CASHBACK_INTERNAL_TOKEN` nem volumes de `cashback-data/`.
- Nao versionar `CODIGOS_POSTGRES_PASSWORD`, `CODIGOS_SESSION_SECRET` nem volumes de `codigos-data/`.
- Nao versionar `CODIGOS_INTERNAL_TOKEN`; se vazar, trocar junto do token interno usado pelo Miauby e reiniciar web/Codigos.
- Nao versionar `LOGIN_SENHA_POSTGRES_PASSWORD`, `LOGIN_SENHA_SESSION_SECRET`, `LOGIN_SENHA_VAULT_KEY` nem volumes de `login-senha-data/`. Se a chave do cofre vazar, trocar em janela controlada e planejar recriptografia; se for perdida, senhas antigas cifradas nao podem ser recuperadas pela aplicacao.
- Nao versionar `COTACAO_INTERNAL_TOKEN` nem `MIAUW_GUARDIAN_TOKEN`; se um deles vazar, trocar no `.env` do VPS e reiniciar web/Cotacao.
- Nao versionar `MIAUW_AGENT_INTERNAL_TOKEN`; se vazar, trocar no `.env` do VPS e reiniciar web/Miauby agente.
- Nao versionar `MIAUW_OPENAI_API_KEY`, `MIAUW_WHATSAPP_OPENAI_API_KEY` nem modelos/base URLs privados; as rotas de audio e o fallback de OCR Pix usam a chave somente no backend/worker, sem expor segredo ao navegador.
- Nao clonar ou tentar reproduzir voz de pessoa/personagem/video sem consentimento; referencias externas podem orientar apenas ritmo, energia, velocidade e tom geral do perfil do Miauby.
- O servico Miauby agente nao deve executar escrita real nem expor payload bruto. Mesmo com `MIAUW_ENGINE=node`, confirmacoes, sessoes e escritas fortes continuam controladas pelo PHP ate cada tool ser migrada e auditada separadamente. Quando o Node identifica uma tool forte, ele deve retornar evento de confirmacao para o PHP criar o card na sessao do operador; texto solto de confirmacao sem sessao nao deve ser tratado como execucao.
- A ponte `/miauw/agent-tools.php` nao substitui sessao/CSRF dos modulos para uso publico; ela e exclusivamente interna, tokenizada, limitada a leitura baixa e deve continuar inacessivel sem token.
- Contratos de tools enviados ao Node devem permanecer sanitizados: sem token, chave, SQL bruto, payload externo ou stack trace; schemas podem descrever parametros operacionais, mas nao segredo de ambiente.
- Rollback de seguranca do Miauby: voltar `MIAUW_ENGINE=php`, desligar `MIAUW_MAINTENANCE_MODE` se a equipe ja puder usar e reiniciar `wimifarma-com-web`.
- Manter palavras de categoria da Cotacao como dados comuns; regras visuais precisam ser explicitas e nao podem virar permissao/gatilho escondido.
- Qualquer webhook externo para Miauby no WhatsApp deve validar token proprio ou assinatura oficial, instancia/telefone, evento e remetente antes de chamar o agente; a primeira versao deve usar allowlist de numeros e ignorar grupos/clientes desconhecidos.
- O webhook `/miauw/whatsapp/webhook` deve continuar protegido por `MIAUW_WHATSAPP_WEBHOOK_TOKEN` ou, no modo Meta, por `META_WHATSAPP_WEBHOOK_VERIFY_TOKEN` e preferencialmente `META_WHATSAPP_APP_SECRET` com `X-Hub-Signature-256`; se o canal estiver ligado sem token/cifragem, deve recusar processamento.
- Numeros publicos de atendimento, como o WhatsApp do Cashback, nao devem acionar o Miauby interno sem prefixo/allowlist. O canal WhatsApp nao pode expor dados de cliente, financeiro, cotacao ou gestao para remetente nao autenticado. Remetente fora da allowlist pode receber apenas aviso padrao de canal interno, sem Gemini, core ou tool.
- Automacoes n8n do WhatsApp, como chegada de pedidos e fechamento de caixa, devem chamar apenas endpoints internos tokenizados do Miauby. O n8n nao deve acessar banco de negocio nem escolher telefone manualmente; o bridge calcula destinatarios pelos cards liberados (`Pedidos`, `Financeiro`) e ignora LIDs protegidos. No lembrete de encomenda da Cotacao, qualquer `recipients`/`phones` recebido por payload tambem precisa bater com contato `allowed` e card `Cotacao`, servindo apenas como filtro seguro.
- O Miauby WhatsApp deve bloquear no bridge dado sensivel antes de chamar Gemini/core. Escrita forte sem `miauby` so pode ir ao core quando `MIAUW_WHATSAPP_ALLOW_COMMANDS_WITHOUT_PREFIX=true` em ambiente com allowlist/cards revisados; mesmo assim vira tool auditada/`confirmation_required`, sem gravacao direta pelo WhatsApp e sem aceitar `confirmar` por mensagem solta.
- Audio transcrito segue exatamente os mesmos guardrails de texto: conversa simples fica no Gemini, comando operacional detectado pode acionar core/tools conforme permissao, e escrita forte exige pendencia/confirmacao. Nao aceitar audio como atalho para burlar allowlist, card liberado ou confirmacao.
- Confirmacoes por WhatsApp so podem executar acoes depois de pendencia criada pelo bridge, expirada automaticamente, vinculada ao hash do remetente e a uma tool liberada. O botao interativo e uma conveniencia de UI; a garantia real e a pendencia no banco + token interno + allowlist. Respostas `SIM`/`NAO` ou cliques em botao podem passar sem prefixo `miauby` apenas para resolver pendencia ativa, nunca para criar escrita nova.
- Leitura de comprovante Pix por midia deve conferir allowlist e card `Financeiro` antes de baixar/OCR via Gemini, respeitar limite diario e pausar Gemini quando detectar spending cap, cota, billing ou 429. Nesses casos deve orientar o lancamento manual, sem fallback automatico para outro provedor pago. O fallback OpenAI fica restrito a erro transitorio de OCR, como timeout, 5xx ou resposta vazia, quando chave OpenAI existir. A midia deve ficar somente em memoria, ter tamanho limitado e ser descartada apos extracao. O backend pode usar legenda/nome do arquivo e fallback sobre OCR sanitizado, mas nao deve persistir `raw_text` completo, URL temporaria ou payload bruto. Quando a imagem nao parecer comprovante Pix, deve responder `Isso ai é um comprovante pix?` sem tentar lancamento.
- Payloads brutos da Evolution API ou WhatsApp nao devem ser persistidos em traces/logs; registrar apenas metadados sanitizados, telefone mascarado, trechos curtos de mensagem/resposta quando necessarios para sincronia operacional, status, latencia e erro resumido.
- O painel `/miauw/whatsapp/` deve continuar limitado a status, contadores, motivos de ignorado, latencia e telefones mascarados fora da allowlist. A unica excecao permitida e o telefone completo decifrado dentro da edicao da allowlist autenticada e protegida por CSRF, para permitir correcao operacional de numeros. Nunca adicionar token ou payload bruto ao HTML. Em producao, manter `MIAUW_WHATSAPP_DASHBOARD_USER` e `MIAUW_WHATSAPP_DASHBOARD_PASSWORD` preenchidos no `.env`.
- O Apache do container web usa formato de access log sem query string (`%m %U %H`) para evitar gravar tokens de webhook passados por URL. Nao trocar de volta para `%r`/query completa sem sanitizacao.
- `wp-config.php`, metadados de plugins, dumps, logs, backups e chaves devem responder 403 quando chamados por HTTP. `wp-content/plugins/backuply/*.php` tambem deve responder 403 por acesso direto; o plugin, quando usado, deve rodar somente carregado pelo WordPress.
- `/miauw/agent/status` e endpoint interno detalhado: manter token obrigatorio. Para monitoramento publico usar `/miauw/agent/health`, que deve continuar enxuto e sem lista de tools, modelos, flags ou segredos.
- A Evolution API deve ficar fechada em `127.0.0.1:8080` e na rede Docker interna. Nao publicar `wimifarma-evolution-api` no Nginx Proxy Manager sem autenticar e revisar superficie de ataque.
- Segredos de Evolution API, Meta Cloud API, tokens de webhook e chaves de provedores alternativos como Gemini devem ficar apenas em `.env`/config local e entrar na varredura de segredos antes do push.
- `MIAUW_WHATSAPP_ENCRYPTION_KEY`, `MIAUW_WHATSAPP_WEBHOOK_TOKEN`, `MIAUW_WHATSAPP_DASHBOARD_PASSWORD`, `EVOLUTION_API_KEY`, `META_WHATSAPP_ACCESS_TOKEN`, `META_WHATSAPP_APP_SECRET`, `GEMINI_API_KEY` e `MIAUW_WHATSAPP_POSTGRES_PASSWORD` nunca devem ser versionados. Se vazarem, trocar no `.env` do VPS e reiniciar `wimifarma-miauw-whatsapp`.
- `MIAUW_WHATSAPP_CONTEXT_URL` deve apontar apenas para endpoint interno confiavel; o token usado para buscar contexto e o mesmo segredo interno do agent e nunca deve aparecer em logs, HTML ou commit.

## Decisoes tecnicas ja tomadas

- Segredos por ambiente/config local.
- Repositorio tratado como publico.
- SSL via Nginx Proxy Manager, nao diretamente no Apache do container.
- `WP_CACHE` e cache publico ficam desligados por padrao durante migracao para evitar HTML antigo, mixed content e comportamento inesperado.
- A Cotacao V2 autentica somente contra `core_users` no Postgres do core, sem fallback MySQL, mas guarda a sessao no Redis do modulo e os dados da planilha no Postgres isolado.
- A Cotacao V2 rejeita API sem sessao e sem CSRF; Socket.IO tambem exige sessao autenticada.

## Riscos ao alterar

- Plugins WordPress herdados podem conter configuracoes antigas.
- Fallbacks legados de autenticacao precisam ser endurecidos.
- Arquivos de upload/cache podem executar codigo se configurados incorretamente.
- Jobs cron sem token forte podem ser abusados.
- A senha temporaria `adm`/`adm` da home protege apenas a tela de cards e nao deve ser tratada como controle forte; mover para senha de ambiente ou integrar ao core quando a politica final de acesso da home for definida.
- Como os logins visuais dos modulos agora voltam para `/`, a producao precisa manter `WIMIFARMA_HOME_SSO_SECRET` ou `WP_AUTH_KEY` forte; sem SSO valido, o login da home nao consegue criar sessoes nos modulos.
- Logs podem conter dados internos.
- O painel de diagnostico reduz dados sensiveis, mas ainda e uma tela sensivel e deve permanecer restrito.
- Um `COTACAO_SESSION_SECRET` fraco permite falsificacao de sessao; usar valor longo e exclusivo por ambiente.
- Expor Postgres ou Redis publicamente permitiria leitura/alteracao de dados internos; eles devem ficar apenas na rede Docker.
- Se algum aplicativo externo depender de XML-RPC do WordPress, o bloqueio atual em `site/.htaccess` precisara ser reavaliado com allowlist ou autenticacao especifica.

## Pendencias

- Revisar usuarios e senhas internas.
- Remover credenciais/fallbacks legados.
- Criar politica de backup criptografado.
- Revisar permissao de arquivos no VPS.
- Avaliar se o bloqueio de `xmlrpc.php` pode continuar permanente.
- Rodar `powershell -ExecutionPolicy Bypass -File scripts/check-secrets.ps1` antes de pushes com alteracao sensivel.
- Criar testes de permissao especificos da Cotacao V2 para API HTTP e Socket.IO.

## Como conferir o hardening web

```powershell
curl.exe -L --max-time 30 -o NUL -w "wp_config=%{http_code}`n" http://127.0.0.1:3002/wp-config.php
curl.exe -L --max-time 30 -o NUL -w "plugin_readme=%{http_code}`n" http://127.0.0.1:3002/wp-content/plugins/loginizer/readme.txt
curl.exe -L --max-time 30 -o NUL -w "backuply_php=%{http_code}`n" http://127.0.0.1:3002/wp-content/plugins/backuply/backuply.php
curl.exe -L --max-time 30 -o NUL -w "miauw_relatorios=%{http_code}`n" http://127.0.0.1:3002/miauw/relatorios/
curl.exe -L --max-time 30 -o NUL -w "agent_status_sem_token=%{http_code}`n" http://127.0.0.1:3002/miauw/agent/status
curl.exe -sS http://127.0.0.1:3002/miauw/agent/health
```

Os quatro primeiros devem responder 403. O status detalhado sem token deve responder 401, e o health publico deve responder 200 com resumo minimo.

## Evolucao futura

- Criar checklist de hardening pos-migracao.
- Criar testes de permissao por rota.
- Adicionar monitoramento de tentativas de login.
- Integrar alertas do Miauby com eventos de seguranca.

## Entrega - 2026-08-10

- POSTs exigem sessao ativa e CSRF; criacao exige UUID idempotente ligado a sessao.
- Consultas e mutacoes aplicam ownership no servidor.
- A criacao revalida no core o responsavel escolhido e aceita somente conta humana ativa. A impressao imediata usa um unico ID autorizado na sessao e o consome ao abrir o comprovante, permitindo que o registrador imprima sem ampliar acesso ao historico do responsavel.
- O XP usa somente o vinculo servidor-side `core_user_xp_links`, SQL parametrizado e chave idempotente `delivery_creation + delivery_id`; o navegador nao envia pontos, funcionario XP, origem nem identidade do lancamento.
- Cancelamento e exclusivo de `adm`, `admin` e `gerente` e muda entrega/comissao na mesma transacao.
- Pagamento e exclusivo de gestor, usa CSRF, UUID ligado a sessao, lock transacional por usuario e item unico por comissao.
- Uma entrega ja paga nao pode ser cancelada pela aplicacao nem ter sua comissao cancelada diretamente no banco; isso evita saldo contabil quitado sem estorno correspondente.
- SQL usa parametros, HTML e escapado e entradas recebem limites de tamanho.
- Banco impede DELETE, duplicacao de comissao, pagamento repetido, mudanca de identidade, edicao de lote pago e reativacao.

## Comissao - 2026-08-11

- Toda mutacao usa CSRF, limite de formulario, SQL parametrizado e UUID idempotente ligado a sessao.
- O servidor revalida cupom, status e datas dentro de transacao e usa `FOR UPDATE` antes de confirmar uso ou pagamento.
- Consulta nao grava comissao/XP; somente confirmacao explicita cria efeito financeiro.
- Codigo usa chave normalizada unica; HTML externo e escapado e a previa JS escreve com `textContent`.
- Usuario comum tem ownership por `confirmed_by_user_id`; rotas administrativas revalidam role no servidor.
- Triggers bloqueiam DELETE e alteracoes no ledger/pagamentos; cancelamento e estorno logico preservam auditoria.

## Hardening aplicado no codigo - 2026-09-01

- Removidas credenciais fixas `adm`/`adm` da Home e dos oito fluxos ativos que ainda mantinham o bypass historico; a fonte de identidade permanece `core_users`.
- Adicionado rate limiting persistente e em sessao para login/troca da Home, com limites separados por IP/usuario, usuario e IP e bloqueio temporario de 10 minutos.
- O segredo SSO exige 32 caracteres e nao reutiliza senha de login.
- Cookies de sessao Node passam a marcar `Secure` automaticamente em HTTPS atras do proxy confiavel.
- O upload de fotos do XP autentica e autoriza o gestor antes de processar multipart, aceita um unico JPG/PNG/WEBP de ate 3 MB, limita cada lado a 8192 px e o total a 40 megapixels, e le dimensoes por parser limitado. `image-size` foi removido e `multer` foi fixado em `2.2.0`.
- O backup completo valida formato e checksum antes de tornar uma execucao visivel; opcionalmente envia copia imutavel para destino externo.
- Continuam externos ao codigo: DDoS/WAF na borda, fechamento das portas de gerenciamento do VPS, alertas centralizados, teste de restauracao e MFA administrativo com recuperacao. Aplicar somente com acesso operacional e plano de rollback.
