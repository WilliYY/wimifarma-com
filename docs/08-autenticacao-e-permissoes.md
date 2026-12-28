# 08 - Autenticacao e permissoes

## Visibilidade na Home e no Ponto

As [fotos de perfil do XP](42-xp.md) exigem sessão válida, acesso ao módulo e arquivo associado a um perfil ativo. A checagem também vale para miniaturas e imagens ampliadas já processadas. Preserve o roteamento protegido em `/xp/uploads/`. Somente a arte, os estilos e os scripts da trilha podem ser públicos.

A [lista de tarefas rápidas](41-tarefas-home.md) é compartilhada somente entre as duas identidades ativas designadas. A permissão do módulo Tarefa e o perfil genérico de administrador não concedem acesso. Valide conta e sessão em toda consulta e operação, além do CSRF no POST.

O login mestre exato `adm` vê todos os cartões. A grade das demais contas oculta temporariamente Miauby, Tarefas, Bloco de notas/lembretes, Indicação, Pedidos e XP. O perfil permanece como acesso ao XP para contas com permissão. O filtro de apresentação ocorre no PHP, sem alterar as permissões de acesso direto, o widget do Miauby ou a regra própria de Miauby Whats.

O titular da conta individual ativa pode escrever observações e desfazer batidas elegíveis apenas em seu próprio ponto. A conta mestre pode consultar a origem e as observações da equipe e fazer os ajustes administrativos de jornada descritos em [Ponto](40-ponto.md). Ela não escreve observações em nome de outra pessoa.

## O que esta parte do sistema faz

Controla sessao, login, usuario atual, CSRF e acesso por perfil nos modulos internos. WordPress tem sua propria autenticacao separada.

## Arquivos, rotas e tabelas envolvidos

Arquivos:

- `site/cashback/config.php`
- `site/cashback/functions.php`
- `site/home-sso-lib.php`
- `site/home-sso.php`
- `apps/cashback/src/server.ts`
- `apps/codigos/src/server.ts`
- `apps/usuarios/src/server.ts`
- `apps/login-senha/src/server.ts`

- `site/*/login.php`
- `site/*/logout.php`
- `site/*/bootstrap.php`

Rotas:

- `/`
- `/home-sso.php`
- `/cashback/login.php`
- `/codigos/login.php`
- `/cotacao/login.php`
- `/financeiro/login.php`
- `/usuarios/login.php`
- `/login-senha/`
- `/login-senha/api/entries/:id/reveal`
- `/login-senha/api/entries/:id/copy-login`
- `/login-senha/api/entries/:id/copy-password`
- `/gestao/login.php`
- `/pedidos/`
- `/xp/login.php`
- `/tarefa/login.php`
- `/miauw/login.php`
- `/miauw/treino.php`
- `/miauw/diagnostico.php`
- `/miauw/whatsapp/login`
- `/wp-login.php`

Tabelas:

- `wf_users`
- `wf_logs`
- `core_users`
- `core_user_module_permissions`
- `core_user_xp_links`
- `core_user_admin_passwords`
- `login_senha_entries`
- `login_senha_audit_events`
- `login_senha_sessions`
- `core_user_audit_events`
- `usuarios_sessions`
- `cashback_sessions`
- `codigos_sessions`
- `calendario_sessions`
- `wptl_users`
- `wptl_usermeta`

## Regras que precisam ser preservadas

