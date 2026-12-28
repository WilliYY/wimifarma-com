# Tarefas rápidas da Home

## Uso

A lista compartilhada aparece abaixo dos cartões. **+ Nova tarefa** abre o título e a observação opcional. Confirme pelo botão com o visto ou com Enter no título. Escape cancela. **Editar** altera os dois campos. Em telas estreitas, use o lápis. O botão com o visto à esquerda conclui a tarefa após a confirmação do servidor. O histórico mantém a observação, o autor, a data de criação e quem concluiu.

O painel usa ilustrações locais em pixel art, com relevo em CSS. O céu do cabeçalho está em `site/assets/home-tasks-sky.svg` e os ícones estão em `site/assets/home-tasks-pixel.svg`. O gatinho aparece após a consulta retornar uma lista vazia. O efeito de conclusão respeita movimento reduzido. Ao publicar mudanças visuais, atualize as referências de versão da Home e confira os dois SVGs, o CSS e o JavaScript por GET.

A lista aberta começa pela tarefa mais antiga. Em caso de empate, usa o ID menor. O histórico começa pela última conclusão. O horário é exibido em São Paulo. O tempo decorrido desde a criação usa o relógio do servidor. Verde indica menos de 24 horas, amarelo indica de 24 até antes de 48 horas e vermelho indica 48 horas ou mais. Editar preserva a data original. Uma legenda curta acompanha a cor.

A consulta traz 30 itens por página. Com a aba visível, a Home consulta o servidor a cada 45 segundos. Durante uma edição, revalida a conta sem substituir o texto. Em caso de conflito, **Ver versão atual** permite comparar a nova versão com o rascunho antes de decidir o que salvar. A troca de conta limpa a lista e o editor. O texto fica somente na aba até o salvamento.

## Permissões e API

A lista corresponde a uma dupla fixa. As identidades ativas do core são o mestre (ID 1, login exato `adm`) e o colaborador designado (ID 2, login exato `thiago`). O servidor valida a combinação de ID e login. Uma alteração na dupla exige revisão do acesso ao histórico e das recompensas pendentes antes de configurar outro vínculo. A lista é independente do módulo Tarefa, de Notas e dos envios pelo Miauby.

- `GET /?tarefas_rapidas=1&history=0&offset=0&user_id=...` retorna itens, total da visualização, quantidade ativa e hora do servidor. Use `history=1` para o histórico.
- `POST /?tarefas_rapidas=1` recebe o formulário com `csrf`, `user_id` e `action`. A conta vem da sessão da Home. O ID da aba apenas detecta mudanças de conta.
- `create` usa um UUID por envio em `token`, `title` de até 240 caracteres e `note` de até 2.000. Repetir o mesmo envio recupera o ID original, mesmo após edições. Reutilizar a chave para outro conteúdo retorna 409.
- `edit` e `complete` exigem `id` e `revision` de uma tarefa aberta. A alteração incrementa a revisão e grava um evento na mesma transação. Uma versão antiga recebe 409. Cada evento registra autor, ação, revisão e horário, sem copiar o conteúdo para logs.

## XP

Ao criar pelo mestre, a transação do core grava a tarefa e a pendência de 200 XP para o colaborador. Criações próprias do colaborador, edições e conclusões valem zero XP. Depois do commit, a Home usa a conexão de XP já configurada para o Ponto. O vínculo de origem, o destinatário e o perfil ativo são verificados no servidor.

Cada recompensa usa `source='home_task'` e `source_entity_id` igual ao ID da tarefa. O índice único protege contra repetição após falha de comunicação. Valor financeiro zero. O módulo XP exibe a origem e exclui essas recompensas da contagem de vendas e do cancelamento manual. O registro e a auditoria no XP são atômicos e incluem apenas a referência à tarefa.

Se o XP falhar, a tarefa fica salva e a interface informa a pendência. Uma consulta autorizada processa até uma pendência vencida, com intervalo mínimo de 30 segundos após falha. Sem acesso à lista, a pendência aguarda a próxima consulta. Em caso de troca de vínculo, confira o destinatário original antes de qualquer intervenção. Para acompanhar sem ler conteúdo privado, use a consulta abaixo.

```sql
SELECT last_error, count(*) AS pendentes, min(next_attempt_at) AS proxima_tentativa
FROM core_home_task_xp_outbox WHERE synced_at IS NULL GROUP BY last_error;
```

## Implantação

1. Confira a dupla ativa, o vínculo em `core_user_xp_links`, o perfil de XP e o índice único `idx_xp_sales_source_entity`. Aplique `ops/postgres/home-tasks.sql` com parada no primeiro erro no PostgreSQL do core. O script é reexecutável, sem importação ou crédito retroativo.
2. Siga [o procedimento de deploy](09-deploy-e-ambiente.md). Atualize a Home e os recursos públicos juntos. Recrie apenas `wimifarma-xp-app` após verificar o Compose. Na reversão, mantenha as tabelas, pendências e lançamentos.
3. Confira a leitura pelo usuário do Apache, o login por GET, os arquivos JS/CSS, o health do XP e a recusa de consulta anônima (401 JSON). Evite criar tarefas de teste em produção.

## Validação

Em ambiente isolado, rode [as regressões](16-testes.md). Use contas fictícias para confirmar o seguinte no navegador.

- Mestre e colaborador têm acesso. Outra conta, inclusive de perfil administrador, fica sem lista ou dados. Valide também CSRF incorreto, troca de conta e saída.
- Crie como mestre, perca a primeira resposta após a gravação e repita o envio. Confira uma tarefa e um lançamento de 200 XP para o perfil de teste do colaborador. Crie como colaborador e confira que o saldo não mudou.
- Edite a mesma tarefa em duas abas, revise o conflito, conclua e confira o histórico nas duas contas. Teste Enter, Escape, movimento reduzido, cores após 24 e 48 horas e telas estreitas.
