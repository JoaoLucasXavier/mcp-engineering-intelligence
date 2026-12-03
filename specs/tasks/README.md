# Plano de execução

O desenvolvimento está dividido em **12 etapas**. Cada etapa tem um arquivo próprio com tarefas pequenas e independentes, cada uma com checkbox.

## Status das etapas

Marque a etapa quando **todas** as tarefas dela estiverem `[x]` e `pnpm run verify` passar.

- [x] [Etapa 01 — Setup do projeto e CI](etapa-01-setup.md)
- [x] [Etapa 02 — Domínio e regras de risco](etapa-02-dominio-e-risco.md)
- [x] [Etapa 03 — Persistência SQLite](etapa-03-sqlite.md)
- [x] [Etapa 04 — Cliente HTTP e adapter GitHub](etapa-04-github.md)
- [x] [Etapa 05 — Casos de uso](etapa-05-casos-de-uso.md)
- [x] [Etapa 06 — Servidor MCP](etapa-06-mcp-server.md)
- [ ] [Etapa 07 — Testes de protocolo e integração com Claude Code](etapa-07-protocolo-e-claude-code.md) → **marco: MVP GitHub funcional**
- [ ] [Etapa 08 — Modo remoto: Streamable HTTP com credenciais por requisição](etapa-08-modo-remoto-http.md)
- [ ] [Etapa 09 — Deploy gratuito no Render e conexão remota](etapa-09-deploy-render.md) → **marco: MCP remoto público**
- [ ] [Etapa 10 — Adapter GitLab](etapa-10-gitlab.md)
- [ ] [Etapa 11 — Adapter Bitbucket](etapa-11-bitbucket.md)
- [ ] [Etapa 12 — Documentação, revisão de segurança e release v1.0.0](etapa-12-docs-e-release.md)

A ordem foi pensada para que cada etapa entregue algo testável. O domínio vem antes do I/O e o protocolo MCP só entra quando os casos de uso já funcionam sem ele. O modo remoto (08–09) vem logo após o MVP GitHub para que a instância pública fique disponível cedo. Os adapters GitLab e Bitbucket (10–11) funcionam nos dois modos sem mudança extra, porque o modo remoto só troca a origem das credenciais.

## Formato de uma tarefa

```markdown
- [ ] **T4.2 — Título curto**
  - **Objetivo:** o que entregar, em uma frase.
  - **Arquivos:** caminhos criados/alterados.
  - **Spec:** seção da especificação que define o comportamento.
  - **Aceite:** critérios verificáveis (testes, comandos, comportamento).
  - **Depende de:** IDs de tarefas anteriores (quando houver).
```

## Fluxo por tarefa (humano ou agente)

1. Escolha a **primeira tarefa `[ ]`** da etapa atual. As dependências já precisam estar `[x]`.
2. Leia a seção de spec indicada. Não implemente nada fora dela.
3. Implemente com testes, em passos pequenos.
4. Rode `pnpm run verify` (antes da T1.4, rode os comandos disponíveis até ali).
5. Marque `[x]` na tarefa. Se for a última da etapa, marque também a etapa acima.
6. Faça um commit com Conventional Commits, citando o ID: `feat(domain): add release risk rules R01-R03 (T2.4)`.

No Claude Code, o comando `/next-task` executa esse fluxo. Em outros harnesses (Cursor, Codex etc.), peça: *"Siga o fluxo de `specs/tasks/README.md` para a próxima tarefa."*

## Regras do plano

- **Uma tarefa por vez, um commit por tarefa.** Tarefas grandes demais devem ser divididas (T4.3a, T4.3b) no próprio arquivo da etapa, antes de começar.
- **Spec divergiu da realidade?** (ex.: API do provedor diferente do previsto) Atualize primeiro o arquivo em `specs/`, no mesmo commit da tarefa, e explique no corpo do commit.
- **Ideia fora do escopo?** Anote em [backlog.md](backlog.md). Não implemente.