- Os modulos internos dependem de `current_user()` e helpers compartilhados.
- A home `/` usa sessao `WFHOME` para liberar a tela inicial de cards e, quando existe segredo forte em `WIMIFARMA_HOME_SSO_SECRET` ou `WP_AUTH_KEY`, emite o cookie assinado `WFHOME_SSO` por ate `WIMIFARMA_HOME_SSO_TTL_SECONDS` segundos. Os modulos podem usar esse handoff apenas para criar a propria sessao depois de consultar `core_users` ativo e reaplicar suas restricoes de role/permissao; o cookie da home nao substitui CSRF nem sessao propria. A Home autentica exclusivamente `core_users` ativo e nao aceita `adm`/`adm` nem credencial paralela por ambiente.
- Desde 2026-05-31, paginas protegidas e telas antigas de login de Cashback, Cotacao, Gestao, Pedidos, Tarefa, XP, Codigos, Financeiro, Usuarios e Miauby redirecionam navegadores sem sessao nem `WFHOME_SSO` para `/`. Health checks, badges publicos e APIs internas tokenizadas mantem suas respostas proprias; APIs autenticadas continuam retornando 401/JSON quando apropriado.
- A navegacao visual dos modulos internos deve oferecer `Home` apontando para `/` e nao deve expor `Sair`; a Home principal exibe `Trocar usuario`, que lista usuarios ativos do core, pede apenas a senha do escolhido e emite uma nova sessao `WFHOME`/`WFHOME_SSO`. Rotas tecnicas de logout dos modulos e `/?sair=1` podem permanecer por compatibilidade, mas nao devem ser usadas como botao de navegacao.
- O modal `Trocar usuario` deve destacar claramente o usuario atual, mas a indicacao visual nao altera a regra: so troca depois de selecionar outro usuario e validar a senha dele.
- Formularios sensiveis devem usar CSRF.
- Saida HTML deve usar escape.
- Perfis/roles em `core_users.role` devem ser respeitados nos modulos cortados para core auth. Em rollback/fallback MySQL onde ainda existir, preservar a mesma regra vindo de `wf_users.role`.
- WordPress nao deve ser confundido com login dos modulos internos.
- Cashback (`/cashback/`) usa o servico Node `apps/cashback`, sessao propria `WFCASHBACK` no Postgres `wimifarma_cashback` e autentica somente contra `core_users`; desde 2026-05-30 nao ha fallback MySQL nem `CASHBACK_AUTH_PROVIDER` no app. Criar cliente, registrar compra, usar cashback, emitir voucher rapido, registrar solicitacao de impressao, atualizar configuracoes, editar atendentes e marcar WhatsApp usam CSRF. A consulta exata de codigo rapido exige sessao, limita tentativas por minuto e nao lista codigos. Desde 2026-07-21, criar/editar atendente exige `core_user_id` de conta humana ativa com acesso ao Cashback, validado novamente no backend; o perfil institucional `farmacia`, nomes livres e atendentes legados sem conta nao entram mais na operacao. Na emissao rapida, no `Novo cliente` e, desde 2026-07-25, em `Gastar/Usar CashBack`, o atendente selecionado e revalidado; o beneficiario do XP pode ser essa conta, enquanto o ator da auditoria permanece o usuario real da sessao. O registro simples de compra e o resgate manual legado continuam travados no usuario logado. Areas sensiveis como relatorio/exportacao/diagnostico continuam com senha operacional.
- Desde 2026-07-25, nao existe permissao, card ou sessao de dispositivo para `Wimi Impressora`. As rotas antigas da estacao/agente respondem `410`, e `/cashback/impressora.php` redireciona ao Balcao. A impressao local continua restrita ao comprovante que a sessao autenticada acabou de autorizar.
- Codigos (`/codigos/`) usa o servico Node `apps/codigos`, sessao propria `WFCODIGOS` no Postgres `wimifarma_codigos` e autentica somente contra `core_users` desde 2026-05-30, sem fallback `wf_users` ou `CODIGOS_AUTH_PROVIDER`. Criar bloco, salvar linha, reordenar, excluir item e excluir tabela usa CSRF. A exclusao de tabelas inteiras exige senha operacional `wimifarma`, alteravel por `CODIGOS_GROUP_DELETE_PASSWORD` no `.env`.
- Desde 2026-10-28, o modulo Calendario foi retirado da Home, Usuarios e Miauby; /calendario e subrotas respondem HTTP 410 e seus servicos sairam do Compose. Preservar calendario-data/postgres e backups. Codigo e artes podem ser recuperados pelo historico Git. Nao reativar automaticamente. Consulte docs/38-retirada-calendario.md.
- A Gestao (`/gestao/`) usa o servico Node `apps/gestao`, autentica somente contra `core_users`, cria sessao propria `WFGESTAO` no Postgres da Gestao e fica restrita a username `adm`, role `admin` ou role `gerente`; desde 2026-05-30 nao ha fallback `wf_users` nem variaveis `GESTAO_AUTH_*` no app. Lancar conta, adicionar item/juros, registrar pagamento parcial, confirmar saldo, cancelar ou reabrir conta usa CSRF.
- Pedidos (`/pedidos/`) usa o servico Node separado `apps/pedidos`, autentica somente contra `core_users`, cria sessao propria `WFPEDIDOS` no Postgres da Gestao e fica restrito a username `adm`, role `admin` ou role `gerente`; o app nao possui fallback `wf_users` nem dependencia MySQL em runtime. Criar pedido, confirmar chegada, atualizar vencimento, adicionar juros/valor, registrar parcial e marcar pago usa CSRF.
- Quando uma rota protegida de Pedidos envia o operador para `/pedidos/login.php`, o destino seguro original e preservado na sessao; entrar pelo card `Pedidos` deve voltar para `/pedidos/`, nao para a tela principal de Gestao.
- O endpoint publico `/pedidos/api/badge` retorna somente a contagem total de pedidos ainda em `Aguardando chegada`, sem detalhes financeiros ou nomes de fornecedores, para alimentar a bolinha do card `Pedidos` na home. O campo `arriving_today` continua no JSON apenas como compatibilidade.
- Tarefa (`/tarefa/`) usa o servico Node separado `apps/tarefa`, cria sessao propria `WFTAREFA` no Postgres `wimifarma_tarefa` e permite usuario interno ativo como o modulo PHP antigo. O login usa somente `core_users` desde 2026-05-30, sem fallback `wf_users` ou `TAREFA_AUTH_PROVIDER`; rollback MySQL exige restaurar versao anterior e backup validado. Criar, editar, concluir, cancelar e reabrir tarefa usa CSRF.
- O endpoint publico `/tarefa/badge.php` retorna somente a contagem de tarefas abertas, sem titulo/descricao, para alimentar a bolinha do card `Tarefas` na home.
- XP (`/xp/`) usa o servico Node `apps/xp`, sessao propria `WFXP` no Postgres do XP e autentica somente contra `core_users` desde 2026-05-30, sem fallback `wf_users` ou `XP_AUTH_PROVIDER`. Visualizar exige usuario autenticado, enquanto cadastrar funcionario, trocar foto, atualizar foto da moldura ADM, lancar venda, cancelar venda ou excluir/remover usuario/funcionario exige username `adm`, role `admin` ou role `gerente` e CSRF.
- Fotos do XP aceitam somente JPG, PNG ou WEBP validados no servidor, ate 3 MB, com caminho final limitado a `/xp/uploads/funcionarios/` ou `/xp/uploads/adm/`; as pastas continuam em `site/xp/uploads`, compartilhadas como volume pelo app Node para preservar arquivos e rollback.
- Financeiro (`/financeiro/`) usa o servico Node `apps/financeiro`, sessao propria `WFFINANCEIRO` no Postgres do Financeiro e autentica somente contra `core_users` desde 2026-05-30, sem fallback `wf_users` ou `FINANCEIRO_AUTH_PROVIDER`. Desde 2026-06-02, permissao explicita `core_user_module_permissions.module_key='financeiro'` com `can_access=false` bloqueia login/SSO no modulo, enquanto ausencia de linha preserva compatibilidade legado e `adm` continua como recuperacao segura. Caixa, Relatorio, reabertura, CSV e endpoints internos continuam com CSRF/token conforme o tipo de rota.
- Usuarios (`/usuarios/`) usa o servico Node `apps/usuarios`, sessao propria `WFUSUARIOS` no Postgres core e autentica contra `core_users`. O painel fica restrito a username `adm` ou role `admin`; criar, atualizar, vincular XP, alterar login comum, alterar permissoes e desativar usuario usa CSRF e registra `core_user_audit_events`/`core_audit_logs`. `core_users.display_name` e o nome exibido seguro do operador, separado do login tecnico.
- Login / Senha (`/login-senha/`) usa o servico Node `apps/login-senha`, sessao propria `WFLOGINSENHA` no Postgres `wimifarma_login_senha` e autentica via `core_users`/`WFHOME_SSO`. `adm`/role `admin` entram como recuperacao administrativa; usuario comum precisa da permissao explicita `core_user_module_permissions.module_key='login_senha'` com `can_access=true`. Ausencia de linhas de permissao nao libera esse modulo. Criar, editar, arquivar, revelar/copiar senha e copiar login usam CSRF e registram auditoria sem senha. Desde 2026-10-29, arquivar/excluir acesso ativo, excluir arquivado e limpar historico exigem username exato `adm`, inclusive na aba Contas e em POSTs diretos; role `admin`/`gerente` nao concede essa acao.
- Desde 2026-10-25, o navegador autorizado revela automaticamente as senhas ativas pelo mesmo POST `reveal`, com CSRF e auditoria por acesso, respeitando o escopo atual e o bloqueio de arquivados. Isso nao altera permissoes nem concede acesso ao cofre `Contas`. As senhas nao integram o HTML inicial nem sao persistidas no navegador; ficam visiveis ate ocultacao manual ou saida da pagina.
- Perfis em `core_users.role` aceitos pelo painel Usuarios: `user` (`Colaborador`), `gerente` (`Gerente`), `admin` (`Admin`) e `farmacia` (`Farmacia`). `farmacia` representa o WhatsApp institucional; nao ganha acesso administrativo automaticamente, nao deve ter XP/ferias pessoais e depende das permissoes por modulo marcadas como qualquer colaborador.
- O login `adm` e o usuario mestre/padrao: nao pode ser excluido, desativado, perder admin nem perder acesso aos modulos pelo painel. Pode trocar nome exibido, senha, vinculo XP e numero de WhatsApp, mantendo `adm` como identificador tecnico.
- O painel Usuarios nao recupera senha antiga importada por hash. Quando o administrador cria ou troca uma senha, inclusive do usuario mestre `adm`, o login continua validando `core_users.password_hash`, mas uma copia cifrada para consulta interna do ADM e gravada em `core_user_admin_passwords`. Se a senha ainda nao foi redefinida no painel, o ADM precisa definir uma nova para passar a saber qual senha esta valida.
- O painel `/miauw/diagnostico.php` exige usuario interno autenticado e fica restrito a role `admin`, role `gerente` ou username `adm`; acoes de revisao usam CSRF.
- O painel `/miauw/treino.php` segue a mesma restricao de diagnostico (`admin`, `gerente` ou `adm`); revisar/aprovar/rejeitar treino usa CSRF e nao apaga historico.
- O feedback de chat do Miauby (`api.php?action=train_feedback`) exige sessao interna e CSRF; usuario comum pode sugerir treino, mas exemplo so entra no contexto aprovado depois de revisao humana ou aprovacao rapida de usuario autorizado.
- O audio do Miauby (`api.php?action=audio_transcribe`) exige a mesma sessao interna e CSRF do chat; o browser envia audio temporario para transcricao e nunca recebe chave de API.
- O painel Miauby WhatsApp (`/miauw/whatsapp/`) usa exclusivamente `WFHOME_SSO`. Toda requisição exige conta ativa e permissão no core. O acesso individual `miauw_whatsapp` mostra indicadores agregados. O mestre `adm` e o perfil `admin` administram o canal. Apenas `adm` abre o resumo diário e a conferência de créditos.
- Login PHP interno do Miauby usa `core_users` e `core_login_rate_limits` no Postgres; desde 2026-06-04 o bootstrap compartilhado local nao possui fallback de autenticacao MySQL. Cashback usa login unico no core no app Node, com limitador persistente em `core_login_rate_limits`. Cotacao V2 usa bloqueio equivalente em sessao/memoria e regenera a sessao apos login valido.
- Na Cotacao V2, importar Google Sheets e restaurar backup sao operacoes fortes: alem de sessao e CSRF, exigem username `adm`, role `admin` ou role `gerente`. Exportar, criar backup, editar celula e restaurar distribuidora apagada seguem as regras existentes.
- Desde 2026-06-03, a Home e os modulos internos tratam `WFHOME_SSO` valido como contexto mais atual do navegador. Ao trocar de operador pela Home, os endpoints e paginas nao devem reaproveitar sessoes antigas de modulos como `WFXP`, `WFUSUARIOS`, `WFCASHBACK`, `WFCOTACAOV2`, `WFCODIGOS`, `WFCALENDARIO`, `WFGESTAO`, `WFPEDIDOS`, `WFTAREFA`, `WFFINANCEIRO` ou `WFWCASHBACK` se o SSO atual apontar outro usuario. Desde 2026-06-05, a troca visual da Home expira esses cookies de modulo, renova nonce/CSRF da Home e limpa chaves frontend do Miauby/Home para evitar fala, XP ou permissao do usuario anterior; `/?sair=1` continua apenas como logout tecnico.
- A Home filtra os cards por `core_user_module_permissions`: `adm`/role `admin` ve tudo; usuario sem linhas explicitas preserva acesso legado para modulos comuns; usuario com permissoes salvas ve somente modulos marcados. `login_senha` e excecao sensivel e fica oculto/bloqueado para usuario comum sem permissao explicita. O mesmo criterio passou a ser reforcado no backend de Cashback, Cotacao, Codigos, XP, Tarefa, Gestao, Pedidos, Financeiro e Miauby, respeitando tambem as restricoes fortes ja existentes de perfil em Gestao/Pedidos/Usuarios.
- O mini-card XP da Home consulta primeiro o endpoint do Usuarios e depois o do XP, ambos em modo `no-store`, apenas quando o modulo `xp` esta liberado para o operador atual. Os dois endpoints revalidam permissao `xp`; a Home so renderiza se o payload pertence ao login atual. Se algum endpoint responder uma sessao antiga de outro usuario, a Home ignora a resposta em vez de mostrar XP incorreto.
- O widget Miauby da Home so carrega quando o modulo `miauw` esta permitido para o operador atual. O Miauby PHP tambem resolve primeiro o SSO atual da Home quando ele existe e bloqueia `miauw` quando a permissao do modulo esta desmarcada, sem alterar motor de chat, ferramentas, Gemini ou historico.

