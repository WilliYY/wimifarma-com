# 09 - Deploy e ambiente

## Trilha e fotos do XP

Publique `site/home.php` e `site/xp/` junto com os serviços `wimifarma-xp-app` e `wimifarma-usuarios-app`. Valide a configuração de produção antes de recriar os dois serviços. Verifique `require("sharp").versions.sharp` com Node na imagem final Linux do XP. Preserve o volume de fotos e o banco. Não há migração para a [trilha responsiva](42-xp.md). Confira a leitura da Home por `www-data`, o conteúdo por GET, os dois endpoints de saúde, os arquivos da trilha e a recusa do acesso anônimo às fotos.

## Tarefas rápidas da Home

Confira os vínculos e o índice único do XP e aplique `ops/postgres/home-tasks.sql` no banco do core antes de atualizar a Home. Após o preflight de credenciais, publique a versão correspondente do `wimifarma-xp-app`. Preserve os dados em caso de reversão. Consulte [implantação e validação](41-tarefas-home.md#implantação).

## PostgreSQL 19 da Cotação

Apenas o banco `wimifarma-cotacao-db` usa `postgres:19-alpine`. O Compose monta `./cotacao-data/pg19` em `/var/lib/postgresql`, com dados em `19/docker`. O diretório precisa existir. Essa verificação evita abrir uma planilha vazia numa instalação anterior. Em instalação nova, crie o diretório vazio com acesso para o usuário postgres da imagem. Para migrar, siga estas etapas.

1. Valide as credenciais pelo preflight. Confirme o fim da edição e dos salvamentos. Preserve a imagem anterior, a montagem `cotacao-data/postgres` e uma cópia externa ao checkout com acesso restrito. Registre a versão, as extensões, as sequências e os dados de todas as tabelas.
2. Gere um `pg_dump -Fc` do 17. Restaure com `pg_restore --exit-on-error --single-transaction` no 19 isolado, sem portas publicadas, com a mesma conta, banco e codificação. Use um diretório novo e o caminho da versão 19. Valide o serviço, os índices, as sequências e o conteúdo de cada tabela. Nunca abra os arquivos da versão 17 com os binários da 19.
3. Interrompa somente o aplicativo da Cotação, confira que os dados continuam iguais aos da cópia e que não há outros escritores. Qualquer diferença exige nova cópia e restauração antes da troca. Pare o banco de preparação antes de montar seu diretório no serviço oficial. Recrie apenas o banco e o aplicativo da Cotação. Valide a conexão, as rotas, os dados e um novo dump com ferramentas da versão 19.
4. Antes de novas gravações, o retorno usa o checkout anterior, a imagem preservada e a montagem intacta do 17. Se houver gravações na versão 19, interrompa a troca e reconcilie os dados antes de retornar. Nunca substitua o banco por um snapshot anterior sem essa conferência.

## Preflight das credenciais em produção

Antes de recriar serviços em produção, executar `set -o pipefail` e `docker compose config --format json | python3 scripts/check-production-compose.py`. Corrigir qualquer erro antes da recriação. Verificar as credenciais do MySQL, os segredos da Home e da Comissão e a correspondência entre as credenciais de cada aplicação e seu banco, incluindo o XP do Ponto.

Provisionar senhas fortes distintas para MySQL, Comissão e XP, além dos segredos próprios da Home e da Comissão. O preflight verifica tamanhos e correspondência entre os serviços sem imprimir valores.

## Gestão do VPS

O filtro versionado em `ops/nftables/wimifarma-management-ports.nft`, carregado pelo serviço `ops/systemd/wimifarma-management-ports.service`, restringe a administração do Nginx Proxy Manager (`81/tcp`) e a interface HTTPS do Portainer (`9443/tcp`) ao acesso local. O filtro atua antes do redirecionamento de portas do Docker. Use o túnel SSH com encaminhamento local para `127.0.0.1:81` e `127.0.0.1:9443` no VPS.

Validar as regras com `nft -c -f` antes de instalar, confirmar SSH e acesso pelos túneis e validar a Home por GET. Para reverter só esse filtro, parar `wimifarma-management-ports.service`. A unidade remove somente a tabela `inet wimifarma_management`. Confirmar o uso de Portainer Edge, Cockpit e RPC antes de alterar as demais portas.

## Backup diário completo

O serviço `wimifarma-database-backup.timer` agenda a cópia dos 14 PostgreSQL e do MySQL. O script gera manifesto e checksums no diretório protegido fora do checkout. A primeira execução em 22/11/2026 produziu 15 dumps com checksums verificados. Os 15 dumps foram restaurados em containers isolados, sem portas publicadas. O timer anterior da Cotação continua ativo.

### Cópia criptografada no disco D

O timer do VPS continua produzindo os dumps locais. No computador autorizado, a tarefa do Windows `Wimifarma-Backup-Bancos-D` busca a execução completa mais recente às 07h20, horário local, e dois minutos depois do login. Requer o perfil do responsável conectado, rede e o D disponível. Uma execução perdida pode começar na próxima oportunidade. Há até três novas tentativas com intervalo de 20 minutos. O computador traz o último conjunto disponível, sem repor automaticamente todos os dias em que ficou desligado.

A cópia executável de `scripts/database-backup-windows.cjs` fica em `%LOCALAPPDATA%\Wimifarma\BackupBancos`, com acesso restrito ao titular e ao sistema. Atualize essa cópia somente após revisar o script e conferir que os hashes coincidem. O arquivo privado `backup.local.json` no mesmo diretório define a sessão salva do PuTTY (`session`), a identidade SSH fixada (`hostKey`), o diretório das chaves (`identity`), a pasta de destino NTFS (`destination`) e os executáveis absolutos `plink` e `openssl`. O Node é chamado sem elevar privilégios. Não versionar essas configurações, as chaves ou os arquivos gerados.

O script exige os 14 dumps PostgreSQL e o MySQL, valida o manifesto de hashes no VPS e recusa execuções com mais de 48 horas. O TAR passa em fluxo para o OpenSSL. A cópia CMS usa AES-256-GCM e RSA-OAEP com SHA-256. Antes de publicar em `D:\Codex-backups\wimifarma-com\diario`, o script decifra em memória e compara o SHA-256 do TAR completo com o informado pelo VPS via SSH. A publicação atômica no NTFS não sobrescreve arquivos. Repetir a tarefa no mesmo conjunto apenas confere a cópia existente. A cópia inicial de 22/11/2026 permanece preservada. Não há exclusão automática no D. Acompanhe o espaço e confira a data da última cópia.

Para testar, execute `Start-ScheduledTask -TaskName Wimifarma-Backup-Bancos-D` e, depois que terminar, consulte `Get-ScheduledTaskInfo -TaskName Wimifarma-Backup-Bancos-D`. Resultado zero indica verificação concluída. Resultado diferente de zero exige conferir conectividade, espaço, integridade, chave e atualidade da origem. Para suspender, use `Disable-ScheduledTask -TaskName Wimifarma-Backup-Bancos-D`. Isso mantém as cópias e o serviço do VPS.

Para recuperar, preserve `recovery.key.pem` e `recipient.cert.pem` em local seguro separado do D. Use `openssl cms -decrypt -binary -inform DER` com o CMS em `-in`, certificado em `-recip`, chave em `-inkey` e saída em volume protegido. Confira `SHA256SUMS` dentro do diretório extraído. Faça a primeira restauração em banco isolado. A validação do TAR não substitui um exercício de restauração.

## Retirada do WordPress em 23/12/2026

Home, login, Ponto e Miauby utilizam rotas próprias. O antigo CMS, os plugins, o tema e o inicializador `index.php` foram retirados. Não restaure essas rotas no rollback. Preserve o bloqueio HTTP 410 e a compatibilidade dos endereços antigos dos arquivos estáticos. O banco histórico `wimifarma_wp`, os arquivos e os registros de acesso ficam preservados para investigação, sem servir conteúdo. O MySQL `wimifarma_app` permanece em uso.

Prepare `site/.wimi-runtime/` gravável por `www-data` com modo 0700. Em uma migração, preserve apenas o contador `home-counter.json` do runtime anterior ali. A pasta deve retornar 403 pela web. Valide a Home por GET, os recursos em `/assets/`, o bloqueio das rotas antigas e as permissões do PHP. Para o Ponto, siga as duas migrações em [docs/40](40-ponto.md). O serviço web recebe `PONTO_XP_PG_PASSWORD` da configuração do XP.

## O que esta parte do sistema faz

Documenta como o projeto roda no local e no VPS, incluindo Docker, proxy, DNS, portas e cuidados de deploy.

## Ambientes conhecidos

Local Windows:

- Pasta: `C:\Users\Thiesen\Desktop\wimifarma-com`
- Acesso: `http://127.0.0.1:3002/`
- Docker Desktop

VPS Ubuntu/Oracle:

- Pasta oficial do projeto: `/home/ubuntu/projetos/wimifarma-com`
- Acesso por terminal: PuTTY
- Acesso automatizado do Codex: SSH/plink com chave local autorizada, para executar deploy diretamente e relatar o resultado sem mandar comando PuTTY equivalente ao usuario.
- Arquivos: WinSCP
- Proxy: Nginx Proxy Manager
- IP publico usado no DNS: `146.181.58.208`

Higiene de pastas no VPS:

- A pasta oficial e unica para deploy deve ser `/home/ubuntu/projetos/wimifarma-com`.
- Copias criadas durante migracao, como `wimifarma-com-git`, `wimifarma-com-code-*` ou `wimifarma-com-runti*`, devem ser tratadas como temporarias ate auditoria.
- Antes de mover qualquer pasta, conferir se ela nao e a origem montada nos containers atuais, se nao guarda `.env`, `mysql/`, `cotacao-data/`, backups ou `config.local.php` unicos.
- Pastas paradas devem ser movidas para uma quarentena de arquivo, como `/home/ubuntu/projetos/_arquivados-wimifarma/AAAA-MM-DD/`, e nao apagadas diretamente.
- Depois da organizacao, o WinSCP deve mostrar a operacao ativa concentrada em `wimifarma-com`, com copias antigas guardadas dentro de `_arquivados-wimifarma`.
- Em 2026-05-16, durante deploy do Miauby, o `wimifarma-com-db` foi encontrado em restart porque o `mysql/` oficial estava incompleto e sem `ibdata1`. O diretorio invalido foi movido para `/home/ubuntu/projetos/wimifarma-com/mysql-invalid-20260516113246`, e o `mysql/` oficial foi restaurado de `/home/ubuntu/projetos/wimifarma-com-runtime-disabled-2026-05-14-170039/mysql`. Preservar ambos ate decisao explicita.
- Em 2026-06-15, o `wimifarma-com-db` foi reconciliado sem trocar dados: havia um container ativo com label Compose antiga `wimifarma-com-git`, embora montasse a pasta oficial `/home/ubuntu/projetos/wimifarma-com/mysql` e a rede `wimifarma-com-network`. Antes da troca foi gerado dump em `/home/ubuntu/projetos/_backups-wimifarma/compose-db-label-fix-20260615220028/`; o container antigo foi parado e renomeado para `wimifarma-com-db-rollback-20260615220028`; o container oficial foi recriado por `docker compose up -d wimifarma-com-db` com label `wimifarma-com`. Manter o rollback parado ate confirmacao futura de limpeza.

## Arquivos e servicos envolvidos

- `docker-compose.yml`
- `docker/php/Dockerfile`
- `apps/cashback/`
- `apps/cotacao/`
- `apps/core-auth/`
- `apps/gestao/`
- `apps/pedidos/`
- `apps/tarefa/`
- `apps/codigos/`
- `apps/financeiro/`
- `apps/notas/`
- `apps/usuarios/`
- `apps/miauw-agent/`
- `apps/miauw-whatsapp/`
- `apps/miauby/`
- `ops/evolution/`
- `.env`
- `.env.example`
- `site/.htaccess`
- `site/home.php`
- `site/miauw/agent-context.php`
- `cotacao-data/`
- `cashback-data/`
- `core-data/`
- `gestao-data/`
- `tarefa-data/`
- `xp-data/`
- `codigos-data/`
- `calendario-data/`
- `financeiro-data/`
- `notas-data/`
- `miauw-whatsapp-data/`
- `miauby-data/`
- `/home/ubuntu/projetos/wimifarma-evolution-api` no VPS, com `.env`, Postgres, Redis e instancias da Evolution API fora do Git
- Nginx Proxy Manager externo a este repositorio
- GoDaddy DNS externo a este repositorio

## Portas

- `wimifarma-com-web:80`: porta interna correta para o proxy Docker.
- `wimifarma-cashback-app:4000`: servico interno oficial do Cashback, acessado pelo Apache por proxy reverso em `/cashback`.
- `wimifarma-cotacao-app:3000`: servico interno da Cotacao V2, acessado pelo Apache por proxy reverso em `/cotacao`.
- `wimifarma-gestao-app:3200`: servico interno da Gestao, acessado pelo Apache por proxy reverso em `/gestao`.
- `wimifarma-pedidos-app:3300`: servico interno de Pedidos, acessado pelo Apache por proxy reverso em `/pedidos`.
- `wimifarma-tarefa-app:3500`: servico interno de Tarefa, acessado pelo Apache por proxy reverso em `/tarefa`.
- `wimifarma-xp-app:3600`: servico interno oficial do XP, acessado pelo Apache por proxy reverso em `/xp`.
- `wimifarma-codigos-app:3700`: servico interno oficial de Codigos, acessado pelo Apache por proxy reverso em `/codigos`.
- `/calendario` e subrotas respondem HTTP 410 desde 2026-10-28; nenhum servico ativo.
- `wimifarma-financeiro-app:3800`: servico interno oficial do Financeiro, acessado pelo Apache por proxy reverso em `/financeiro`.
- `wimifarma-notas-app:3970`: servico interno oficial do Bloco de notas/lembretes, acessado pelo Apache por proxy reverso em `/notas`.
- `wimifarma-usuarios-app:3900`: servico interno oficial de Usuarios, acessado pelo Apache por proxy reverso em `/usuarios`.
- `wimifarma-login-senha-app:3950`: servico interno oficial do Login / Senha, acessado pelo Apache por proxy reverso em `/login-senha`.
- `wimifarma-miauw-agent:3100`: servico interno do Miauby agente em modo sombra/corte controlado, acessado pelo Apache por proxy reverso em `/miauw/agent` e pelo alias canonico `/miauby/agent`.
- `wimifarma-miauw-whatsapp:3400`: servico interno do bridge WhatsApp do Miauby, acessado pelo Apache por proxy reverso em `/miauw/whatsapp` e pelo alias canonico `/miauby/whatsapp`.
- `wimifarma-miauby-db:5432`: Postgres sombra do Miauby interno; nao possui rota publica.
- `wimifarma-miauby-app:4100`: API sombra somente leitura do Miauby interno; nao possui rota publica.
- `wimifarma-evolution-api:8080`: Evolution API interna para envio de mensagens do bridge, em stack separada; bind externo apenas em `127.0.0.1:8080`.
- `127.0.0.1:3002`: porta local publicada pelo Compose.
- `127.0.0.1:13002`: tunel PuTTY usado em testes.
- `80/443`: publico via Nginx Proxy Manager.
- `81`: painel Nginx Proxy Manager observado no VPS.

## Regras que precisam ser preservadas

- Nao expor MySQL publicamente.
- Nao usar porta de tunel no proxy publico.
- Manter o Nginx Proxy Manager enviando `X-Forwarded-Proto: https` para o Apache.
- Manter a camada de normalizacao HTTPS no tema `wimifarma-cashback-theme`, porque a home depende do tema e pode continuar quebrada se algum arquivo runtime impedir o MU plugin de atuar.
- Quando aparecer home sem CSS/JS por mixed content, limpar ou mover `advanced-cache.php`, `cache/` e `speedycache-config/` antes de culpar tema ou proxy.
- Manter `site/.htaccess` redirecionando HTTP publico para HTTPS sem afetar `127.0.0.1:3002`.
- Manter a home como ponto central de entrada dos modulos internos: se uma rota protegida ou login legado de modulo for aberta sem sessao nem `WFHOME_SSO`, o navegador deve voltar para `/`. Em producao, garantir `WIMIFARMA_HOME_SSO_SECRET` ou `WP_AUTH_KEY` forte para que a home consiga entregar SSO aos modulos depois do login.
- Manter os aliases simples em `site/.htaccess`: `/pedido` redireciona para `/pedidos/` e `/tarefas` para `/tarefa/`; sem SSO, esses destinos tambem voltam para `/`.
- `site/home.php` deve responder com header `X-Served-By: wimifarma-static-home`; se esse header nao aparecer no VPS, o proxy/container provavelmente nao esta servindo esta versao.
- `https://wimifarma.com/home.php` nao pode retornar 404 depois do deploy; se retornar, o commit com `site/home.php` nao chegou ao destino publico ou o proxy aponta para outra copia.
- A home `/` e os modulos Node publicados por proxy devem manter headers de seguranca basicos nas respostas HTML e APIs: `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `Content-Security-Policy` e `Strict-Transport-Security` quando a requisicao publica for HTTPS.
- Manter `docker/php/Dockerfile` com `AllowOverride All` para que o Apache leia `site/.htaccess`.
- Manter o proxy Apache de `/cashback/` para `wimifarma-cashback-app:4000`; o Nginx Proxy Manager continua apontando somente para `wimifarma-com-web:80`. `site/cashback` preserva assets e helpers PHP ainda usados pelo Miauby, mas bloqueia PHP direto por HTTP via `.htaccess`; financeiro antigo dentro de Cashback fica arquivado em `site/_legacy-disabled/2026-05-29/cashback-financeiro-php/`.
- Manter o proxy Apache de `/cotacao/` para `wimifarma-cotacao-app:3000`; o Nginx Proxy Manager continua apontando somente para `wimifarma-com-web:80`.
- Manter o proxy Apache de `/gestao/` para `wimifarma-gestao-app:3200`; o Nginx Proxy Manager continua apontando somente para `wimifarma-com-web:80`.
- Manter o proxy Apache de `/pedidos/` para `wimifarma-pedidos-app:3300`; o Nginx Proxy Manager continua apontando somente para `wimifarma-com-web:80`.
- Pedidos e Gestao sao modulos separados. A rota antiga `/gestao/pedidos` e o endpoint antigo `/gestao/api/orders/badge` ficam somente como compatibilidade/redirecionamento para `/pedidos/` e `/pedidos/api/badge`.
- Manter o proxy Apache de `/tarefa/` para `wimifarma-tarefa-app:3500`; o Nginx Proxy Manager continua apontando somente para `wimifarma-com-web:80`. O PHP legado em `site/tarefa` nao deve voltar a ser fonte oficial sem rollback deliberado e fica bloqueado por `.htaccess` para acesso web direto.
- Manter o proxy Apache de `/xp/` para `wimifarma-xp-app:3600`; o Nginx Proxy Manager continua apontando somente para `wimifarma-com-web:80`. `site/xp` fica apenas como assets/uploads; o PHP antigo fica em `site/_legacy-disabled/2026-05-29/xp-php/`.
- Manter o proxy Apache de `/codigos/` para `wimifarma-codigos-app:3700`; o Nginx Proxy Manager continua apontando somente para `wimifarma-com-web:80`. `site/codigos` fica apenas como assets; o PHP antigo fica em `site/_legacy-disabled/2026-05-29/codigos-php/`.
- Nao reativar o proxy ou containers do Calendario; preservar dados conforme `docs/38-retirada-calendario.md`.
- Manter o proxy Apache de `/financeiro/` para `wimifarma-financeiro-app:3800`; o Nginx Proxy Manager continua apontando somente para `wimifarma-com-web:80`. O PHP legado em `site/financeiro` fica apenas como helper/assets e nao deve voltar a ser fonte oficial sem rollback deliberado; acesso web direto a PHP nessa pasta fica bloqueado por `.htaccess`.
- Manter o proxy Apache de `/notas/` para `wimifarma-notas-app:3970`; o Nginx Proxy Manager continua apontando somente para `wimifarma-com-web:80`. O modulo usa Postgres dedicado, importa o historico da Gestao uma vez e nao deve ser publicado direto fora do Apache.
- Manter o proxy Apache de `/usuarios/` para `wimifarma-usuarios-app:3900`; o Nginx Proxy Manager continua apontando somente para `wimifarma-com-web:80`. O modulo usa `wimifarma_core` e nao deve ser publicado direto fora do Apache.
- Manter o proxy Apache de `/miauw/agent/` para `wimifarma-miauw-agent:3100`; o Nginx Proxy Manager continua apontando somente para `wimifarma-com-web:80`.
- Manter o proxy Apache de `/miauw/whatsapp/` para `wimifarma-miauw-whatsapp:3400`; o Nginx Proxy Manager continua apontando somente para `wimifarma-com-web:80`, e o painel `/miauw/whatsapp/` deve mostrar apenas dados seguros.
- Manter os aliases Apache de `/miauby/agent/` e `/miauby/whatsapp/` para os mesmos servicos Node de `/miauw/agent/` e `/miauw/whatsapp/`; esses aliases sao o caminho canonico novo, mas nao removem as rotas legadas.
- Manter `/miauby/health` como alias Apache publico e enxuto para `/miauw/agent/health`; ele valida o agente Node sem redirecionar para `/miauw/health` e sem expor o `wimifarma-miauby-app` sombra.
- Manter `site/.htaccess` redirecionando `/miauby/` para `/miauw/` enquanto o chat interno ainda usa PHP/MySQL como motor oficial, preservando HTTPS quando a requisicao vier pelo proxy publico. Esse redirect e reversivel e nao altera dados.
- `wimifarma-miauby-db`, `wimifarma-miauby-migrator` e `wimifarma-miauby-app` sao apenas sombra de migracao do Miauby interno. Nao apontar proxy para eles e nao trocar `/miauw/` para Postgres antes de validacao de paridade.
- Manter a Evolution API fora do Nginx Proxy Manager por padrao; usar API interna `http://wimifarma-evolution-api:8080` e porta local `127.0.0.1:8080` apenas para operacao controlada.
- Manter `.env` local em cada ambiente.
- Manter a pasta oficial do VPS como `/home/ubuntu/projetos/wimifarma-com`; nao voltar a operar a partir de clones temporarios depois da consolidacao.
- Definir `COTACAO_POSTGRES_PASSWORD` e `COTACAO_SESSION_SECRET` no `.env` de cada ambiente antes de subir a Cotacao V2. `COTACAO_SESSION_COOKIE_SECURE` pode forcar `true`/`false`; vazio usa `auto` em producao e `false` em desenvolvimento para manter proxy HTTPS e testes locais compativeis.
- Definir `CORE_POSTGRES_PASSWORD` no `.env` de cada ambiente antes de usar o core de autenticacao em Postgres. Antes de subir apps com provider `core`, rodar o migrador `wimifarma-core-migrator` para sincronizar `wf_users`.
- Para Cashback, definir `CASHBACK_POSTGRES_PASSWORD` e `CASHBACK_SESSION_SECRET` no `.env` de cada ambiente. O app usa `core_users` como login unico; nao ha `CASHBACK_AUTH_PROVIDER`, `mysql2`, importador, espelho, logs ou fallback MySQL desde 2026-05-30. `CASHBACK_INTERNAL_TOKEN` pode reutilizar `MIAUW_GUARDIAN_TOKEN` para o Miauby consultar endpoints internos; sem token, `/cashback/internal/*` e `/cashback/api/internal/*` devem recusar. Desde 2026-06-11, Cashback tambem recebe `XP_POSTGRES_HOST`, `XP_POSTGRES_PORT`, `XP_POSTGRES_DB`, `XP_POSTGRES_USER` e `XP_POSTGRES_PASSWORD` para gerar +500 XP idempotente quando o operador usa cashback; se XP estiver indisponivel, a compra/resgate continua e registra aviso/auditoria. Rollback MySQL exige restaurar commit/imagem anterior e backup validado.
- Nao configurar `WIMI_PRINTER_PUBLIC_STATION_URL`, publicar agente, atalho ou estacao web. Desde 2026-07-25, o Cashback imprime apenas pelo dialogo local do navegador; confira o driver e a Bematech no computador que executa a operacao. O historico e a retirada segura estao em `docs/31-wimi-impressora.md`.
- A Cotacao usa `core_users` como login unico desde 2026-05-29; o servico nao recebe mais variaveis MySQL nem `COTACAO_AUTH_PROVIDER`. Para rollback desse corte, voltar o commit ou imagem anterior e rebuildar `wimifarma-cotacao-app`, nao apenas trocar `.env`. `COTACAO_CORE_AUTH_TIMEOUT_MS` controla o timeout do Postgres do core.
- Definir `GESTAO_POSTGRES_PASSWORD` e `GESTAO_SESSION_SECRET` no `.env` de cada ambiente antes de subir a Gestao Node/Postgres.
- A Gestao usa `core_users` como login unico; desde 2026-05-30 nao ha `GESTAO_AUTH_PROVIDER`, `GESTAO_AUTH_MYSQL_FALLBACK_ENABLED`, `GESTAO_CORE_AUTH_SHADOW_ENABLED`, `mysql2`, importador ou espelho `wf_logs` no app. Rollback MySQL exige restaurar commit/imagem anterior e backup/importacao validada, nao trocar `.env`.
- Definir `PEDIDOS_SESSION_SECRET` no `.env` de cada ambiente antes de subir Pedidos; se faltar, o servico usa fallback operacional, mas producao deve ter segredo proprio.
- `PEDIDOS_INTERNAL_TOKEN` pode reutilizar `MIAUW_GUARDIAN_TOKEN`, `MIAUW_AGENT_INTERNAL_TOKEN` ou `MIAUW_WHATSAPP_INTERNAL_TOKEN` para expor `GET /pedidos/api/internal/arrival-summary` e `POST /pedidos/api/internal/confirm-arrival` ao Miauby WhatsApp. Sem token, esses endpoints recusam e a rotina n8n de chegada de pedidos nao executa baixa.
- Pedidos usa `core_users` como login unico. O servico nao recebe mais `PEDIDOS_AUTH_PROVIDER`, `PEDIDOS_AUTH_MYSQL_FALLBACK_ENABLED`, `PEDIDOS_CORE_AUTH_SHADOW_ENABLED` nem variaveis `MYSQL_*`; opcionalmente ajustar apenas `PEDIDOS_CORE_AUTH_TIMEOUT_MS` para timeout do Postgres core. Rollback MySQL exigiria reintroduzir codigo/config em nova mudanca controlada.
- Definir `TAREFA_POSTGRES_PASSWORD` e `TAREFA_SESSION_SECRET` no `.env` de cada ambiente antes de subir Tarefa; se faltar, o servico usa fallback operacional, mas producao deve ter segredo proprio.
- Tarefa usa `core_users` como login unico e `wimifarma_tarefa` como fonte oficial. Desde 2026-05-30 nao ha `TAREFA_AUTH_PROVIDER`, `TAREFA_CORE_AUTH_SHADOW_ENABLED`, flags `TAREFA_LEGACY_MYSQL_*`, importador, espelho, fallback `wf_users` ou dependencia `mysql2`; `/tarefa/health` deve indicar `auth.provider=core` e `storage.provider=postgres`. Rollback MySQL exige restaurar versao anterior e backup validado.
- Para lembretes Miauby de Tarefa, manter `TAREFA_MIAUW_WHATSAPP_TIMEOUT_MS=25000` ou maior que o tempo normal do anti-flood/provider, e `TAREFA_REMINDER_IN_FLIGHT_GRACE_MINUTES=15` para impedir reprocessamento de tentativa em andamento. O bridge bloqueia repeticao do mesmo `reminder_id`/`dedupe_key`.
- `TAREFA_INTERNAL_TOKEN` libera endpoints internos do Tarefa para Miauby/WhatsApp e outros fluxos tokenizados; pode reaproveitar `MIAUW_GUARDIAN_TOKEN`, `MIAUW_AGENT_INTERNAL_TOKEN` ou `MIAUW_WHATSAPP_INTERNAL_TOKEN` se o ambiente ja usa um desses segredos.
- Para XP, definir `XP_POSTGRES_PASSWORD` e `XP_SESSION_SECRET` no `.env` de cada ambiente. O login usa somente `core_users`. Desde 2026-05-30 nao ha `XP_AUTH_PROVIDER`, flags `XP_LEGACY_MYSQL_*`, importador, espelho, logs, fallback `wf_users` ou dependencia `mysql2`; rollback MySQL exige restaurar versao anterior e backup validado.
- Para Codigos, definir `CODIGOS_POSTGRES_PASSWORD` e `CODIGOS_SESSION_SECRET` no `.env` de cada ambiente. O login usa somente `core_users`. `CODIGOS_INTERNAL_TOKEN` pode reutilizar `MIAUW_GUARDIAN_TOKEN` para o Miauby consultar `/codigos/api/internal/summary` e `/codigos/api/internal/search` direto no Postgres; sem token, essas rotas recusam. Desde 2026-05-30 nao ha `CODIGOS_AUTH_PROVIDER`, flags `CODIGOS_LEGACY_MYSQL_*`, importador, espelho, logs, fallback `wf_users` ou dependencia `mysql2`; rollback MySQL exige restaurar versao anterior e backup validado.
- Variaveis antigas `CALENDARIO_*` podem permanecer no `.env` para recuperacao, mas nao sao mais consumidas pelo Compose; preservar chaves e dados.
- Para Financeiro, definir `FINANCEIRO_POSTGRES_PASSWORD`, `FINANCEIRO_SESSION_SECRET` e, quando necessario, `FINANCEIRO_REOPEN_PASSWORD` no `.env` de cada ambiente. O login usa somente `core_users`; rollback MySQL exige restaurar versao/imagem anterior e backup validado. `FINANCEIRO_INTERNAL_TOKEN` pode reutilizar `MIAUW_GUARDIAN_TOKEN` para o Miauby/WhatsApp gravar por endpoints internos Node/Postgres; sem token, `/financeiro/api/internal/*` e `/financeiro/internal/*` devem recusar.
- Para Bloco de notas/lembretes, definir `NOTAS_POSTGRES_PASSWORD`, `NOTAS_SESSION_SECRET` e `NOTAS_INTERNAL_TOKEN` no `.env` de cada ambiente. O login usa `core_users`/`WFHOME_SSO`, permissao individual `notas` e Postgres `wimifarma_notas`; `NOTAS_INTERNAL_TOKEN` pode reutilizar `MIAUW_GUARDIAN_TOKEN` para o Miauby consultar `/notas/api/internal/summary`, que retorna apenas contagens/metadados e nunca texto completo das notas.
- Para Usuarios, definir `USUARIOS_SESSION_SECRET` no `.env` de cada ambiente e, se possivel, `USUARIOS_PASSWORD_VAULT_KEY` para o cofre administrativo de senhas redefinidas pelo ADM. O app usa `CORE_POSTGRES_PASSWORD` para gravar `core_users`, `core_user_module_permissions`, `core_user_xp_links`, `core_user_admin_passwords`, `core_user_whatsapp_links`, `core_user_audit_events` e `usuarios_sessions`, e usa `XP_POSTGRES_PASSWORD` para listar funcionarios do XP no vinculo. Para vincular WhatsApp, configurar `USUARIOS_MIAUW_WHATSAPP_INTERNAL_BASE_URL`, `USUARIOS_MIAUW_WHATSAPP_INTERNAL_TOKEN` e, opcionalmente, `USUARIOS_INTERNAL_HTTP_TIMEOUT_MS`; quando o token especifico estiver vazio, o app tenta reutilizar `MIAUW_WHATSAPP_INTERNAL_TOKEN`, `MIAUW_GUARDIAN_TOKEN` ou `MIAUW_AGENT_INTERNAL_TOKEN`.
- Para Login / Senha, definir `LOGIN_SENHA_POSTGRES_PASSWORD`, `LOGIN_SENHA_SESSION_SECRET` e `LOGIN_SENHA_VAULT_KEY` no `.env` de cada ambiente. O app usa `CORE_POSTGRES_PASSWORD` para revalidar `core_users`/permissao `login_senha` e `POSTGRES_*` para gravar `login_senha_entries`, `login_senha_audit_events` e `login_senha_sessions`. A chave `LOGIN_SENHA_VAULT_KEY` deve ser longa, unica e preservada em backup operacional; trocar a chave sem migracao impede descriptografar senhas antigas.
- Para comandos da Gestao pelo Miauby, manter `GESTAO_INTERNAL_TOKEN` preenchido nos servicos web e Gestao, ou usar `MIAUW_GUARDIAN_TOKEN` como fallback; o PHP chama `GESTAO_INTERNAL_BASE_URL` internamente e a Gestao rejeita `/gestao/api/internal/...` sem token.
- Para backup/restore da Cotacao V2, manter `COTACAO_BACKUP_DIR=/app/backups` e o volume `./cotacao-data/backups:/app/backups`.
- Para Google Sheets, configurar `GOOGLE_SHEETS_SPREADSHEET_ID`, `GOOGLE_SHEETS_RANGE` e credencial em `GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON` ou `GOOGLE_SHEETS_SERVICE_ACCOUNT_FILE`.
- A senha operacional para excluir tabelas inteiras em Codigos e `wimifarma` por padrao e pode ser trocada por `CODIGOS_GROUP_DELETE_PASSWORD` no `.env` de cada ambiente.
- Para o Miauby agente sombra, definir `MIAUW_AGENT_INTERNAL_TOKEN` ou manter `MIAUW_GUARDIAN_TOKEN` como fallback; o endpoint publico de health nao exige token, mas `run` e `stream` internos exigem.
- Para o Miauby interno sombra, definir `MIAUBY_POSTGRES_PASSWORD` no `.env`, manter `wimifarma-com-db` e `wimifarma-miauby-db` ativos, e rodar `sh scripts/miauby-shadow-migrate.sh migrate` seguido de `sh scripts/miauby-shadow-migrate.sh validate`. O script constroi e executa um `wimifarma-miauby-migrator` descartavel com `--no-deps`, mantendo o runtime `wimifarma-miauby-app` sem credenciais/conexao MySQL. Definir `MIAUBY_INTERNAL_TOKEN` ou garantir `MIAUW_GUARDIAN_TOKEN`/`MIAUW_AGENT_INTERNAL_TOKEN` para `wimifarma-miauby-app` validar `/miauby/api/internal/status`, `/miauby/api/internal/parity`, `/miauby/api/internal/readiness` e `/miauby/api/internal/context`. Esse fluxo so cria/copia dados sanitizados e grava o resultado de paridade em `miauby_migration_runs`; nao altera chat, widget, treino, diagnostico ou engine oficial. Para acelerar a validacao sem expor segredo, rodar `sh scripts/miauby-shadow-smoke.sh 20 3` no VPS apos rebuild.
- Para a Etapa 7A do Miauby, escrita real em Postgres fica restrita a conversa/mensagem e exige dupla trava: `MIAUBY_WRITES_ENABLED=true` no `wimifarma-miauby-app` mais `MIAUBY_WRITE_ADAPTER_REAL_MESSAGE_ENABLED=true` e/ou `MIAUBY_WRITE_ADAPTER_REAL_CONVERSATION_ENABLED=true`. O PHP so chama essa escrita se `MIAUBY_WRITE_ADAPTER_INTERNAL_URL` apontar para `http://wimifarma-miauby-app:4100/miauby/api/internal/write-adapter/commit`; o default seguro continua `/dry-run`. Rollback imediato: `MIAUBY_WRITES_ENABLED=false`, flags especificas `false` e URL de volta para `/dry-run`.
- Para o Miauby WhatsApp, definir `MIAUW_WHATSAPP_POSTGRES_PASSWORD`, `MIAUW_WHATSAPP_WEBHOOK_TOKEN`, `MIAUW_WHATSAPP_ENCRYPTION_KEY`, `MIAUW_WHATSAPP_ALLOWED_SENDERS`, `MIAUW_WHATSAPP_PROVIDER` e o SSO da Home antes de usar webhook real. Com `MIAUW_WHATSAPP_PROVIDER=evolution`, preencher `EVOLUTION_API_BASE_URL`, `EVOLUTION_API_KEY` e `EVOLUTION_API_INSTANCE`. Com `MIAUW_WHATSAPP_PROVIDER=meta`, preencher `META_WHATSAPP_ACCESS_TOKEN`, `META_WHATSAPP_PHONE_NUMBER_ID`, `META_WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `META_WHATSAPP_APP_SECRET` e, se necessario, `META_WHATSAPP_GRAPH_API_VERSION`. O default versionado continua `MIAUW_WHATSAPP_ENABLED=false`; no VPS, a ativacao pode ser feita por `.env` e validada em `/miauw/whatsapp/health`, com acesso ao painel pela Home, e com token interno em `POST /miauw/whatsapp/internal/evolution-status` quando o provider for Evolution.
- Para n8n no Miauby WhatsApp, preencher `MIAUW_WHATSAPP_N8N_ENABLED=true`, `MIAUW_WHATSAPP_N8N_BASE_URL`, `MIAUW_WHATSAPP_N8N_WEBHOOK_BASE_URL` e `MIAUW_WHATSAPP_N8N_WEBHOOK_SECRET` quando a stack estiver pronta. Na stack `ops/n8n`, manter `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`, porque os workflows versionados leem `$env.WIMIFARMA_INTERNAL_BASE_URL` e `$env.MIAUW_GUARDIAN_TOKEN` para chamar endpoints internos sem gravar segredo no JSON. A rotina `Chegada de pedidos` usa `MIAUW_WHATSAPP_PEDIDOS_INTERNAL_BASE_URL` para consultar Pedidos, e o toggle de ativar/desativar fica no painel `/miauw/whatsapp/`.
- Para sincronizar Miauby WhatsApp com o Miauby interno, manter `MIAUW_WHATSAPP_CONTEXT_URL` apontando para `http://wimifarma-com-web/miauw/agent-context.php` e garantir que `MIAUW_AGENT_INTERNAL_TOKEN` ou `MIAUW_GUARDIAN_TOKEN` esteja presente tambem no web/PHP e no bridge. Esse endpoint entrega treino/perfil/tools para o core, nao segredo nem escrita direta.
- Para confirmar acoes por WhatsApp, manter `MIAUW_WHATSAPP_ACTIONS_URL=http://wimifarma-com-web/miauw/agent-actions.php`. O Git deixa `MIAUW_WHATSAPP_CONFIRMED_ACTIONS_ENABLED=false`; em producao, ligar apenas com allowlist revisada, `MIAUW_WHATSAPP_CONFIRMED_ACTIONS_ALLOWLIST` curta e `MIAUW_WHATSAPP_ACTOR_USER_ID` apontando para um usuario interno de auditoria.
- Para a Evolution API no VPS, copiar `ops/evolution/docker-compose.yml` e `ops/evolution/.env.example` para `/home/ubuntu/projetos/wimifarma-evolution-api`, gerar segredos reais no `.env` local, subir com `docker compose up -d` e apontar o `.env` principal para `EVOLUTION_API_BASE_URL=http://wimifarma-evolution-api:8080`. Se precisar de interface de operacao, usar `http://127.0.0.1:8080/manager` por acesso local/tunel; nao subir container manager separado.
- Para comparar o PHP com o Miauby agente sombra em envios reais, ligar `MIAUW_AGENT_SHADOW_ON_SEND=true`; manter `false` por padrao para nao adicionar latencia no chat operacional.
- Para corte acelerado do Miauby, definir `MIAUW_ENGINE=node_shadow` ou `MIAUW_ENGINE=node`, `MIAUW_AGENT_ENGINE_ALLOWED_USERS=adm`, `MIAUW_MAINTENANCE_MODE=true` e `MIAUW_MAINTENANCE_ALLOWED_USERS=adm`. Rollback: `MIAUW_ENGINE=php` e reiniciar `wimifarma-com-web`.
- Para audio do Miauby, manter `MIAUW_OPENAI_API_KEY` somente no `.env`, usar `MIAUW_AUDIO_ENABLED=true` e `MIAUW_TRANSCRIPTION_MODEL=gpt-4o-transcribe`. O botao depende de HTTPS/navegador com microfone e o PHP transcreve o audio temporario sem expor chave no browser; `MIAUW_REALTIME_MODEL`/`MIAUW_REALTIME_VOICE` ficam reservados para evolucao futura de playback/voz.
- Antes de deploy, fazer commit e push da alteracao. Por regra operacional atual, toda alteracao de arquivo deve ser commitada, enviada ao GitHub e publicada no VPS quando houver deploy aplicavel, salvo pedido explicito para nao publicar ou bloqueio tecnico relatado.
- Depois de deploy, rodar `docker compose ps`, logs dos servicos alterados e validar healths aplicaveis, como `http://127.0.0.1:3002/cashback/health`, `http://127.0.0.1:3002/cashback/login.php`, `http://127.0.0.1:3002/cotacao/health`, `http://127.0.0.1:3002/gestao/health`, `http://127.0.0.1:3002/pedidos/health`, `http://127.0.0.1:3002/pedidos/api/badge`, `http://127.0.0.1:3002/tarefa/health`, `http://127.0.0.1:3002/tarefa/badge.php`, `http://127.0.0.1:3002/xp/health`, `http://127.0.0.1:3002/codigos/health`, `http://127.0.0.1:3002/financeiro/health`, `http://127.0.0.1:3002/notas/health`, `http://127.0.0.1:3002/usuarios/health` e `http://127.0.0.1:3002/financeiro/login.php`.
- Quando o Codex estiver conduzindo o deploy, ele deve executar os comandos no VPS e informar comandos/validacoes realizados, sem precisar orientar o usuario a abrir PuTTY.

## Decisoes tecnicas ja tomadas

- Deploy deve ser rastreavel por Git quando o VPS estiver preparado.
- DNS deve ser gerenciado na GoDaddy.
- Nginx Proxy Manager deve concentrar SSL e dominios.
- O Compose atual publica web apenas em `127.0.0.1:3002`.
- O redirect HTTP -> HTTPS tambem fica protegido por `.htaccess` para cobrir casos em que o Force SSL do proxy nao aplicar como esperado.
- A raiz `/` e roteada para `site/home.php`, uma Home em PHP com CSS embutido, para evitar que cache/plugin/tema antigo quebre a primeira tela publica durante a migracao.
- O Apache habilita `AllowOverride All` na raiz do site para aplicar as regras da Home e os bloqueios do `.htaccess`.
- O tema `wimifarma-cashback-theme` tambem normaliza URLs publicas para HTTPS, gera assets da home com helper proprio e usa buffer de saida no frontend publico como segunda camada contra mixed content.
- A Cotacao V2 roda em Node.js: Apache faz proxy de `/cotacao/` para Node, Node usa Postgres para dados vivos e Redis para sessoes/presenca.
- O core de autenticacao em Postgres usa `wimifarma-core-db` para `core_users`, `core_audit_logs` e `core_login_rate_limits`, e `wimifarma-core-migrator` sincroniza `wf_users`. Cotacao, Gestao, Pedidos, Tarefa, Cashback e Financeiro usam core sem fallback MySQL; Miauby PHP usa core por padrao, com fallback MySQL apenas como rollback opt-in onde existir.
- Cashback roda em Node.js: Apache faz proxy de `/cashback/` para Node, Node usa Postgres para clientes, atendentes, compras, creditos, resgates, mensagens, auditoria e sessoes; MySQL nao existe no codigo/dependencias do app desde 2026-05-30.
- A Gestao roda em Node.js: Apache faz proxy de `/gestao/` para Node, Node usa Postgres para contas, pagamentos, auditoria e sessoes, e nao abre conexao MySQL em runtime.
- Tarefa roda em Node.js: Apache faz proxy de `/tarefa/` para Node, Node usa Postgres para tarefas, auditoria e sessoes, e usa `core_users` como login unico. O app nao recebe MySQL no runtime normal.
- XP roda em Node.js: Apache faz proxy de `/xp/` para Node, Node usa Postgres para funcionarios, vendas, configuracoes, auditoria e sessoes. MySQL `wf_xp_*` fica apenas como referencia historica/backup; o app atual nao possui caminho MySQL de runtime.
- Codigos roda em Node.js: Apache faz proxy de `/codigos/` para Node, Node usa Postgres para itens, blocos EAN, auditoria e sessoes. O app nao recebe MySQL no runtime normal.
- Financeiro roda em Node.js: Apache faz proxy de `/financeiro/` para Node, Node usa Postgres para fechamentos, lancamentos, auditoria, idempotencia interna e sessoes; desde 2026-05-30 nao ha caminho runtime de MySQL, e rollback exige restaurar versao/imagem anterior com backup validado.
- Bloco de notas/lembretes roda em Node.js: Apache faz proxy de `/notas/` para Node, Node usa Postgres dedicado para notas, ordem manual, auditoria e sessoes, e usa `core_users` como login unico. A Gestao preserva a tabela antiga apenas para importacao historica.
- Usuarios roda em Node.js: Apache faz proxy de `/usuarios/` para Node, Node usa Postgres core para usuarios, permissoes, vinculo XP, vinculos seguros de WhatsApp, auditoria e sessoes, consulta o Postgres do XP apenas para listar funcionarios ativos e chama Miauby WhatsApp por endpoint interno tokenizado para allowlist por usuario.
- Calendario foi retirado em 2026-10-28; o Apache encerra suas rotas com HTTP 410.
- Login / Senha roda em Node.js: Apache faz proxy de `/login-senha/` para Node, Node usa Postgres dedicado para o cofre, revalida usuario/permissao no core e nao deve ser publicado direto fora do Apache.
- Backups manuais da tela da Cotacao V2 ficam em `cotacao-data/backups`. O timer `wimifarma-cotacao-backup.timer` gera diariamente um dump Postgres customizado em `cotacao-data/automatic-backups`, valida com `pg_restore --list`, grava SHA-256 e retem 30 dias. Ambos ficam fora do Git; ainda e necessaria uma copia externa/off-host.
- A Fase 7/8/9/10/11/12/13/14/15/16/17/18/19 do Miauby adiciona `wimifarma-miauw-agent`, o adaptador PHP sombra, o corte por `MIAUW_ENGINE`, o contrato versionado de personalidade, contratos de tools enviados do PHP ao Node, ponte PHP de tools, roteador de estilo/memoria aprovada, treinador, perfis de voz e audio por transcricao confirmada. O deploy de mudancas no servico deve rebuildar `wimifarma-miauw-agent` e `wimifarma-com-web`; mudancas so no adaptador PHP podem rebuildar apenas `wimifarma-com-web`.
- O bridge WhatsApp do Miauby adiciona `wimifarma-miauw-whatsapp` e `wimifarma-miauw-whatsapp-db`. Deploys desse canal devem rebuildar o bridge, garantir o Postgres dedicado e rebuildar `wimifarma-com-web` quando houver mudanca no proxy Apache.
- A migracao sombra do Miauby interno adiciona `wimifarma-miauby-db`, `wimifarma-miauby-migrator` e `wimifarma-miauby-app`. Deploys dessa fase devem subir o banco, rodar o migrador descartavel, validar contagens/checksums e paridade interna tokenizada. Desde 2026-06-02, o runtime `wimifarma-miauby-app` usa somente Postgres e snapshot do ultimo `validate`; MySQL fica restrito ao migrador manual. Desde 2026-05-31, o corte canonico seguro publica apenas aliases `/miauby/`, `/miauby/agent/` e `/miauby/whatsapp/`; o app sombra `wimifarma-miauby-app` continua sem proxy publico.
- Quando o WhatsApp depender de `site/miauw/agent-context.php`, `site/miauw/agent-memory.php`, `site/miauw/agent-actions.php` ou da ponte `POST /miauw/whatsapp/internal/memory`, deploy deve rebuildar `wimifarma-com-web` junto do bridge para contexto, memoria e confirmacoes ficarem na mesma versao do codigo TypeScript. A memoria curta principal fica no Postgres do bridge; MySQL e endpoint PHP sao fallback de compatibilidade.

## Riscos ao alterar

- Antes de atualizar o checkout no VPS, executar `umask 022`; isolar `umask 077` em subshell exclusivo dos backups. Em 2026-10-28, a mascara privada herdada pelo Git deixou 34 fontes alteradas com permissoes restritas, incluindo `site/home.php` em `0600`. O Apache nao conseguia ler a Home e devolvia erro fatal mesmo com HTTP 200. A recuperacao restaurou somente os arquivos versionados daquele deploy para `0644` ou `0755`, conforme o modo Git, preservando segredos, backups e bancos. Validar GET publico com formulario de login e leitura como `www-data`, alem dos healths; comandos em `docs/05-comandos.md`.
- Fazer `git clone` por cima da pasta atual pode apagar volume/dados locais.
- Mover ou apagar uma pasta que ainda esteja montada por container ativo pode tirar o site do ar. Conferir mounts com `docker inspect` antes de arquivar.
- Arquivar uma pasta sem preservar `.env`, `mysql/`, `cotacao-data/` ou `config.local.php` pode perder configuracao ou dados locais unicos.
- Se o MySQL do VPS entrar em restart com `Failed to find valid data directory`, nao recriar volume vazio. Conferir se existe `ibdata1` no `mysql/` oficial e procurar copias preservadas antes de qualquer acao.
- Trocar nomes de container quebra proxy.
- Remover o proxy Apache de `/cotacao/` derruba a Cotacao oficial, porque nao existe mais fallback PHP legado.
- Remover o proxy Apache de `/gestao/` derruba a Gestao oficial; o legado `site/gestao` foi arquivado em `site/_legacy-disabled/2026-05-29/gestao` e nao e fallback operacional.
- Remover o proxy Apache de `/codigos/` derruba Codigos oficial; o PHP antigo esta arquivado e `site/codigos` guarda apenas assets.
- Remover o proxy Apache de `/miauw/agent/` nao derruba o chat PHP atual quando `MIAUW_ENGINE=php`, mas impede validar o agente Node do Miauby e quebra o motor `node`.
- Trocar DNS antes do app estar saudavel derruba o site.
- Ativar SSL forcado antes do certificado funcionar bloqueia acesso.
- Uma regra de HTTPS sem considerar `X-Forwarded-Proto` pode criar loop infinito atras do proxy.
- Se `AllowOverride` ficar desativado, o `.htaccess` sera ignorado e `http://wimifarma.com` podera continuar respondendo 200.
- Remover o MU plugin de HTTPS publico pode permitir que plugins antigos voltem a emitir assets inseguros.
- Remover a normalizacao HTTPS do tema pode quebrar a home mesmo que outras rotas continuem funcionando.
- Se `X-Served-By: wimifarma-static-home` nao aparecer na rota `/`, nao investigar CSS primeiro; validar `git log`, rebuild do container e destino do Nginx Proxy Manager.
- Apagar `cotacao-data/` remove dados da Cotacao V2. Fazer backup antes de qualquer limpeza ou troca de volume.
- Apagar `core-data/` remove a autenticacao/auditoria compartilhada em Postgres. Cotacao, Gestao, Pedidos, Cashback, Miauby PHP e os modulos Node com auth core param de autenticar; rollback MySQL so existe onde ainda estiver documentado e nao cobre mais Gestao.
- Apagar `cashback-data/` remove clientes, compras, creditos, resgates, mensagens, auditoria e sessoes oficiais do Cashback Node/Postgres. Fazer backup antes de qualquer limpeza ou troca de volume; `wf_*` no MySQL e apenas referencia historica, e nao recebe espelho do app atual.
- Apagar `gestao-data/` remove contas, itens, pagamentos, auditoria e sessoes da Gestao. Fazer backup antes de qualquer limpeza ou troca de volume.
- Apagar `tarefa-data/` remove tarefas, auditoria e sessoes do Tarefa Node/Postgres. Fazer backup antes de qualquer limpeza ou troca de volume.
- Apagar `xp-data/` remove funcionarios, vendas, configuracoes, auditoria e sessoes oficiais do XP Node/Postgres. Fazer backup antes de qualquer limpeza ou troca de volume.
- Apagar `codigos-data/` remove itens, blocos, auditoria e sessoes oficiais de Codigos Node/Postgres. Fazer backup antes de qualquer limpeza ou troca de volume.
- Apagar `calendario-data/` remove anos, paletas, notas por dia, auditoria e sessoes oficiais do Calendario Node/Postgres. Fazer backup antes de qualquer limpeza ou troca de volume.
- Apagar `financeiro-data/` remove a fonte oficial atual do Financeiro em Postgres. Fazer backup antes de qualquer limpeza; MySQL `financeiro_*` e apenas referencia historica/backup.
- Apagar `notas-data/` remove notas, ordem manual, auditoria e sessoes oficiais do Bloco de notas/lembretes. Fazer backup antes de qualquer limpeza; `gestao_notepad_notes` e apenas referencia historica importada.
- Apagar `login-senha-data/` remove o cofre Login / Senha e sua auditoria. Fazer backup antes de qualquer limpeza e preservar `LOGIN_SENHA_VAULT_KEY` junto do plano de recuperacao.
- Apagar `miauby-data/` remove a copia sombra do Miauby interno e os checksums de migracao. Isso nao derruba `/miauw/`, mas perde a base de paridade da migracao sombra.
- Configurar credencial Google Sheets errada pode fazer import/export falhar ou atingir a planilha errada. Validar sempre com `/cotacao/api/google-sheets/status`.

## Pendencias

- Consolidar o VPS para operar somente em `/home/ubuntu/projetos/wimifarma-com` e arquivar copias antigas depois de auditoria de mounts/dados.
- Confirmar propagacao DNS definitiva nos principais resolvedores.
- Validar certificado Let's Encrypt para `wimifarma.com` e `www.wimifarma.com` apos cada mudanca de proxy.
- Validar se o HTML publico gera assets com `https://`.
- Remover caches runtime antigos do VPS para uma pasta de quarentena depois de backup/validacao.
- Criar rotina de rollback.
- Replicar os dumps automaticos de `cotacao-data/automatic-backups` para um destino externo/off-host e testar restauracao periodica fora do banco ativo.
- Criar rotina agendada e externa de backup para `gestao-data/postgres` antes de uso amplo da Gestao administrativa.
- Criar checklist de corte progressivo por tool para liberar usuarios alem de `adm` depois dos evals e traces reais.

## Evolucao futura

- Criar script de deploy.
- Criar backup automatico antes de `docker compose up -d --build`.
- Separar Compose local/producao se as configuracoes divergirem.
- Adicionar monitoramento de uptime e validade SSL.

## Entrega - 2026-08-10

- App interno `wimifarma-entrega-app:3980`; rota `/entrega/` pelo Apache.
- Banco `wimifarma-entrega-db:5432`, sem porta publicada, volume `./entrega-data/postgres` ignorado pelo Git.
- Variaveis: `ENTREGA_POSTGRES_PASSWORD`, `ENTREGA_SESSION_SECRET`, `CORE_POSTGRES_*`, `XP_POSTGRES_*` e `WIMIFARMA_HOME_SSO_INTERNAL_URL`.
- O app depende de `wimifarma-xp-db` para premiar/estornar os 400 XP, mas indisponibilidade do XP nao pode desfazer uma entrega ja confirmada.
- Subir banco e app antes de reconstruir `wimifarma-com-web`, pois o proxy resolve o hostname do app na inicializacao.

## Comissao - 2026-08-11

- App interno `wimifarma-comissao-app:3990`; rota `/comissao/` pelo Apache.
- Banco `wimifarma-comissao-db:5432`, sem porta publicada, volume `./comissao-data/postgres` ignorado pelo Git.
- Variaveis: `COMISSAO_POSTGRES_PASSWORD`, `COMISSAO_SESSION_SECRET`, `CORE_POSTGRES_*`, `XP_POSTGRES_*` e `WIMIFARMA_HOME_SSO_INTERNAL_URL`.
- Falha do XP nao desfaz utilizacao/comissao confirmada; o health aponta divergencias para conferencia.
- Na inicializacao, o app aguarda banco local e core por ate 30 tentativas de um segundo; falha persistente encerra o processo para o Docker reiniciar e sinalizar o problema.
- Subir banco/app antes de reconstruir o web para o proxy resolver o hostname.

## Backup completo - 2026-09-01

- `scripts/database-backup.sh` gera uma execucao atomica para os 15 bancos Postgres e para todas as bases do MySQL, sem publicar portas nem expor senhas no log.
- O destino padrao e `/home/ubuntu/projetos/_backups-wimifarma/automatic/run-<UTC>`, fora do repositorio, com diretorios `0700`, arquivos `0600`, lock de concorrencia e retencao local de 30 dias.
- Cada dump Postgres usa formato custom e e validado com `pg_restore --list`; o MySQL usa `--single-transaction`, gzip e validacao de estrutura. `SHA256SUMS` e conferido antes da publicacao atomica da pasta.
- `WIMIFARMA_BACKUP_REMOTE` habilita copia externa por `rclone copy --checksum --immutable`. Sem essa variavel, o resultado e somente local e nao protege contra perda total do VPS.
- `ops/systemd/wimifarma-database-backup.timer` agenda a rotina diariamente as 02:15 em `America/Sao_Paulo`, com persistencia e atraso aleatorio.
- Antes de desativar `wimifarma-cotacao-backup.timer`, executar e validar manualmente o novo servico no VPS. O timer antigo permanece como seguranca ate essa verificacao real.
- A instalacao no VPS, firewall de gerenciamento e replica externa continuam pendentes enquanto o acesso SSH autorizado desta maquina estiver indisponivel.
