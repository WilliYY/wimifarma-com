# 16 - Testes

## Regressões do Miauby

- Execute `npm run check` e `npm test` em `apps/miauw-agent` e `apps/miauw-whatsapp`. O primeiro inclui o contrato de personalidade. Para repetir apenas os 406 casos de interpretação, use `npm run simulate --prefix apps/miauw-agent` na raiz. São 20 combinações de canal e valor com 20 frases cada, além de seis consultas de Cotação.
- Verifique isolamento da memória, recusa de comandos, áudio incompleto, estados e inconsistências do Pix e consulta com card negado, empate e falha de API. Use dados sintéticos e mantenha o Financeiro simulado.
- As regressões do painel exercitam a rota de conferência com CSRF, SSO ausente, colaborador, perfil genérico e mestre. Cobrem também entradas repetidas, divergentes, inválidas e sem correspondência, ausência de dados brutos na resposta, contagem de tokens e separação temporal de alertas. No VPS, verifique a leitura agregada dos sete dias e a integração interna autenticada.
- Execute `php /var/www/html/miauw/miauw-evals.php` com as dependências PHP, banco e arquivos públicos disponíveis. Um contêiner sem acesso às dependências não executa toda a suíte.

## Home, XP e Cotação

Para a [trilha de XP](42-xp.md), execute `node --test scripts/test-xp-progress.cjs`, `npm --prefix apps/xp test`, `npm --prefix apps/usuarios run build` e `node --check site/xp/app.js`. Confirme em uma base isolada as metas exatas, a troca de mês em São Paulo, os empates e o cancelamento de lançamentos. Em navegador, valide cartão, foto vertical, iniciais em caso de erro, ampliação, bloqueio anônimo, rolagem contínua de 1 a 100, 20 marcos, atalhos para as cinco regiões, coroa no 100, acesso ao 101, retorno ao próprio nível, troca de jogador, tela cheia, atualização sem dados novos e passagem de nível. Inclua larguras de 320, 390, 1.024, 1.366 e 1.920 px. Use `node scripts/test-xp-progress.cjs --html` para renderizar a página com usuários fictícios e recursos de `site/xp/`. A opção aceita um nível inicial, por exemplo `--html 101`.

Na trilha, confira os cinco viajantes, a flutuação da arte com rótulos imóveis e o detalhe de um nível comum e de um marco. Pause, recarregue e retome. Simule movimento reduzido, troque de região e confira os controles após atualização dos dados. Em 320 e 390 px, confira o atalho do Miauby junto à Home, a abertura e o fechamento do chat e o toque no nível 12.