## Decisoes tecnicas ja tomadas

- Sessao dos modulos internos PHP remanescentes e configurada em `site/cashback/config.php`.
- Funcoes comuns legadas ficam em `site/cashback/functions.php`; `internal_authenticate_user()` e `current_user()` consultam somente o core Postgres quando um modulo PHP remanescente usa esse caminho.
- Cashback, Tarefa, Cotacao, Gestao, Pedidos, XP, Codigos, Financeiro e Usuarios usam sessoes Node proprias por rota. Quando recebem `WFHOME_SSO`, consultam `/home-sso.php`, buscam o usuario no `core_users` e regeneram a sessao do modulo antes de liberar a rota. Se ja existir sessao propria de outro usuario, o SSO atual vence. Miauby PHP tambem aceita o handoff da home, mas continua no caminho PHP ate seu corte. Sem sessao propria nem SSO valido, o navegador deve voltar para a home `/`, nao para formularios locais de login.
- O servico sombra `/miauw/agent/run` e `/miauw/agent/stream` nao usa sessao de operador diretamente; ele exige token interno e deve ser chamado pelo PHP/adaptador, nao por usuario final.
- Em Codigos, blocos `EAN 20`, `EAN 40` e `Outros` sao protegidos contra exclusao de tabela inteira pela interface e pela API.

