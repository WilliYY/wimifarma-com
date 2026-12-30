# Ponto

Se a conta ou o formulário mudar enquanto a página estiver aberta, o servidor recusa a ação e volta à Home com um aviso. O F5 não repete a batida. Confira a conta e os horários antes de tentar novamente.

O atalho Ponto aparece ao lado do perfil na Home. **Bater ponto** mostra a próxima ação. Se a última batida efetiva é uma entrada, a próxima será saída, inclusive na virada do dia. Se a última é saída ou não há batidas, será entrada. Para descontar um intervalo, bata o ponto ao sair e ao voltar. **Ver meu ponto** abre o mês e o tempo apurado. O servidor define o horário no fuso `America/Sao_Paulo`.

Cada batida precisa ocorrer em um segundo diferente da anterior. Se a Home ou o calendário receberem uma segunda batida no mesmo segundo, o servidor preserva a primeira, mantém a jornada no estado anterior à tentativa e não gera XP extra.

## Avisos ao administrador

O Miauby pode avisar o administrador pelo WhatsApp a cada entrada e saída de uma pessoa selecionada, inclusive nas pausas. O aviso leva primeiro nome, tipo, data e hora da batida no fuso da farmácia. O serviço de mensagens consulta apenas registros já confirmados. Uma indisponibilidade do WhatsApp não impede bater ponto nem interfere no XP. Inclusões e ajustes do administrador, retiradas, folgas e feriados não disparam avisos. Veja a [configuração do Miauby](21-miauby-whatsapp.md#avisos-individuais-do-ponto).

## Calendário

**Bater ponto** fica ao lado de **Esqueci** ou, para o mestre, de **Solicitações**. Ambos os botões permanecem juntos no celular.

Na Home, o resumo mostra até quatro batidas de hoje e os totais de períodos encerrados e feriados remunerados no dia e na semana até hoje. Os horários e totais ficam em destaque. Quando o cartão fica estreito, os totais passam juntos para baixo das batidas. Clique no resumo para abrir o detalhe de hoje. Os horários usam as mesmas cores do calendário. O asterisco identifica ajuste administrativo. O horário em aberto só entra na soma após a saída.

Em **Ver meu ponto**, use as setas para mudar de mês, clique no nome do mês para escolher o mês e o ano ou use **Hoje** para voltar ao mês atual. A seleção preserva a pessoa consultada. Bater ponto registra a data e a hora atuais do servidor e mantém o mês em consulta. A página `/?ponto=1` aceita `mes=AAAA-MM` e reserva `usuario` ao login mestre.

No computador, cada dia mostra o total e até quatro horários. A marca verde indica entrada e a laranja indica saída. Um asterisco identifica correções. Em telas pequenas, a grade prioriza os totais. Clique no dia para ver a quantidade e todas as batidas com segundos. Cada correção traz a indicação **Corrigido pelo administrador**.

O total semanal soma de segunda a domingo, inclusive nas viradas de mês. A barra representa o progresso até as 42 horas da escala 5×2. Ao atingir essa meta, o total fica verde com um sinal de conclusão. O total do mês soma apenas suas datas. O cálculo usa segundos, inclui os períodos depois da saída e divide jornadas à meia-noite. A grade resume horas e minutos. O detalhe de cada dia mostra também os segundos.

Sábado e domingo têm fundo lilás claro e as folgas mantêm o destaque verde. Em telas largas, o calendário mostra a duração ao lado de cada par do dia. Nos detalhes, a mesma duração aparece na entrada e na saída correspondentes. Cada período entra uma única vez no total. Uma entrada sem saída aparece em aberto.

## Origem e observações

O atalho da Home mostra a origem da última batida e a observação de hoje. Abra o dia para ver o dispositivo estimado e o IP de cada nova batida pessoal. Esses dados ficam visíveis ao titular e à conta mestre na consulta da equipe. Batidas antigas ficam com origem não registrada. Uma inclusão manual identifica o administrador. Ajustar um horário preserva a origem original.

Use o botão direito sobre uma data para abrir a edição da observação. No celular ou pelo teclado, abra o dia e escolha **Adicionar observação** ou **Editar observação**. Escreva até 300 caracteres e escolha **Salvar observação**. Para remover o texto, use **Limpar** e salve. Cada pessoa, inclusive o administrador, escreve somente no próprio calendário. Uma observação não muda horas nem marca folga.

## Batida acidental

O colaborador pode consultar a batida e incluir uma observação no próprio dia. Somente o login mestre `adm` pode retirar uma batida. Abra o dia da pessoa e clique no **× vermelho** ao lado do horário. Confira a pessoa, a data, o horário e as possíveis mudanças de sequência. A retirada só acontece ao escolher **Confirmar retirada**. **Cancelar** mantém os registros. Se outro ajuste acontecer nesse intervalo, abra o dia novamente.

## XP por batida

Cada entrada ou saída nova, inclusive uma inclusão manual, rende **200 XP** ao titular com perfil XP ativo. Corrigir um horário ou alterar a direção de uma batida existente não gera outro crédito. Retirar a batida estorna apenas o crédito dela. As batidas anteriores à implantação ficam sem alteração.

O core enfileira a recompensa na mesma transação da batida em `core_ponto_xp_outbox`. Após a gravação, a Home sincroniza com o Postgres do XP. Em caso de falha ou vínculo ausente, a próxima consulta do titular ou do administrador ao ponto dele tenta novamente após 30 segundos. Verifique pendências por `synced_at IS NULL` e `last_error`. A origem `ponto_punch` e o ID da batida impedem duplicações. O lançamento tem valor financeiro zero, fica fora das contagens de vendas e só pode ser estornado pelo Ponto.

## Esqueci

Na Home ou no calendário, abra **Esqueci**, escolha data, hora e **Entrada** ou **Saída** e envie o pedido. Ao abrir pelo detalhe de um dia, a data já vem preenchida. É possível editar ou excluir o próprio pedido enquanto ele aguarda aprovação. A exclusão pede confirmação e mantém o histórico do cancelamento. O colaborador vê também as cinco decisões mais recentes.

O seletor oferece **Hoje**, **Ontem**, setas de mês e navegação por teclado com as setas, Page Up e Page Down. Ele usa a data da farmácia, destaca fins de semana e desabilita dias futuros.

Ao informar a hora, o sistema consulta a última batida efetiva anterior ao minuto escolhido. A sugestão considera os ajustes do administrador e jornadas que atravessam a meia-noite. Se existir uma batida posterior, avisa que ela precisará de revisão. Se houver outra pendência no intervalo, pede a escolha do tipo. Uma seleção manual ou já salva prevalece. Com a sugestão indisponível ainda é possível selecionar o tipo e enviar para validação.

A consulta `POST /?ponto_sugestao=1` exige conta ativa e o CSRF da Home em `X-WF-Home-Session`. Aceita `ponto_dia`, `ponto_hora` e, na edição, `ponto_pedido` para desconsiderar o próprio pedido. Não aceita identidade de destino. Usa transação somente leitura e resposta sem cache. A gravação revalida o horário sob bloqueio da conta. Respostas antigas não substituem a seleção atual.

O mestre `adm` abre **Solicitações** na Home ou no Ponto. A fila inclui os pedidos pendentes da equipe ativa em todos os meses. Ele pode recusar ou aprovar o horário solicitado. Se uma entrada esquecida transformar a batida seguinte em saída, por exemplo, o sistema mostra a prévia e aguarda **Confirmar aprovação**. Fechar a prévia deixa o pedido pendente. Uma saída sem entrada compatível fica pendente até a sequência ser regularizada.

Os pedidos ficam em `core_ponto_requests`. A sessão identifica o titular, e cada alteração exige CSRF e a revisão atual. O servidor rejeita horário futuro, folga, feriado e minuto já registrado ou solicitado. Na aprovação, bloqueia as contas e o pedido, lê a versão salva e valida de novo a sequência e as folgas. A prévia inclui ID e revisão do pedido. Qualquer alteração exige nova revisão.

A aprovação grava, na mesma transação, a decisão do mestre, o vínculo com a batida manual, as reclassificações necessárias e a fila de XP. O Ponto e o XP ignoram pedidos pendentes, cancelados ou recusados. A batida aprovada segue as regras normais de correção administrativa, sem disparar aviso de batida ao vivo.

## Correções do administrador

Cada pessoa consulta e bate o próprio ponto. Apenas o login mestre exato `adm` pode selecionar outra conta individual ativa e usar as ações abaixo. O perfil `admin` por si só não dá essa permissão.

- **Editar** (lápis) preserva o tipo da batida. O horário precisa ficar depois da batida anterior e antes da seguinte, sem coincidir com nenhuma delas, mesmo na virada do dia. Se a batida mudar em outra aba, reabra o dia para conferir a entrada ou saída atual. A tentativa antiga é descartada.
- **Incluir batida** aceita a entrada, a saída ou um período completo. Para preencher uma jornada inteira esquecida, informe os dois horários juntos. Se uma batida avulsa inverter entradas e saídas posteriores, confira a lista de mudanças e confirme ou cancele. A confirmação perde validade se o histórico mudar.
- Selecione a pessoa e clique em um dia sem batidas nem jornada, inclusive em meses futuros. **Marcar folga · 0h** destaca o dia em verde. **Feriado remunerado · 8h** destaca em dourado e credita oito horas no dia, na semana e no mês da data, sem criar batidas ou XP. O calendário já inclui datas agendadas. A Home conta até hoje.
- No mesmo dia, escolha a outra opção para trocar o tipo ou use **Remover folga** ou **Remover feriado** para liberar correções manuais. Uma batida real continua permitida. Se houver batida ou jornada que atravesse o dia, mesmo em aberto, o feriado continua identificado e só os períodos encerrados contam. O crédito volta se a correção deixar o dia livre.

As correções manuais rejeitam horários futuros, sobreposições e períodos que atravessam folgas. Quando a sequência ou o horário é recusado, o formulário reabre no mesmo dia para revisão se a pessoa e a batida ainda corresponderem à tentativa. **Cancelar** descarta a edição. A tentativa nunca é salva automaticamente. As batidas originais permanecem gravadas.

## Operação

O calendário e o resumo usam `wf_ponto_days`, que lê as batidas efetivas de uma única conta e inclui as marcas vizinhas para dividir intervalos à meia-noite. Uma transação de leitura em `REPEATABLE READ` mantém estado atual, histórico, notas e folgas na mesma versão para cada página.

O core PostgreSQL guarda as batidas em `core_ponto_punches`. Novas linhas têm o instante de gravação em `recorded_at` e as inclusões manuais identificam o autor em `actor_user_id`. Os registros anteriores à migração mantêm esses campos nulos. Os ajustes de horário ficam em `core_ponto_adjustments` e os eventos de marcação e remoção de folga em `core_ponto_days_off`. A view `core_ponto_effective_punches` aplica as últimas correções. A ordenação por horário efetivo e ID permite inserir batidas retroativas. O backup diário do core cobre essas tabelas.

As mudanças entre entrada e saída são gravadas em `core_ponto_reclassifications`, com tipo anterior e novo, autor, instante da ação e identificação da confirmação. A prévia é calculada sem alterar batidas. Na confirmação, o servidor confere novamente a pessoa, os horários, as correções e as folgas dentro da transação.

Os formulários usam a sessão e o CSRF da Home. As ações `ponto_ajustar`, `ponto_incluir` e `ponto_folga` revalidam a conta mestre e a conta de destino dentro da transação. Cada batida verifica o último estado visto na página e serializa a gravação por usuário para impedir que um reenvio ou clique duplicado inverta o estado.

Na edição, o servidor compara `ponto_expected_at` e `ponto_expected_revision` depois de bloquear a conta. A revisão inclui o tipo efetivo e os últimos IDs de ajuste e reclassificação daquela batida. Ela muda mesmo se o horário ou o tipo voltar ao valor original. Formulários sem revisão exigem reabrir o dia. A interface só restaura uma tentativa recusada por horário inválido se a revisão ainda corresponder à batida.

A ação `ponto_desfazer` está desativada e retorna 403. A retirada usa `ponto_retirar`, exige autorização do mestre e prévia vinculada à pessoa, horários e folgas. A tabela `core_ponto_undos` guarda a retirada com o ator real, sem apagar o histórico.

Novas batidas pessoais gravam `origin_ip` e `origin_device` em `core_ponto_punches`. A classificação usa os sinais enviados pelo navegador. Um IP pode ser compartilhado por vários aparelhos e a identificação do navegador pode mudar. Não há bloqueio de celular nem certificação de PC da farmácia.

A ação `ponto_observacao` rejeita conta de destino. Usa a sessão, CSRF, bloqueio da conta ativa e a revisão do dia para proteger edições simultâneas. Cada alteração gera uma linha imutável em `core_ponto_notes`. A revisão mais recente vale para o calendário e a Home. Texto vazio indica remoção.

Antes de publicar o PHP em um ambiente, aplique a migração versionada. Use a conta dona do schema core e ajuste o nome do container e do banco conforme o ambiente. Reaplique `ponto.sql` para criar a tabela de solicitações e os índices, inclusive em instalações com Ponto e XP ativos. O padrão falso mantém todas as folgas antigas com 0h. A ação `ponto_folga` aceita `1` para folga, `feriado` para feriado remunerado e `0` para remover. A última linha por pessoa e data determina o estado e o histórico preserva o autor de cada alteração.

```bash
docker exec -i wimifarma-core-db psql -X -v ON_ERROR_STOP=1 -U wimifarma_core -d wimifarma_core < ops/postgres/ponto.sql
docker exec -i wimifarma-core-db psql -X -v ON_ERROR_STOP=1 -U wimifarma_core -d wimifarma_core < ops/postgres/ponto-xp.sql
```

Os dois scripts são reexecutáveis. Em caso de retorno do código, preserve as tabelas e o histórico. A suíte `scripts/test-ponto.php` usa `PONTO_TEST_DSN`, `PONTO_TEST_USER` e `PONTO_TEST_PASSWORD` com PostgreSQL descartável, em schema de teste isolado.

Este módulo é um controle interno de jornada. O uso como registrador eletrônico oficial tem requisitos próprios de comprovante, arquivos fiscais e documentação técnica. [Ministério do Trabalho e Emprego](https://www.gov.br/trabalho-e-emprego/pt-br/assuntos/inspecao-do-trabalho/fiscalizacao-do-trabalho/rep)
