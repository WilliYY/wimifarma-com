# Ponto

O atalho Ponto aparece ao lado do cartão do perfil na Home. O botão alterna entre **Bater entrada** e **Bater saída** a cada gravação. Para descontar um intervalo, bata a saída ao sair e a entrada ao voltar. A página **Ver meu ponto** mostra as batidas do mês e o tempo apurado. A hora da batida é definida pelo servidor e exibida no fuso `America/Sao_Paulo`.

## Calendário

Em **Ver meu ponto**, use as setas para mudar de mês, clique no nome do mês para escolher outro do mesmo ano ou use **Hoje** para voltar ao mês atual. A seleção preserva a pessoa consultada. Bater entrada ou saída registra a data e a hora atuais do servidor, mostra o horário registrado e mantém o mês em consulta. A página `/?ponto=1` aceita `mes=AAAA-MM` e reserva `usuario` ao login mestre.

No computador, cada dia mostra o total e até quatro horários. A marca verde indica entrada e a laranja indica saída. Um asterisco identifica correções. Em telas pequenas, a grade prioriza os totais. Clique no dia para ver a quantidade e todas as batidas com segundos. Cada correção traz a indicação **Corrigido pelo administrador**.

O total semanal soma de segunda a domingo, inclusive nas viradas de mês. A barra representa o progresso até as 42 horas da escala 5×2. Ao atingir essa meta, o total fica verde com um sinal de conclusão. O total do mês soma apenas suas datas. O cálculo usa segundos, inclui os períodos depois da saída e divide jornadas à meia-noite. A grade resume horas e minutos. O detalhe de cada dia mostra também os segundos.

## Correções

Cada pessoa consulta e bate o próprio ponto. Apenas o login mestre exato `adm` pode selecionar outra conta individual ativa e usar as ações abaixo. O perfil `admin` por si só não dá essa permissão.

- **Ajustar** altera o horário de uma batida existente sem ultrapassar as batidas vizinhas.
- **Incluir batida** aceita a entrada, a saída ou um período completo. Para preencher uma jornada inteira esquecida, informe os dois horários juntos. Se uma batida avulsa inverter entradas e saídas posteriores, confira a lista de mudanças e confirme ou cancele. A confirmação perde validade se o histórico mudar.
- **Marcar folga** fica disponível em dias sem batidas nem horas trabalhadas, inclusive datas futuras. **Remover folga** libera a data para correções manuais. Uma batida real continua permitida em dia de folga e o histórico conserva ambos os registros.

As correções manuais rejeitam horários futuros, sobreposições e períodos que atravessam folgas. Quando a sequência ou o horário é recusado, o formulário reabre no mesmo dia para revisão se a pessoa e a batida ainda corresponderem à tentativa. **Cancelar** descarta a edição. A tentativa nunca é salva automaticamente. As batidas originais permanecem gravadas.

## Operação

O core PostgreSQL guarda as batidas em `core_ponto_punches`. Novas linhas têm o instante de gravação em `recorded_at` e as inclusões manuais identificam o autor em `actor_user_id`. Os registros anteriores à migração mantêm esses campos nulos. Os ajustes de horário ficam em `core_ponto_adjustments` e os eventos de marcação e remoção de folga em `core_ponto_days_off`. A view `core_ponto_effective_punches` aplica as últimas correções. A ordenação por horário efetivo e ID permite inserir batidas retroativas. O backup diário do core cobre essas tabelas.

As mudanças entre entrada e saída são gravadas em `core_ponto_reclassifications`, com tipo anterior e novo, autor, instante da ação e identificação da confirmação. A prévia é calculada sem alterar batidas. Na confirmação, o servidor confere novamente a pessoa, os horários, as correções e as folgas dentro da transação.

Os formulários usam a sessão e o CSRF da Home. As ações `ponto_ajustar`, `ponto_incluir` e `ponto_folga` revalidam a conta mestre e a conta de destino dentro da transação. Cada batida verifica o último estado visto na página e serializa a gravação por usuário para impedir que um reenvio ou clique duplicado inverta o estado. Depois de uma reclassificação, o campo `ponto_expected_id` inclui a revisão além do ID da última batida para detectar abas desatualizadas.

Antes de publicar o PHP em um ambiente, aplique a migração versionada. Use a conta dona do schema core e ajuste o nome do container e do banco conforme o ambiente.

```bash
docker exec -i wimifarma-core-db psql -X -v ON_ERROR_STOP=1 -U wimifarma_core -d wimifarma_core < ops/postgres/ponto.sql
```

O script é reexecutável. Em caso de retorno do código, preserve as tabelas e o histórico. A suíte `scripts/test-ponto.php` usa `PONTO_TEST_DSN`, `PONTO_TEST_USER` e `PONTO_TEST_PASSWORD` com PostgreSQL descartável, em schema de teste isolado.

Este módulo é um controle interno de jornada. O uso como registrador eletrônico oficial tem requisitos próprios de comprovante, arquivos fiscais e documentação técnica. [Ministério do Trabalho e Emprego](https://www.gov.br/trabalho-e-emprego/pt-br/assuntos/inspecao-do-trabalho/fiscalizacao-do-trabalho/rep)