## Riscos ao alterar

- Alterar `current_user()`, sessao ou cookies pode quebrar todos os modulos internos.
- Enfraquecer `WIMIFARMA_HOME_SSO_SECRET`/`WP_AUTH_KEY` pode permitir forja do handoff; valores fracos ou padroes devem deixar o SSO inativo e manter login manual.
- Misturar autenticacao WordPress com autenticacao interna pode criar falhas de permissao.
- Fallbacks legados de acesso precisam ser removidos com cuidado para nao bloquear o usuario sem plano de recuperacao.
- Qualquer senha/chave hardcoded deve ser tratada como divida tecnica e movida para variavel de ambiente ou configuracao segura.

## Pendencias

- Mapear perfis existentes e permissoes por modulo.
- Manter rollback de login MySQL apenas por restauracao de versao anterior; o bootstrap compartilhado atual usa core Postgres.
- Revisar fluxo de desbloqueio de areas sensiveis.
- Aplicar `core_user_module_permissions` nos modulos existentes em etapas, com rollback e teste por modulo, para evitar bloquear a equipe sem plano de recuperacao.
- Mapear formalmente quais usuarios alem de `admin`/`gerente` devem acessar diagnosticos do Miauby.
- Definir politica de corte para o Miauby agente, usando traces do adaptador PHP e mantendo confirmacao humana antes de qualquer escrita forte.
- Documentar politica de senha e recuperacao de acesso.

