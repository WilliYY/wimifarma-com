# 36 - Memoria conversacional estruturada do Miauby

## Objetivo

Miauby Interno e Miauby WhatsApp compartilham memoria curta de sessao e memoria persistente estruturada para continuar uma conversa sem reenviar todo o historico ao modelo. Depois da ativacao inicial, frases como `qual e da Maria?`, `o segundo`, `cancela ela`, `sim`, `e amitriptilina` e `agora 42` podem aproveitar o contexto valido da mesma identidade. O Interno preserva a compatibilidade de comandos explicitos sem a palavra `Miauby`; no WhatsApp, comandos digitados continuam exigindo o prefixo para iniciar uma conversa, exceto a consulta deterministica e somente de leitura das Encomendas da Cotacao, que ainda revalida contato e permissao. Saudacoes como `oi Miauby`, `ola Miauby`, `bom dia Miauby`, `boa tarde Miauby` e `boa noite Miauby` continuam validas.

Essa memoria auxilia a interpretacao. Ela nao substitui o banco do modulo, nao concede permissoes, nao executa escrita e nao torna `apps/miauby` dono do Miauby Interno.

## Donos e integracao

- `apps/miauw-agent/src/conversation-memory.ts` e o redutor deterministico e sem efeitos colaterais.
- `POST /miauw/agent/conversation/resolve` interpreta mensagem + estado; `POST /miauw/agent/conversation/effect` aplica efeitos estruturados devolvidos por um executor.
- `apps/miauw-whatsapp/src/conversation-state-store.ts` e o dono da persistencia e reutiliza `miauw_whatsapp_conversation_states` com `state_key='structured_conversation'` para a sessao e `state_key='persistent_user_context'` para o resumo duravel.
- O Interno continua em `site/miauw/api.php`; ele usa a ponte interna tokenizada do WhatsApp para ler e transicionar o mesmo contrato persistente.
- Confirmacoes, permissoes, validacoes, idempotencia e escritas continuam nos executores PHP/Node ja existentes.
- `apps/miauby` permanece migracao sombra e nao participa deste fluxo como fonte oficial.

Nao ha tabela nem migracao nova. Cada usuario possui no maximo uma linha persistente por canal, sem historico integral de mensagens. `miauw_memorias` e `miauby_memories` nao participam deste fluxo.

## Contrato do estado

O payload curto de sessao possui `active`, `channel`, `userId`, `conversationId`, `sessionId`, `currentTopic`, `lastIntent`, `lastFilters`, `recentEntities`, `lastCreatedEntity`, `pendingAction`, `pendingSelection`, `pendingQuestion`, `lastInteractionAt`, `expiresAt`, `version` e `revision`.

O payload persistente e uma projecao permitida por lista fechada: `channel`, `userId`, `currentTopic`, `lastIntent`, `lastFilters`, `recentEntities`, `lastCreatedEntity`, `updatedAt`, `expiresAt` e `version`. Ele nunca possui `conversationId`, `sessionId`, mensagem integral, `pendingAction`, `pendingSelection` ou `pendingQuestion`. Portanto uma nova sessao pode lembrar assunto, filtros e referencias, mas nunca herda um `sim/nao`, uma escolha ou uma acao pronta para executar.

`recentEntities` guarda identificadores reais e metadados limitados. A frase original de `consultar_encomendas` e preservada para que produto, cliente, telefone, contexto e status nao sejam perdidos no roteamento. Ao responder sobre uma Encomenda selecionada, o canal consulta novamente a Cotacao pelo `row_id` UUID validado, antes de aplicar o limite da lista e incluindo o historico real quando necessario; texto memorizado nunca e considerado estado atual do modulo.

## Prioridade e referencias