- Execute `php scripts/test-home-tasks.php` com `PONTO_TEST_DSN`, `PONTO_TEST_USER` e `PONTO_TEST_PASSWORD` de um PostgreSQL descartável. A suíte usa duas conexões de teste e tabelas temporárias. Rode também `node --check site/assets/home-tasks.js` e `node --test scripts/test-xp-writes.cjs`. Confira a [validação no navegador](41-tarefas-home.md#validação) com contas fictícias.

- Em uma cópia isolada, rode `php -S 127.0.0.1:18712 -t site` e `php scripts/test-home-idle.php`. O teste envia oito formulários expirados e verifica 303, aviso único e F5. Para a sessão de dez horas, use `WF_TEST_HOME_ISOLATED=1` no cliente CLI, a mesma pasta temporária do servidor e um core de teste com a conta fictícia ativa `idle_test`. Configure um segredo SSO descartável no servidor. Nunca use sessões ou dados de produção nesse teste.
- Rode `node --test scripts/test-cotacao-session-socket.cjs scripts/test-cotacao-tab-session.cjs` para validar erro transitório do SSO, recusa real de sessão, cache e reconexão sem reenvio de edições.

- Na Cotação, valide as cinco linhas iniciais, reabertura com listas antigas, filtros, tamanho da fonte, seleção após pesquisa e recuperação de falha no histórico. No PostgreSQL descartável, restaure uma cópia e confira os IDs e vínculos com os comandos e os lembretes resolvidos. Repita uma confirmação de urgente e cotação rápida e confira a quantidade de linhas e eventos.
- Na planilha descartável, cole 412 produtos em uma grade de 20 linhas, confira o último produto após recarregar e teste o excesso com filtro. Simule uma inclusão concorrente e uma confirmação incompleta. Os testes de linhas estão em `public/paste-rows.test.js` e `src/row-writes.test.js` da Cotação.
- Rode `scripts/test-ponto.php` com PostgreSQL descartável conforme [Ponto](40-ponto.md). Valide o atalho do dia, intervalo, virada da semana e observações.
- Rode `node --test scripts/test-xp-writes.cjs scripts/test-cotacao-session-socket.cjs scripts/test-cotacao-tab-session.cjs` na raiz e os testes de autenticação dos módulos. Em `apps/xp`, rode `npm run check` e a suíte de metadados das imagens.
- Em `apps/cotacao`, execute `npm run test:runtime`, `npm run test:frontend`, `npm run test:falteiro`, `npm run test:encomendas`, `npm run check` e `npm run typecheck`. Confira rollback de alterações de colunas, estilos e regras, divisão de lotes e captura dos rascunhos na troca de operador.

## Verificações no GitHub Actions

O workflow `.github/workflows/verify.yml` instala dependências pelo lockfile e roda os checks, builds e testes existentes dos 17 módulos em Node 22. A Cotação inclui as suítes de frontend, runtime, Falteiro e Encomendas. Um job separado valida autenticação, retirada do Calendário e o backup com bancos simulados. Avisos de dependências de produção elevados ou críticos falham no job do módulo.

O workflow roda para pull requests e pushes em `main`, com acesso somente de leitura ao repositório. A execução no GitHub e os checks exigidos pela proteção da branch são configurações independentes.

## Preservacao da Cotacao - 2026-11-17

- `npm run test:frontend --prefix apps/cotacao` inclui `public/editing-safety.test.js`: editor preservado em redraw, ACK de cor durante autosave, rascunho/retry/beforeunload, snapshot tardio, evento antigo por celula e lotes maiores/incompletos. `npm run test:runtime --prefix apps/cotacao` inclui `src/persistence-regression.test.js`: snapshot/delta coerentes, locks de eventos, limite de lote, confirmacao de unchanged/noop, rollback e falha auxiliar de lembrete.
- Rodar tambem check, typecheck, build:ts, test:falteiro, test:encomendas, regressoes de autenticacao e checks de segredos. Regressoes com mocks nao substituem PostgreSQL real: em banco isolado, confirmar bloqueio de uma segunda alocacao de evento ate COMMIT, snapshot durante escrita concorrente e rollback de valor/evento.
- No navegador isolado com dados ficticios, reproduzir digitacao durante insercao de linha remota, limpeza de PRODUTO com cor e resposta atrasada, falha/retry e eventos fora de ordem; validar texto, foco, cursor e estado de salvamento. Nunca executar esses cenarios na planilha oficial em uso.
- Validacao de 2026-11-17: instalacao limpa, check, typecheck e build:ts passaram; 40 testes frontend, 26 runtime, 44 Falteiro e 7 Encomendas passaram, alem do extrator. Sete cenarios no Chromium isolado passaram, incluindo duas abas, resposta fora de ordem, rascunho de linha removida e descarte apos resposta perdida. PostgreSQL 17 isolado confirmou espera do lock ate COMMIT, snapshot durante escrita concorrente e rollback conjunto de valor/evento.
- O preflight dos outros 16 apps executou instalacao limpa, check/build e suites disponiveis, alem das regressoes centrais de autenticacao e verificacao de segredos. A Cotacao nao apresentou vulnerabilidades no npm audit. O audit do Miauw agente encontrou duas moderadas preexistentes nas dependencias transitivas `hono` e `@hono/node-server`; nao houve atualizacao dessas dependencias nesta tarefa, que fica limitada a Cotacao.

## Pix natural, prefixo opcional e OpenAI - 2026-11-06

- Rodar `npm run check --prefix apps/miauw-agent`, `npm test --prefix apps/miauw-agent`, `npm run check --prefix apps/miauw-whatsapp` e `npm test --prefix apps/miauw-whatsapp`. As suites incluem build TypeScript e contrato de persona do agente.
- Pix deve separar destino e pagador, preservar sinal negativo e recusar ambiguidades; testar horarios `14:30`/`14h30`, CPF/CNPJ/telefone/data, saldo/tarifa com preposicoes, valor explicito antes/depois e valores conflitantes. Testar tanto mensagem canonica quanto parser direto, incluindo fallback quando o interpretador esta indisponivel.
- `apps/miauw-whatsapp/src/pix-text-auto-flow.test.ts` cobre texto, áudio, responsável Wimifarma, veto semântico, permissões e repetição do mesmo evento com Financeiro simulado. Preserve os testes separados de foto/PDF e sangria. Não reenvie mensagens de clientes para testar.
- Os testes OpenAI usam HTTP simulado para Responses, refusals/incomplete, JSON Schema, imagem/PDF, retry no mesmo provider, guard Gemini, multipart `languages[]=pt` sem prompt e preservacao do modo legado. Prefixo opcional nao libera `ambiguous`/`blocked` nem elimina os controles de contato/cards/confirmacao.
- Teste simulado nao valida chave, saldo, acesso ao modelo nem suporte real de OGG. O corte depende da nova chave exclusiva da Personal e de smoke com texto/recibo/audio sinteticos; nunca usar comprovante de cliente ou criar lancamento financeiro/mensagem WhatsApp para validar. No VPS, conferir Home/health, conta desativada, caixa restrito e TTS desligado.

## Destinatario exclusivo do caixa - 2026-11-05

- Para o Ponto, execute `npm test --prefix apps/miauw-whatsapp` e confira em PostgreSQL isolado o corte de ativação, a seleção de conta e contato, entradas e saídas reais, exclusão de inclusões manuais e retiradas, reserva concorrente por batida, espera entre tentativas e retorno incerto. Use um provedor simulado. Em produção, confira o vínculo, a inscrição e o estado do canal sem bater ponto nem disparar testes.
- `npm test --prefix apps/miauw-whatsapp` inclui a politica de destinatarios de caixa: entre varios contatos Financeiro, somente o usuario core configurado e elegivel. Configuracao ausente/invalida, conta inativa e contato inelegivel precisam resultar em lista vazia.
- Conferir que envio real, os dois dry-runs e as listas do painel/catalogo compartilham a selecao, enquanto OCR Pix, Pedidos e Tarefas mantem suas listas anteriores.
- Depois do deploy, executar o endpoint de fechamento com `dry_run=true` e confirmar um unico destinatario correspondente ao contato escolhido, sem mensagem de teste ou escrita financeira. Validar tambem a configuracao efetiva no processo e a Home/health.

## Migracao Gemini - 2026-11-03

- `npm test --prefix apps/miauw-whatsapp` inclui `gemini-generation-config.test.ts`: payload atual do 3.5 Flash Lite, limite de tokens de conversa/transcricao e compatibilidade dos parametros legados quando um modelo 2.5 e configurado explicitamente.
- Para validar a migracao real, usar somente frase e audio sinteticos: testar `generateContent` de texto e transcricao com a chave existente, sem dados de clientes, sem TTS e sem enviar mensagens WhatsApp. Confirmar HTTP 200, fim normal e conteudo esperado; consulta ao catalogo de modelos sozinha nao basta.
- Depois do deploy, confirmar `MIAUW_WHATSAPP_GEMINI_MODEL` e `MIAUW_WHATSAPP_AUDIO_TRANSCRIBE_MODEL` no modelo novo, `AUDIO_REPLY_ENABLED=false` e `AUDIO_REPLY_MODE=never` no ambiente efetivo e status do processo. Entrada de audio permanece habilitada; respostas devem ser texto. TTS antigo nao deve ser reativado sem migracao propria.

Desde 2026-10-28, validar a retirada do Calendario com `node --test scripts/test-calendar-retirement.mjs`; `/calendario` e subrotas devem responder HTTP 410. Preservar datas/horarios de tarefas, o seletor de datas do Financeiro e os dados historicos do modulo retirado.

## Regressoes da auditoria - 2026-10-30

- `node --test scripts/test-module-auth.cjs` executa funcoes reais dos modulos com servicos simulados: logout SSO, SSO invalido, troca de operador, login direto legitimo e limites por usuario/IP/par que sobrevivem a troca de cookie. Cobre Notas, Usuarios, Codigos, Gestao, Pedidos, Tarefa, XP e Financeiro.
- `node --test scripts/test-cashback-cotacao-auth.cjs` executa os POSTs de login de Cashback e Cotacao com dependencias simuladas, incluindo bloqueio global da Home com nova sessao/IP e falha SQL antes da autenticacao.
- `npm test --prefix apps/financeiro` cobre faturamento aberto/fechado/divergente/sem movimento, corrida de fechamento, oito chamadas simultaneas com a mesma chave, retry, rollback e auditoria local. Usa os handlers/helpers reais com simulacao transacional; nao escreve dados de negocio em producao.
- Antes de publicar, executar `npm ci`, `npm run check` e build nos 17 apps, as suites existentes, `scripts/test-auth-hardening.ps1`, `scripts/check-secrets.ps1`, `git diff --check` e `npm audit --json` em cada app. Na Cotacao, usar tambem `typecheck` e `build:ts`.
- Validar no VPS os healths, versoes efetivas dos pacotes, leitura/lint PHP como `www-data` e a Home por GET real. Nao confundir testes simulados com integracao PostgreSQL real; validar separadamente SQL e locks em ambiente isolado quando disponivel.

## O que esta parte do sistema faz

Registra como o projeto e validado hoje e como deve evoluir para testes automatizados.

## Validacao atual

Hoje a validacao e feita com:

- `docker compose ps`
- `php -l` em arquivos PHP importantes
- `site/miauw/miauw-evals.php` para intents, guardrails e registry do Miauby
- `curl` em rotas principais
- leitura de logs do container web
- teste visual manual quando ha mudanca de tela

## Arquivos, rotas e componentes envolvidos

Rotas de smoke test:

- `/`
- `/wp-login.php`, `/wp-admin/` e `/wp-json/wp/v2/posts` devem responder 410. Confira também a Home por GET e a resposta 403 do contador privado.
- `/cashback/login.php`
- `/cashback/health` deve responder JSON 200 quando o servico Cashback e seu Postgres estiverem ativos, com `mode=official`, `auth.provider=core`, `storage.provider=postgres`, `legacy.mysqlImport=false`, `legacy.mysqlMirror=false`, `legacy.mysqlLogs=false` e contagens Postgres.
- `/cashback/autoteste.php` deve exigir sessao/senha sensivel, confirmar que o atendente possui `core_user_id` igual ao usuario logado e executar criacao de cliente/compra/credito/resgate, emissao de dois vouchers rapidos de cinco digitos, validade de seis meses, consumo conjunto no mesmo `redemption_id`, vinculacao do cliente e geracao de um unico sucessor em transacao com rollback, sem deixar dado persistido.
- O Balcao do Cashback deve ser conferido em desktop e mobile com `Cashback rapido` acima da consulta, previa de 5%, selecao de atendente, validacao do codigo em `Novo cliente` e `Gastar/Usar Cashback`, e bloqueio visual para codigo invalido, cliente divergente ou compra abaixo da regra 4x. A previa de impressao deve mostrar somente o recibo compacto em 76 mm uteis; no driver da Bematech MP-4200 TH, selecionar papel de 80 mm e confirmar logo, valor, cinco digitos, validade exata de `issued_at + 6 meses` em `dd/mm/aaaa`, WhatsApp, endereco e atendente sem hifens, cortes ou frase de instrucao. Reiniciar o app com voucher rapido ativo na validade antiga deve ajustar somente esse voucher ativo para seis meses.
- Em `Novo cliente`, testar separadamente cadastro somente com nome, somente com telefone e com os dois campos vazios. Os dois primeiros devem concluir; o terceiro deve ser bloqueado no navegador e no backend. No cadastro apenas por telefone, confirmar o nome operacional `Cliente <telefone>` e a busca pelo numero informado.
- No mesmo teste visual, conferir que cadastro/cliente usa acento vermelho, compra usa azul, cashback/saldo usa verde e validade usa amarelo; os cards devem permanecer legiveis, sem sobreposicao, estouro horizontal ou mudanca de ordem em desktop e mobile.
- Ao abrir diretamente `#resgate`, confirmar que a pagina identifica a secao ativa, oculta apenas o resumo lateral duplicado, amplia o painel operacional e distribui os cinco campos e cinco indicadores em ate cinco, tres, duas ou uma coluna conforme a largura. Conferir a leitura da validade de seis meses, a ausencia de espaco lateral desperdicado e a inexistencia de rolagem horizontal em 1440 px, 1018 px e 390 px.
- Ao abrir `#busca`, confirmar que o painel ocupa a largura disponivel, oculta somente o resumo lateral vazio/duplicado e mantem `Cashback rapido`, busca e clientes legiveis. Em 1440 px devem caber dois clientes por linha; em 1018 px, uma linha ampla por cliente com quatro metadados; em 390 px, formulario, saldo e acoes devem empilhar sem estouro horizontal. Gerar codigo, pesquisar, limpar, mostrar mais, selecionar, usar cashback e abrir historico devem manter os destinos existentes.
- Ao abrir o historico do `Cashback rapido`, confirmar que o resumo por usuario conta todas as emissoes diretas e separa ativos, usados, vencidos e cancelados. Criar ou localizar um sucessor deve deixa-lo nos 20 registros recentes sem aumentar o total de cadastros diretos do usuario. Em 1440 px, os cards de usuarios e registros podem ocupar varias colunas; em 390 px, devem empilhar sem estouro horizontal, preservando `Cancelar codigo` e `Corrigir XP` somente nos estados/perfis permitidos.
- Depois de concluir `Gastar/Usar CashBack`, conferir que a tela permanece em `#resgate`, mostra somente os dados da compra confirmada e permite imprimir logo, cliente, telefone, compra, cashback usado, valor pago, novo cashback, validade/codigo, atendente e data. A requisicao de impressao deve aceitar apenas o ID lembrado na mesma sessao, gravar `cashback_comprovante_impressao_solicitada` e nao alterar contagens ou valores de compras, resgates, creditos, vouchers e XP.
- O teste de seguranca do voucher rapido deve confirmar limite persistente por usuario tanto no GET de consulta quanto nos POSTs de `Novo cliente` e `Gastar/Usar Cashback`, inclusive com requisicoes concorrentes; a impressao deve terminar logo apos o recibo, sem paginas ou avanco longo em branco.
- `/cotacao/login.php`
- `/financeiro/login.php`
- `/financeiro/health` deve responder JSON 200 quando o servico Financeiro e seu Postgres estiverem ativos, com `mode=official`, `auth.provider=core`, `storage.provider=postgres` e flags legadas MySQL desligadas/removidas
- `/usuarios/login.php` deve responder 200 e aceitar somente usuario `adm` ou role `admin`
- `/usuarios/health` deve responder JSON 200 quando o servico Usuarios, o core Postgres e o schema central estiverem ativos
- `/login-senha/health` deve responder JSON 200 com banco e core ativos. Em uma transacao com rollback, a consulta usada por `Salvar acesso` deve aceitar `scope='geral'`, calcular o proximo `sort_order` e inserir uma credencial cifrada sem `inconsistent types deduced for parameter $1`; nenhum valor de senha pode aparecer em logs ou saidas do teste.
- Para Login / Senha, executar `npm.cmd test --prefix apps/login-senha`, `npm.cmd run check --prefix apps/login-senha` e `npm.cmd run build --prefix apps/login-senha`. A suite cobre revelacao automatica por POST com CSRF, ausencia de ocultacao temporizada, selecao de texto, teclado, Editar, falhas de revelacao/copia e filtros combinados. Os testes de servidor executam os handlers com bancos ficticios: classificacao, categorias invalidas, preservacao da senha ao editar categoria, ordem A-Z, exclusao logica e bloqueio de POSTs de remocao para qualquer login diferente de `adm`. No navegador, validar desktop e 320/390/768/1100 px, filtros/vazio, editor, confirmacao de exclusao cancelada e ausencia de overflow/erros, sempre com credenciais ficticias. Em producao, validar health, assets publicados e bloqueio sem sessao/CSRF sem excluir dados do cofre.
- `/tarefa/login.php`
- `/tarefa/health` deve responder JSON 200 quando o servico de Tarefa e seu Postgres estiverem ativos
- `/tarefa/badge.php` deve responder JSON sem segredo com a quantidade de tarefas abertas
- `/gestao/login.php`
- `/gestao/health` deve mostrar `auth.provider=core`, `coreReachable=true`, `mysql_auth=false`, `mysql_auth_fallback=false` e `mysql_reachable=false`
- `/pedidos/` deve exigir sessao e carregar o fluxo visual de pedidos quando autenticado
- `/pedidos/health` deve responder JSON 200 quando o servico de Pedidos estiver ativo e mostrar `auth.provider=core`, `mysql_dependency=false`, `mysql_auth=false` e `mysql_auth_fallback=false`
- `/pedidos/api/badge` deve responder JSON sem segredo com a quantidade total de pedidos ainda em `Aguardando chegada`
- `/gestao/pedidos` deve redirecionar para `/pedidos/` por compatibilidade, sem renderizar a tela da Gestao
- `/xp/login.php` deve responder 200 e carregar a tela de login do XP
- `/xp/health` deve responder JSON 200 quando o schema do XP puder ser preparado
- `/_legacy-disabled/README.md` deve responder 403, confirmando que a quarentena de legado nao fica navegavel
- `/miauw/login.php`
- `/miauw/treino.php` deve exigir sessao e perfil autorizado
- `/miauw/diagnostico.php` deve exigir sessao e perfil autorizado
- `/miauw/widget-status.php`
- `/miauw/agent/health` e o alias canonico publico `/miauby/health` devem responder JSON 200 sem segredo quando o servico sombra estiver ativo
- `wimifarma-miauby-app:4100/miauby/health` deve responder JSON 200 dentro da rede Docker, com `mode=shadow_read_only`, `write_enabled=false` e sem segredo
- `wimifarma-miauby-app:4100/miauby/api/internal/status`, `/miauby/api/internal/parity?sample=5`, `/miauby/api/internal/readiness?sample=20`, `/miauby/api/internal/context?limit=3`, `/miauby/api/internal/cutover` e `/miauby/api/internal/canonical-context?limit=3` devem exigir token interno e retornar contagens/checksums/amostras sanitizadas, inventario de corte e pacote contexto/persona/tools read-only sem payload bruto
- `/miauw/whatsapp/` exige o SSO da Home. Conferir a ausência de conteúdo privado sem sessão e o acesso permitido após entrar pela Home.
- `/miauw/whatsapp/health` deve responder JSON 200 sem segredo quando o bridge WhatsApp e seu Postgres estiverem ativos
- `apps/miauw-whatsapp/src/responsible-selection-policy.test.ts` deve manter a escolha de responsavel por 30 minutos, avisar o fallback e limitar `Wimifarma` automatico a PIX CNPJ e sangria. Numero, nome valido e `cancelar` nao podem disparar o fallback. No fluxo integrado, resposta criada antes do vencimento deve vencer a corrida da fila; sem resposta, ou se outra mensagem/foto chegar antes da escolha, o worker deve gravar a operacao anterior uma unica vez com `responsavel='Wimifarma'`, `actor_user_id` nulo e idempotencia `whatsapp-responsavel:<confirmation_id>`, enfileirar o aviso e continuar processando a nova mensagem. Duas fotos de PIX consecutivas devem fechar a primeira como Wimifarma e abrir a escolha da segunda. Pedidos e tarefas nunca recebem esse fallback.
- `wimifarma-miauby-migrator npm run migrate:shadow` deve criar/atualizar `miauby_*` no Postgres sombra sem alterar `/miauw/`; `npm run validate:shadow` deve confirmar contagens da copia quando todas as tabelas fonte existirem
- `http://127.0.0.1:8080` deve responder quando a Evolution API separada estiver ativa no VPS
- `/miauw/agent/run` e `/miauw/agent/stream` devem recusar sem token interno
- `/miauw/agent-tools.php` deve recusar sem token interno e aceitar somente tools de leitura baixa quando chamado pelo servico agente
- `/cotacao/health` deve responder JSON 200 somente quando a cotacao ativa, o Postgres da Cotacao, o Redis e o core estiverem prontos; indisponibilidade real deve responder 503. O JSON deve mostrar `auth.provider=core`, `auth.mysqlDependency=false`, `mysql_auth=false` e `mysql_auth_fallback=false`
- `/cotacao/api/bootstrap` deve exigir sessao e redirecionar/recusar quando nao autenticado
- `npm run test:runtime` em `apps/cotacao` deve validar rechecagem de usuario/permissao, cookie seguro, readiness, ordem de locks do batch, rollback atomico de mutacao/evento e limpeza da cor manual da celula `PRODUTO` somente quando o nome passa de preenchido para vazio. `src/product-cell-style.test.js` cobre vazio/espacos, reescrita preservada, preenchimento inicial, outra coluna, lote, SQL restrito a `scope='cell'` e ausencia de consulta desnecessaria
- `npm run test:frontend` em `apps/cotacao` deve validar a marcacao visual de produtos iguais/quase iguais, incluindo `dipirona 500 mg`/`dipirona 500`/`dipirona`, caixa/acentos, complemento, erro de uma letra, equivalencia `0,5 g`/`500 mg`, quantidade de embalagem, bloqueio de dosagens diferentes, falsos positivos por numero compartilhado, o exemplo operacional de 2026-08-31 e remocao da marcacao apos a divergencia
- `bash scripts/test-cotacao-backup.sh` deve validar dump, checksum, verificacao por `pg_restore`, arquivo final atomico e ausencia de temporarios sem acessar o Docker real
- O filtro por cor da Cotacao deve ser validado em `PRODUTO`, `CATEGORIA` e uma distribuidora contra a cor computada da propria celula; com todas as cores inicialmente marcadas, clicar diretamente em uma cor deve deixar somente ela selecionada. Testar tambem a adicao de uma segunda cor, `Selecionar nada`, limpar, combinar cor com valor, conferir contagens, manter o filtro de uma segunda sessao inalterado e comparar `cotacao_v2_rows`, `cotacao_v2_styles` e `cotacao_v2_rules` antes/depois para garantir leitura local sem mutacao.

Comandos estao em `docs/05-comandos.md`.

## Miauby - evals locais

O Miauby possui um runner CLI de avaliacoes locais em `site/miauw/miauw-evals.php`.

Ele valida:

- status e versao publica do agente;
- guardrails contra bastidores tecnicos, prompt, stack trace, fornecedor e chaves `sk-...`;
- sanitizacao de codigo/caminhos internos;
- redirect de assuntos tecnicos para suporte tecnico interno;
- registry essencial de skills;
- rotas de modelo `fast`, `smart` e `boss`;
- intents de lancamento financeiro, tarefa, encomenda e urgente de Cotacao.
- Encomenda contextual em ordens diferentes, com nome composto, telefone separado de dosagem, cliente opcional, informacao extra e pergunta somente pelo produto quando houver ambiguidade.
- Fase 4 das tools core: sangria, tarefa, encomenda, resumo financeiro, consulta de Cotacao, cashback e codigos.
- sangria sem valor nao vira escrita;
- contrato das tools de Codigos (`resumo_codigos` e `buscar_codigo_comissao`).
- Fase 5 do Miauby: status publico anuncia rastreabilidade/confirmacao/streaming visual, acao forte pede confirmacao antes de escrita e traces aparecem no diagnostico.
- Fase 6 do Miauby: contrato da proxima camada, schemas das tools, alinhamento registry/tools online, dados incompletos sem escrita, Cotacao pedindo termo quando falta produto/EAN/categoria, prompt de nao inventar dados e confirmacao obrigatoria para escrita forte por risco.
- Fase 7 do Miauby: health publico valida o container Node/TypeScript com resumo minimo; status detalhado do servico agente fica tokenizado e o diagnostico interno continua podendo consultar o estado do agente.
- Fase 8 do Miauby: status publico anuncia adaptador PHP sombra, diagnostico inclui status do adaptador, evals validam skip controlado e similaridade sem chamada online.
- Fase 9 do Miauby: status publico anuncia manutencao/engine switch, diagnostico inclui `agent_runtime`, evals validam engine em lista fechada e `adm` liberado para manutencao/corte.
- Fase 10 do Miauby: persona preservada, diagnostico inclui contrato da voz e `apps/miauw-agent` valida `npm run check:persona` sem chamada online.
- Fase 11 do Miauby: status publico anuncia contratos de tools exportados, contrato aponta `fase11`, diagnostico inclui resumo/checksum dos contratos e o Node aceita `tool_contracts` sem liberar escrita direta.
- Fase 12 do Miauby: status publico anuncia execucao Node de leitura segura, contrato aponta `fase12`, o export de contracts aponta `fase12-node-read-tool-contracts` e o Node lista `consultar_contrato_tool_miauby` em `node_executable_tools`.
- Fase 13 do Miauby: status publico anuncia ponte PHP de leitura, contrato aponta `fase13`, o export de contracts aponta `fase13-php-read-tool-bridge`, as tools de leitura baixa aparecem com `node_read_bridge_enabled` e sangria/escritas seguem bloqueadas no Node.
- Fase 14 do Miauby: status publico anuncia ponte PHP universal, contrato aponta `fase14`, o export de contracts aponta `fase14-php-all-tools-bridge`, as OpenAI tools aparecem com `node_tool_bridge_enabled`, `criar_tarefa` fica como escrita PHP de baixo risco e sangria/escritas fortes retornam `confirmation_required`.
- Fase 15 do Miauby: status publico anuncia roteador de estilo, contrato aponta `fase15`, o export de contracts aponta `fase15-style-router-memory`, perguntas casuais/de bastidor recebem resposta local curta, "como faz um site?" nao vira tutorial numerado e `style_context` chega versionado ao Node com memorias/padroes apenas aprovados.
- Fase 16 do Miauby: status publico anuncia treinador do chat, contrato aponta `fase16`, o export de contracts aponta `fase16-training-feedback`, feedback cria item pendente, revisao aprova exemplo versionado e `style_context` inclui treino aprovado.
- Fase 17 do Miauby: status publico anuncia treino compilado, contrato aponta `fase17`, o export de contracts aponta `fase17-training-compiler`, `style_context` inclui `training_profile`, e pergunta exata aprovada pode responder pelo `miauw-training-router`.
- Fase 18 do Miauby: status publico anuncia perfis de voz/tom, contrato aponta `fase18`, o export de contracts aponta `fase18-voice-audio-readiness`, `style_context` inclui `voice_profile`/`audio_contract`, e audio permanece `text_only` sem captura, playback, transcricao, TTS ou armazenamento.
- Fase 19 do Miauby: status publico anuncia botao de audio controlado, contrato aponta `fase19`, o export de contracts aponta `fase19-record-transcribe-confirm`, `audio_contract` exige acao explicita, usa `gpt-4o-transcribe` por padrao, mantem `storage_enabled=false` e exige revisao antes de enviar; o widget tambem recebe `audio_contract` por `widget-status.php`, tenta captura real antes de concluir bloqueio, mostra rascunho local com player/transcricao e mostra erro amigavel quando o navegador/Windows recusar o microfone.
- Fase 20 do Miauby: status publico anuncia bolha/player de audio e resposta falada, contrato aponta `fase20`, o export de contracts aponta `fase20-voice-reply-audio-bubbles`, `audio_contract` libera playback/TTS somente quando audio estiver configurado, usa `gpt-4o-mini-tts` por padrao, mantem `storage_enabled=false` e bloqueia audio curto ou transcricao grande demais para poucos segundos.
- Fase 21 do Miauby: status publico anuncia playback `blob:` liberado em CSP, seletor de voz no diagnostico e perfil TTS forte; o contrato aponta `fase21`, o export de contracts aponta `fase21-voice-playback-profile-selector`, `audio_contract` lista as vozes permitidas e mantem `storage_enabled=false`. Os evals exigem cadencia felina perceptivel com clareza absoluta em dados operacionais, e `apps/miauw-whatsapp/src/audio-voice.test.ts` preserva o mesmo guard no TTS do WhatsApp.
- Audio e ativacao do Miauby WhatsApp: `apps/miauw-whatsapp/src/activation-prefix.test.ts` cobre ativacao pelo proprio audio sem prefixo, prefixo exato, transcricoes foneticas reais `Miau bi`/`Miau bis` e repeticao do nome. `apps/miauw-whatsapp/src/conversation-routing.test.ts` preserva a exigencia de `miauby` para texto digitado comum e escrita, liberando sem prefixo somente a consulta deterministica de Encomendas.
- Memoria e conversa simples do Miauby: `apps/miauw-agent/src/conversation-memory.test.ts` fixa memoria curta e persistente em 86400 segundos sem alterar os 300 segundos de acao pendente, e `apps/miauw-whatsapp/src/conversation-routing.test.ts` garante que `quais encomenda tem?` e `o que tem de encomenda e tals?` sejam consultados antes da semantica/ajuda de prefixo e que `sim` sem confirmacao forte continue na conversa. `apps/cotacao/src/encomenda-query.test.js` garante que `e tal`/`e tals` nao virem filtro de produto.
- Chegada conversacional de Pedidos: `apps/miauw-whatsapp/src/pedidos-command.test.ts` cobre a listagem e as continuacoes `chegou`, `3`, `3 chegou`, `chegou 3`, ordinal, cancelamento e confirmacao direta por fornecedor. No smoke integrado, conferir que a ordem exibida e a ordem persistida coincidem, somente o `order_id` escolhido muda de `Aguardando chegada` e repetir a mesma escolha nao executa novamente.
- Lista multilinha do Falteiro: `apps/miauw-whatsapp/src/message-text.test.ts` garante que as extracoes Evolution e Meta e a passagem pela memoria conversacional estruturada nao eliminem quebras de linha antes do parser, e `apps/cotacao/src/falteiro-command.test.js` cobre uma lista de medicamentos com um produto por linha, gerando um item por linha.

Rodar pelo container:

```powershell
docker exec wimifarma-com-web php /var/www/html/miauw/miauw-evals.php
```

O runner nao chama OpenAI e nao executa escritas reais nos modulos.

## Regras que precisam ser preservadas

- Rodar validacoes proporcionais ao risco.
- Se mexer em helper comum, testar todos os modulos.
- Se mexer em banco, testar pelo menos login/status e logs.
- Se mexer em `apps/cashback`, rodar `npm run check`, `npm run build`, validar `/cashback/health`, `/cashback/login.php`, contagens importadas, exportacao CSV e, quando autenticado, `/cashback/autoteste.php`; se mexer no proxy, rebuildar tambem `wimifarma-com-web`.
- Se mexer em `apps/financeiro`, rodar `npm run check`, `npm run build`, validar `/financeiro/health`, `/financeiro/login.php`, Caixa/Relatorio e auditoria. Para a recompensa de fechamento, validar em transacao sem persistir dado falso que `financeiro_cash_closing + financeiro_closings.id` aceita um unico `xp_sales`, que o usuario core resolve o funcionario por `core_user_xp_links` e que `close_empty` nao chama a pontuacao.
- Se mexer em Gestao/Pedidos, rodar `npm run check` e `npm run build` nos apps Node afetados, health de `/gestao/health` e/ou `/pedidos/health`, smoke de `/gestao/login.php` e `/pedidos/`, badge `/pedidos/api/badge`, validacao visual da tela afetada e, quando mexer em acesso, confirmar que entrar pelo card `Pedidos` volta para `/pedidos/` apos login. Para vencimento por dias em Pedidos, rodar tambem `npm test` em `apps/pedidos` e validar 30 dias, 7 dias, zero, negativo/texto, multiplas parcelas, data manual e ausencia de recalculo ao trocar competencia.
- Se mexer em XP, rodar `npm run check` e `npm run build` em `apps/xp`, validar `/xp/login.php`, `/xp/health`, home com card XP e, quando possivel, validar visualmente a moldura do card, trilha e upload de foto. Os PHPs antigos de XP ficam em `site/_legacy-disabled/2026-05-29/xp-php/` e nao fazem parte do smoke operacional.
- Se mexer em front-end, validar visualmente.
- Se mexer em Miauby, validar `widget-status.php` e `miauw-evals.php`.
- Os evals do Miauby devem cobrir comandos operacionais com valores numericos, como `sangria 800`, para garantir que o roteador de treinos preserve os tokens como texto antes da confirmacao da acao forte.
- Se mexer em `apps/miauby`, `wimifarma-miauby-db` ou `wimifarma-miauby-app`, rodar `npm run check`, `npm run build`, migrador sombra, validate sombra, `/miauby/health`, `/miauby/api/internal/status`, `/miauby/api/internal/parity?sample=5`, `/miauby/api/internal/readiness?sample=20`, `/miauby/api/internal/context?limit=3`, `/miauby/api/internal/cutover`, `/miauby/api/internal/canonical-context?limit=3`, `scripts/miauby-shadow-smoke.sh`, `php /var/www/html/miauw/miauw-evals.php`, `widget-status.php` e healths dos modulos principais para provar que `/miauw/` e frontend nao foram cortados.
- Se mexer em `apps/miauw-agent`, rodar `npm run check`, `npm run check:persona`, build do servico e validar `/miauw/agent/health`.
- Se mexer em `apps/miauw-whatsapp`, rodar `npm run check`, `npm run build`, validar `/miauw/whatsapp/`, `/miauw/whatsapp/login`, `/miauw/whatsapp/health`, `POST /miauw/whatsapp/internal/integration-status` e `POST /miauw/whatsapp/internal/evolution-status` por token interno sem imprimir segredo; quando `MIAUW_WHATSAPP_ENABLED=false`, confirmar que o webhook retorna `accepted=false`, e quando estiver ativo, confirmar que webhook sem token/assinatura recusa com 401/503 sem processar mensagem real. Para comandos, validar `site/miauw/agent-actions.php` via chamada interna tokenizada com `sangria 10 Will` e esperar `confirmation_required`, sem executar escrita. Se mexer em OCR Pix CNPJ, testar print Banco do Brasil vertical, imagem baixa qualidade, PDF, comprovante cortado, CNPJ sem mascara, pagador/recebedor proximos, comprovante sem ID Pix, comprovante ja processado e falha segura sem gravar; confirmar que a segunda leitura conservadora aparece no diagnostico sanitizado quando a primeira leitura nao passa. No modo Meta, validar tambem `GET /miauw/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=...&hub.challenge=...`.
- Se mexer em `apps/usuarios`, rodar `npm run check`, `npm run build`, validar `/usuarios/health`, `/usuarios/login.php`, criacao/desativacao sem apagar fisicamente, permissoes gravadas em `core_user_module_permissions`, cofre administrativo em `core_user_admin_passwords` quando houver troca de senha e historico em `core_user_audit_events`.
- Se mexer em `ops/evolution`, validar `docker compose config` na pasta da stack e, no VPS, `docker compose ps`, `curl http://127.0.0.1:8080` e o health do bridge com `evolution_configured=true`.
- Se mexer no painel de diagnostico do Miauby, validar login local e acesso a `/miauw/diagnostico.php`.

## Decisoes tecnicas ja tomadas

- A fase atual prioriza smoke tests por causa da migracao.
- O Miauby possui primeira camada automatizada de evals locais para intents e respostas proibidas.
- Os evals tambem validam o payload seguro do painel de diagnostico da Fase 3, o registry das tools operacionais da Fase 4, os traces/confirmacoes da Fase 5, as regras operacionais ampliadas da Fase 6, o contrato/status da Fase 7/8/9, o contrato de personalidade da Fase 10, os contratos de tools da Fase 11, a tool Node de leitura segura da Fase 12, a ponte de leitura real da Fase 13, a ponte universal da Fase 14, o roteador de estilo/memoria aprovada da Fase 15, o treinador versionado da Fase 16 e o compilador de treino da Fase 17.

## Riscos ao alterar

- Sem testes automatizados, refatoracoes grandes sao arriscadas.
- APIs com sessao podem parecer quebradas quando retornam 401 esperado.

## Pendencias

- Criar script de auditoria local.
- Criar script de auditoria VPS.
- Adicionar testes de API autenticada.
- Adicionar testes de integridade para Cotacao e Financeiro.
- Adicionar teste de seguranca basico para segredos em Git.
- Ampliar evals do Miauby para alertas, memoria, Farmacia Popular, cashback, erros comuns reais de operador e cenarios do futuro servico Node/TypeScript.
- Ampliar evals online opcionais do Miauby para chamar o Node em modo primario e verificar chamadas reais da ponte PHP de leitura sem executar escrita.
- Criar evals online opcionais que chamem o servico `wimifarma-miauw-agent` em modo sombra/primario controlado e comparem a resposta com o PHP antes de liberar usuarios alem de `adm`.

## Evolucao futura

- Criar `scripts/audit.ps1`.
- Criar `scripts/audit-vps.sh`.
- Adicionar Playwright ou ferramenta equivalente para fluxos visuais.
- Adicionar testes unitarios para regras de calculo.

## Entrega - 2026-08-10

- `apps/entrega/src/domain.test.ts` cobre campos obrigatorios, telefone, responsavel valido, regra de +400 XP com identidade idempotente, perfis gestores, numero, datas/mes, filtro por usuario e entrada idempotente do pagamento.
- `apps/entrega/src/views.test.ts` cobre responsavel padrao, indicacao de +400 XP, previa termica, logo compartilhada, isolamento do painel de pagamento, bloqueio visual de cancelamento pago e relatorio resumido sem dados de clientes.
- Antes de publicar: `npm ci`, `npm run check`, `npm test`, validar Compose e construir containers.
- No VPS: validar `/entrega/health`, uma comissao e um `xp_sales` por entrega, pagamento sem duplicacao, total igual aos itens, reimpressao sem nova baixa/XP, bloqueio de cancelamento pago e cancelamento anterior com estorno logico de comissao/XP.

## Comissao - 2026-08-11

- `apps/comissao/src/domain.test.ts` cobre normalizacao/geracao de codigo, dinheiro, indicador externo, oferta/datas/status, +300 XP idempotente, sinais do ledger e limite de pagamento.
- `apps/comissao/src/views.test.ts` cobre isolamento comum/gestor, painel de uso, +300 XP, administracao, cupom termico sem comissao e escape de HTML externo.
- Antes de publicar: `npm ci`, `npm run check`, `npm test`, `npm audit --omit=dev`, Compose e build dos containers.
- No VPS: validar health, schema/triggers, uso idempotente, uma comissao e um XP, pagamento parcial, cancelamento/reversao, ownership e impressao sem comissao.

## Hardening - 2026-09-01

- `powershell -ExecutionPolicy Bypass -File scripts/test-auth-hardening.ps1` impede regressao das senhas fixas, segredo SSO fraco, cookies sem Secure e login sem limitador.
- `npm test` em `apps/xp` cobre metadados PNG, JPEG e WEBP e rejeita formatos fora da allowlist e JPEG truncado.
- `npm run check` nos apps Node alterados valida a troca de cookie e a remocao do fallback de autenticacao.
- `bash scripts/test-database-backup.sh` simula dois Postgres e um MySQL, valida dumps, manifest e checksum, prova que falha de `pg_dump` nao publica pasta parcial e recusa destino dentro do projeto.
- Antes de publicar: executar `scripts/check-secrets.ps1`, `git diff --check`, `npm audit --omit=dev` no XP e lint PHP dentro do container web.
- No VPS: criar um backup completo real, conferir checksums/listagens, fazer teste de restauracao em bancos isolados e somente depois aposentar o timer exclusivo da Cotacao.

## Regressão do Ponto e XP

Em **Esqueci**, teste criar, editar, excluir, recusar e aprovar. Confira a separação por titular, o bloqueio de aprovação por perfil admin sem login mestre, uma edição após a prévia, o reenvio da mesma aprovação e uma folga marcada depois do pedido. Valide que somente a aprovação cria batida e XP. No navegador, confira o atalho, a data vinda do calendário, o cancelamento da exclusão e a prévia de reclassificação de entrada em saída.

Em **Bater ponto**, confira o próximo tipo antes e depois de uma jornada. Em **Esqueci**, verifique Hoje, Ontem, troca de mês e ano, dia futuro, intervalo, virada de dia, edição, hora repetida e indisponibilidade da sugestão. Confira a escolha manual durante uma resposta atrasada. A rota de sugestão deve rejeitar CSRF inválido e outro titular. Na Home, valide que a faixa de XP só aparece após avanço do mesmo perfil, inclusive ao retornar do Ponto.

Em PostgreSQL descartável, com `PONTO_TEST_DSN`, `PONTO_TEST_USER` e `PONTO_TEST_PASSWORD`, rode `php scripts/test-ponto.php` e `php scripts/test-ponto-xp.php`. Os testes criam e removem seus próprios esquemas. Verifique inclusão e retirada pelo mestre, bloqueio do colaborador, prévia vencida, alteração de sequência, folga, 200 XP por batida, retry, estorno e ausência de retroativo. Execute também `npm test --prefix apps/xp` e `node --check site/ponto.js`.