## Evolucao futura

- Evoluir o RBAC central criado em `/usuarios/` para enforcement nos modulos existentes, mantendo linhas ausentes como compatibilidade legado ate o corte de cada rota.
- Adicionar auditoria central de login/logout/falhas.
- Evoluir o limite de tentativas para painel de monitoramento/alerta, preservando os bloqueios atuais.
- Criar testes automatizados para login, logout, CSRF e acesso negado.

## Entrega - 2026-08-10

- Toda conta `core_users.active=TRUE` recebe acesso permanente ao card e a `/entrega/`.
- `entrega` fica em `ALWAYS_ALLOWED_MODULE_KEYS` no modulo Usuarios e e forcado como permitido na Home.
- O app revalida `WFHOME_SSO` e cria a sessao `WFENTREGA`.
- Toda conta autenticada pode escolher como responsavel somente uma conta humana ativa do core; o servidor revalida o ID e rejeita valor livre, conta inativa ou institucional.
- Os +400 XP usam somente o `core_user_xp_links` do responsavel revalidado; o ator realmente logado continua em `xp_sales.created_by` e nas auditorias.
- Usuario comum ve, edita e reimprime somente registros atribuidos a ele.
- `adm`, `admin` e `gerente` consultam a equipe, cancelam entregas ainda nao pagas, pagam comissoes e reimprimem o relatorio.
- Usuario comum nao ve nem acessa as rotas de pagamento de comissao.
- O responsavel pode ser escolhido apenas na criacao; depois nenhum formulario troca responsavel, data original, numero, valor ou status isolado da comissao.