1. Confirmacao ou recusa de `pendingAction` valido.
2. Intencao nova explicita, que troca o topico anterior e limpa perguntas/selecoes superadas.
3. Selecao valida em `pendingSelection` ou resposta de `pendingQuestion` quando nao ha uma nova intencao explicita.
4. Referencia a entidade recente ou a ultima entidade escolhida.
5. Continuacao segura do topico, como `e amitriptilina` no Falteiro ou `agora 42` no Cashback rapido.
6. Conversa ativa sem inferencia destrutiva.

Numeros isolados e ordinais so selecionam dentro de uma lista recente valida. Sao aceitos numero, `primeiro`, `segundo`, `terceiro`, `ultimo`, `o de cima`, `o de baixo`, conteudo unico como `Maria` e referencias como `esse`, `essa`, `ele`, `ela`, `dele` e `dela`. Se `cancela ela` puder apontar para mais de uma entidade, o estado cria `pendingSelection` e pergunta qual delas; somente a escolha inequivoca cria `pendingAction`. Ambiguidade nao autoriza escrita.

Confirmacoes e recusas so valem quando ha uma acao pendente da mesma identidade. Confirmacoes reconhecem tambem `okay`, `faz sim`, `pode fazer`, `vai sim`, `correto`, `e esse` e `esse mesmo`. Recusas reconhecem tambem `nn`, `nao quero` e `volta`. Sem confirmacao forte pendente, respostas curtas como `sim` seguem para a memoria conversacional; elas nao recuperam nem executam uma acao antiga.

## Isolamento, expiracao e concorrencia

- Interno: identidade por `userId + conversationId + hash da sessao`.
- WhatsApp: identidade e armazenamento por hash salgado do contato autorizado.
- Memoria persistente: identidade separada por `channel + userId`; Interno e WhatsApp nao misturam contexto entre si.
- Um usuario, canal, conversa ou sessao diferente nao pode confirmar o estado de outro.
- `MIAUBY_CONVERSATION_TTL` controla a conversa, com padrao de 86400 segundos (24 horas), renovado a cada interacao valida.
- `MIAUBY_PENDING_ACTION_TTL` controla a acao pendente, com padrao de 300 segundos e sempre menor ou igual ao TTL da conversa.
- O resumo persistente vence depois de 24 horas sem uso e renova sua validade a cada interacao valida. Isso preserva o contexto do dia entre sessoes e reinicios sem carregar conversas antigas indefinidamente.
- `MIAUBY_WHATSAPP_CONTINUATION_WITHOUT_PREFIX` controla continuacoes sem prefixo no WhatsApp; allowlist e vinculo continuam obrigatorios.
- `encerra conversa`, `sair do miauby`, `miauby sair`, `limpa contexto` e `miauby encerra` apagam o contexto curto e o persistente.

Cada transicao usa uma unica transacao Postgres, locks consultivos ordenados para as chaves curta e persistente, leitura `FOR UPDATE` e revisao do estado. Duas confirmacoes concorrentes da mesma pendencia resultam em um unico consumo.

Estados estruturados vencidos tem o `payload` apagado na primeira manutencao seguinte. Registros `consumed`, `cancelled` ou `expired` sao removidos depois de 7 dias, e mensagens sem contexto ativo nao criam linhas vazias no Postgres. O resumo persistente ocupa uma unica linha atualizavel por usuario/canal, evitando crescimento por mensagem.

## Compatibilidade e seguranca

Pendencias legadas de confirmacao, selecao, relatorio e coleta de campos sao resolvidas antes da memoria estruturada. Formatos antigos continuam validos. No WhatsApp, a continuacao sem `miauby` so e aceita para contato permitido com contexto ativo e nao vencido; a unica excecao sem contexto e a consulta deterministica e somente de leitura das Encomendas da Cotacao, ainda protegida por contato permitido e permissao do card. Se o estado nao puder ser revalidado entre o webhook e o processamento, o canal pede uma nova mensagem com `Miauby` e nao entrega o texto sem prefixo a executores de escrita.

