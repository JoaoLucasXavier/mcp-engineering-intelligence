# Integração com o Claude Code

Roteiro para registrar o servidor no Claude Code e validá-lo ponta a ponta contra um repositório GitHub real (T7.6). É o único teste que usa rede e um token de verdade; os testes automatizados usam fixtures e gateways falsos.

## 1. Pré-requisitos

- Node.js 24 e pnpm (via `corepack enable pnpm`).
- Um repositório GitHub com algumas issues, PRs e execuções do GitHub Actions.
- Um **fine-grained PAT** só de leitura, restrito a esse repositório, com permissões *Read-only* em: Metadata, Issues, Pull requests, Actions, Commit statuses e Checks.

## 2. Build

```bash
pnpm install
pnpm run build
```

## 3. Token no ambiente do shell

O token fica **só** na variável de ambiente do shell que inicia o Claude Code. Ele nunca vai para o `.mcp.json` versionado nem para o `.env` commitado.

```bash
export GITHUB_TOKEN=github_pat_...   # não commite
```

## 4. Registrar o servidor

**Opção A — `.mcp.json` do projeto.** Copie o exemplo, troque `OWNER/REPO` e mantenha `${GITHUB_TOKEN}`: o Claude Code expande a variável a partir do ambiente.

```bash
cp .mcp.json.example .mcp.json
```

**Opção B — CLI.**

```bash
claude mcp add engineering-intelligence \
  --env REPOSITORIES=github:OWNER/REPO \
  --env GITHUB_TOKEN="$GITHUB_TOKEN" \
  -- node dist/index.js
```

A opção B grava o valor do token na configuração local do Claude Code (fora do repositório). Prefira a opção A quando o projeto for compartilhado.

## 5. Conferir a conexão

No Claude Code, rode `/mcp`. O servidor `engineering-intelligence` deve aparecer como conectado, com 7 tools, 5 resources e 4 prompts. Os logs do servidor saem em stderr (JSON do Pino); com `LOG_LEVEL=debug` eles mostram cada chamada HTTP (método, host, path e status, sem headers).

## 6. Cenário de demonstração

Execute, em ordem, pedindo ao Claude em linguagem natural (ou citando a tool):

| # | Pedido | Tool esperada | O que conferir |
|---|---|---|---|
| 1 | "Quais issues críticas estão sem responsável?" | `search_issues` (`labels`, `assignee: "none"`) | Lista sem PRs; links corretos |
| 2 | "Detalhe a PR #N" | `get_pull_request_details` | Reviews, checks, `linkedIssues` e `risks` |
| 3 | "Liste os últimos runs da main" | `list_pipeline_runs` | Status normalizado e duração |
| 4 | "Por que o run X falhou?" | `get_pipeline_failure_summary` | Job e etapa com falha; trecho de log sem segredos |
| 5 | "A main está pronta para release?" | `analyze_release_readiness` | Status, findings com evidência; `R06` em `rulesSkipped` antes do primeiro sync |
| 6 | "Sincronize o repositório" (duas vezes) | `sync_repository` | 1ª: `diffFromPrevious: null`; 2ª: diff vazio se nada mudou |
| 7 | "O que mudou desde a última sincronização?" | `get_repository_history` | Dois snapshots e o `diff` |

Confira também os resources (`engineering://repositories`, `.../summary`, `engineering://policies/release-readiness`) e um prompt, por exemplo `/mcp__engineering-intelligence__prepare_release_report`.

## 7. Resultado

Registre aqui a data, o repositório usado (sem dados sensíveis) e o resultado de cada passo. Problemas encontrados viram tarefas em `specs/tasks/` ou ajustes de spec.

| Passo | Resultado | Observações |
|---|---|---|
| `/mcp` conectado | pendente | |
| 1 `search_issues` | pendente | |
| 2 `get_pull_request_details` | pendente | |
| 3 `list_pipeline_runs` | pendente | |
| 4 `get_pipeline_failure_summary` | pendente | |
| 5 `analyze_release_readiness` | pendente | |
| 6 `sync_repository` ×2 | pendente | |
| 7 `get_repository_history` | pendente | |