## Comissao - 2026-08-11

- Toda conta `core_users.active=TRUE` recebe acesso permanente ao card e a `/comissao/`.
- `comissao` fica em `ALWAYS_ALLOWED_MODULE_KEYS` e e forcado como permitido na Home.
- O app revalida `WFHOME_SSO` e cria a sessao `WFCOMISSAO`.
- Usuario comum consulta/confirma cupom e ve somente as proprias utilizacoes.
- `adm`, `admin` e `gerente` administram indicadores/cupons, pagamentos, cancelamentos, ranking e historicos completos.
- Os +300 XP usam o vinculo servidor-side do usuario realmente logado; indicador externo nao recebe login nem XP.

## Hardening central - 2026-09-01

- A Home autentica exclusivamente contas ativas de `core_users`; nao existe mais senha fixa `adm` nem credencial paralela em `WIMIFARMA_HOME_LOGIN_USER`/`WIMIFARMA_HOME_LOGIN_PASSWORD`.
- Financeiro, Gestao, Pedidos, Tarefa, Usuarios, XP, Miauby PHP e Tarefa PHP tambem nao aceitam mais o fallback historico `adm`/`adm`.
- A Home limita falhas por combinacao IP/usuario, usuario e IP usando `core_login_rate_limits`; o fallback em sessao continua protegendo a instancia quando o banco central estiver temporariamente indisponivel.
- Cabecalhos `X-Real-IP` e `X-Forwarded-For` so participam do limitador quando `REMOTE_ADDR` pertence a rede privada do proxy interno.
- Logins e trocas de usuario bem-sucedidos ou bloqueados geram eventos em `core_audit_logs` sem guardar senha ou IP em claro.
- O SSO aceita somente `WIMIFARMA_HOME_SSO_SECRET` ou `WP_AUTH_KEY` com pelo menos 32 caracteres; senha de login nunca pode assinar token.
- Cookies de sessao dos apps Node afetados usam `secure: 'auto'`, `HttpOnly`, `SameSite=Lax` e `trust proxy`, mantendo funcionamento local HTTP e exigindo Secure quando a origem e HTTPS.
- MFA de administradores continua pendente: a ativacao deve incluir cadastro TOTP, codigos de recuperacao e teste de acesso de emergencia antes de bloquear login direto. Nao ativar parcialmente, pois isso pode bloquear a equipe ou permitir desvio por outro modulo.

