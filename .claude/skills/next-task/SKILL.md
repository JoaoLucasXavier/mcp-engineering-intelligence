---
name: next-task
description: Implementa a próxima tarefa pendente do plano em specs/tasks/ (ou a tarefa cujo ID foi passado, ex. T4.2), seguindo spec → testes → pnpm run verify → checkbox. Use quando o usuário pedir para continuar o projeto, fazer a próxima tarefa ou implementar uma tarefa específica.
argument-hint: "[ID da tarefa, ex.: T4.2]"
---

# Próxima tarefa

Argumento opcional: `$ARGUMENTS` (ID da tarefa). Sem argumento, use a primeira tarefa `[ ]` da primeira etapa não concluída.

## 1. Localizar
1. Leia `specs/tasks/README.md` e identifique a etapa atual.
2. Abra o arquivo da etapa e localize a tarefa.
3. Confirme que todas as tarefas em **Depende de** estão `[x]`. Se alguma não estiver, pare e informe ao usuário qual falta.

## 2. Entender
1. Leia **apenas** as seções de spec citadas na tarefa (campo **Spec**) e os arquivos já existentes que ela altera.
2. Se a tarefa for grande demais para um commit (mais de ~400 linhas ou várias responsabilidades), proponha dividi-la (T4.3a, T4.3b) e edite o arquivo da etapa antes de começar.
3. Se algo na spec for ambíguo ou conflitar com o código, pergunte ao usuário antes de decidir.

## 3. Implementar
1. Escreva os testes dos critérios de aceite (incluindo pelo menos um caso de erro).
2. Implemente o mínimo para satisfazer os critérios, respeitando as regras de camadas e segurança do `AGENTS.md`.
3. Rode `pnpm run test:unit` (ou o nível relevante) durante o desenvolvimento.

## 4. Verificar
1. Rode `pnpm run verify`. Se falhar, corrija e repita. **Não marque a tarefa com verify falhando.** Antes da T1.4, rode os scripts que já existem.
2. Revise o diff contra cada critério de **Aceite**, um por um.
3. Se o contrato mudou, atualize a spec correspondente.

## 5. Concluir
1. Marque `[x]` na tarefa. Se for a última da etapa, marque a etapa em `specs/tasks/README.md`.
2. Mostre ao usuário um resumo curto: o que foi feito, testes adicionados, resultado do verify.
3. Sugira a mensagem de commit (Conventional Commits + ID). **Não faça commit sem o usuário pedir.**
4. Pare. Não comece a próxima tarefa automaticamente.
