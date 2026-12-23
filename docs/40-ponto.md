# Ponto

O atalho Ponto aparece ao lado do cartão do perfil na Home. O botão alterna entre **Bater entrada** e **Bater saída** a cada gravação. Para descontar um intervalo, bata a saída ao sair e a entrada ao voltar. A página **Ver meu ponto** mostra as batidas do mês e o tempo apurado. A hora da batida é definida pelo servidor e exibida no fuso `America/Sao_Paulo`.

Cada semana aparece de segunda a domingo, com o número de batidas do dia, seus horários, o total diário e o total semanal comparado à meta de 42 h da escala 5×2. Nas semanas de virada, os dias do mês vizinho são identificados. A semana soma os sete dias e o total do mês soma suas próprias datas. Um período entra na soma após a saída. Períodos que atravessam meia-noite têm o tempo distribuído pelos dias correspondentes.

O Ponto usa a conta individual ativa da Home. Cada pessoa consulta e bate o próprio ponto. Apenas o login mestre exato `adm` pode selecionar outra conta ativa no histórico e ajustar horários existentes. O ajuste preserva a sequência original de entradas e saídas, impede horários futuros e mantém trilha com horário anterior, horário corrigido, autor e data do ajuste. As batidas originais permanecem gravadas.

## Operação

O core PostgreSQL guarda `core_ponto_punches` e `core_ponto_adjustments`. A view `core_ponto_effective_punches` aplica o último ajuste válido. O backup diário do core também cobre essas tabelas. O formulário usa a sessão e o CSRF da Home. Cada batida verifica a última marcação vista na página e serializa a gravação por usuário para impedir que um reenvio ou clique duplicado inverta o estado.

Antes de publicar o PHP em um ambiente, aplique a migração versionada. Use a conta dona do schema core e ajuste o nome do container e do banco conforme o ambiente.

```bash
docker exec -i wimifarma-core-db psql -X -v ON_ERROR_STOP=1 -U wimifarma_core -d wimifarma_core < ops/postgres/ponto.sql
```

O script é reexecutável. Em caso de retorno do código, preserve as tabelas e o histórico. A suíte `scripts/test-ponto.php` usa `PONTO_TEST_DSN`, `PONTO_TEST_USER` e `PONTO_TEST_PASSWORD` com PostgreSQL descartável, em schema de teste isolado.

Este módulo é um controle interno de jornada. O uso como registrador eletrônico oficial tem requisitos próprios de comprovante, arquivos fiscais e documentação técnica. [Ministério do Trabalho e Emprego](https://www.gov.br/trabalho-e-emprego/pt-br/assuntos/inspecao-do-trabalho/fiscalizacao-do-trabalho/rep)