## Correcao de logout e login direto - 2026-10-30

- A limpeza de sessoes da Home inclui `WFNOTAS`, tanto no logout quanto na troca de operador.
- Notas, Usuarios, Codigos, Gestao, Pedidos, Tarefa, XP, Financeiro, Login/Senha, Entrega e Comissao identificam a origem da autenticacao na sessao (`home` ou `direct`). Uma sessao derivada da Home exige SSO valido a cada acesso. SSO invalido nao permite recuperar uma sessao antiga; trocar o operador regenera a sessao e o CSRF. Login direto bem-sucedido continua disponivel sem SSO. Sessoes anteriores sem origem registrada exigem nova autenticacao.
- Os POSTs de login direto de Notas, Usuarios, Codigos, Gestao, Pedidos, Tarefa, XP, Financeiro, Cashback e Cotacao consultam `core_login_rate_limits` antes da autenticacao. Falhas usam as mesmas identidades SHA-256 da Home: par IP/usuario (5 tentativas), usuario (10) e IP (30), com janela de inatividade de 15 minutos e bloqueio de 10 minutos. Descartar cookies, abrir outra sessao ou alternar esses endpoints nao reinicia a contagem. Sucesso limpa somente par e usuario, preservando o limite agregado por IP.
- Se o core ou o limitador persistente falhar, o login direto falha fechado; nao existe fallback exclusivamente na sessao nesses dez modulos. Nenhuma senha ou IP em claro e gravado no limitador.
- `node scripts/test-module-auth.cjs` executa as funcoes reais dos servidores com dependencias simuladas, cobrindo logout, SSO invalido, troca de operador, login direto e limites persistentes entre sessoes. O teste nao grava usuarios, notas ou dados de negocio. A opcao `sso-modules` executa somente as regressoes de Login/Senha, Entrega e Comissao, incluindo origem legada sem autenticacao, remocao da identidade rejeitada, troca de operador e renovacao do CSRF.
- Os dez limitadores Node e a Home normalizam enderecos IPv4-mapped IPv6 antes da classificacao e do hash. O endereco vem do socket; somente proxies privados/reservados podem fornecer `X-Real-IP`, seguido do ultimo IP valido de `X-Forwarded-For`. O valor `req.ip` calculado por `trust proxy` nao define a identidade do limitador. Headers recebidos diretamente de um IP publico sao ignorados.
- `node scripts/test-cashback-cotacao-auth.cjs` cobre os POSTs de Cashback e Cotacao contra bloqueio global da Home, troca de sessao/IP e falha do limitador, preservando os contratos de login.
- Sessoes diretas de Gestao e Pedidos releem conta ativa, role e permissao no core a cada requisicao; o perfil administrativo salvo na sessao nao autoriza uma conta desativada ou rebaixada. Os endpoints de XP-card de Usuarios e XP usam a mesma resolucao de sessao das paginas protegidas, mantendo acesso de operadores comuns ao proprio card sem conceder acesso administrativo a Usuarios.