Uma nova sessao do WhatsApp nao e ativada silenciosamente pela memoria persistente: continua exigindo `Miauby` para conversa e comandos, sem usar a consulta isolada de Encomendas como autorizacao para escrita ou restauracao implicita. No Interno, somente uma ativacao ou comando explicito valido restaura o resumo. Memoria vencida, de outro usuario ou de outro canal e ignorada. IDs e rotulos persistidos continuam sendo apenas referencias; o modulo oficial deve revalidar entidade, permissao e estado atual antes de qualquer resposta ou escrita.

Uma referencia como `cancela ela` pode formar uma acao pendente, mas so e executada se existir executor oficial, autorizado e idempotente para aquele tipo. A Cotacao ainda nao possui cancelamento contextual seguro de Encomenda; nesse caso a confirmacao termina de forma fechada, informa a limitacao e nao altera linha alguma.

Toda resposta textual final do Miauby Interno e do Miauby WhatsApp passa por um formatador de borda e comeca exatamente com `Miauby:`. Prefixos produzidos pelo modelo ou pelo fluxo local sao normalizados para nao duplicar. Metadados, logs, payloads de ferramenta e transcricao de entrada nao recebem esse prefixo.

Cada resolucao devolve diagnostico estruturado com `rawMessage`, `sessionActive`, `pendingAction`, `currentTopic`, `resolvedIntent`, `contextUsed`, `referencedEntity` e `confidence`. O WhatsApp anexa esses campos ao resumo interno do evento e o Interno registra trace operacional. O texto e limitado no log; o estado continua isolado e nunca substitui a reconsulta do modulo oficial.

## Proteção de contexto em texto e transcrição

O cliente do WhatsApp verifica canal, usuário, conversa e sessão antes de enviar o estado e ao receber uma resolução ou atualização. Um estado de outra sessão não segue ao agente. Respostas incompatíveis são descartadas. O resumo persistente pertence apenas ao usuário e canal atuais e não pode conter identidade de sessão, ação, escolha ou pergunta pendente.

Ao trocar de assunto, o agente descarta a lista, a seleção e os filtros anteriores. Uma lista nova substitui as referências da anterior. Se a pessoa recusar um cancelamento enquanto escolhe um item, dizer depois `o segundo` apenas seleciona o item. Perguntas como `pode fazer?` não confirmam operações. As mesmas regras valem para texto digitado e transcrito quando a pontuação estiver presente. O agente não usa o tom da voz para deduzir se a frase é uma pergunta.

## Validacao obrigatoria

- Recusar a escolha com `não cancela a segunda`, consultar `o segundo` e verificar que não há ação pendente.
- Conferir que `não precisa mais` no Falteiro e `agora 42?` no Cashback não viram novos comandos por continuação.
- Simular resposta com outro usuário, canal, conversa ou sessão e conferir o descarte sem reaproveitar a resposta.

- consulta de Encomendas seguida de filtro por Maria;
- lista de tres itens seguida de `o segundo`, `2` e `o ultimo`;
- selecao seguida de `cancela ela` e depois `sim` ou `nao`;
- Falteiro com produtos adicionais sem repetir a ativacao;
- Cashback rapido seguido de `agora 42`, sem aceitar `42` isolado como nova emissao;
- troca explicita de Falteiro para Encomendas;
- acao, lista ou conversa expirada sem reaproveitamento;
- identidade A pendente e identidade B dizendo `sim` sem execucao;
- duas confirmacoes concorrentes consumindo exatamente uma vez;
- reset explicito removendo entidades e pendencias.
- nova sessao restaurando topico/filtros/referencias somente depois de ativacao valida;
- nova sessao sem herdar confirmacao, selecao ou pergunta pendente;
- memoria persistente vencida, de outro usuario ou canal sendo ignorada;
- reinicio dos containers preservando o resumo persistente e reset removendo as duas camadas;
- prefixo `Miauby:` exatamente uma vez em ambos os canais;
- diagnostico de contexto sem entidade ou estado de outra identidade.
