# Etapa 05 — Casos de uso

**Resultado:** os 7 casos de uso orquestrando domínio, gateway e store. Todos testados com dependências falsas e sem MCP.

**Specs:** [02-mcp-contracts.md](../02-mcp-contracts.md) §2–3 · [01-architecture.md](../01-architecture.md) §1, §3

---

> Padrão para todos os casos de uso: uma classe ou função `execute(input)` que recebe dependências pelo construtor (`registry`, `store`, `clock`, `config`, `logger`); valida a allowlist com `assertAllowed`; retorna `{ data, metadata }` **sem** formatação MCP. Testes em `tests/unit/application/` com fakes simples escritos à mão (sem biblioteca de mock).

- [x] **T5.1 — Fakes de teste**
  - **Objetivo:** implementações em memória dos ports para os testes de aplicação.
  - **Arquivos:** `tests/support/fake-gateway.ts`, `tests/support/fake-store.ts`, `tests/support/builders.ts` (builders de `PullRequest`, `Issue`, `PipelineRun`). O relógio fixo reutiliza `tests/support/fake-clock.ts` (Etapa 03) e `builders.ts` é o antigo `domain-builders.ts`, renomeado.
  - **Aceite:** o fake gateway permite programar respostas e erros por método; os builders têm defaults válidos e overrides parciais; reutilizáveis também na Etapa 07.
  - **Depende de:** T3.1, T4.1

- [x] **T5.2 — `SearchIssues` e `ListPipelineRuns`**
  - **Arquivos:** `src/application/use-cases/search-issues.ts`, `list-pipeline-runs.ts`, testes.
  - **Spec:** 02-mcp-contracts §3.1, §3.3.
  - **Aceite:** repassa filtros ao gateway; `metadata` com `source: "live"`, `fetchedAt` do `Clock`, `truncated` e `untrustedFields`; repositório fora da allowlist gera `REPOSITORY_NOT_ALLOWED` sem chamar o gateway (assert no fake).
  - **Depende de:** T5.1

- [x] **T5.3 — `GetPullRequestDetails`**
  - **Arquivos:** `src/application/use-cases/get-pull-request-details.ts`, testes.
  - **Spec:** 02-mcp-contracts §3.2; 04-risk-rules §5.
  - **Aceite:** inclui `ageDays` e `risks` calculados pelas regras de PR do domínio; PR draft sem R02/R03.
  - **Depende de:** T5.1

- [x] **T5.4 — `GetPipelineFailureSummary`**
  - **Arquivos:** `src/application/use-cases/get-pipeline-failure-summary.ts`, testes.
  - **Spec:** 02-mcp-contracts §3.4.
  - **Aceite:** run que não falhou retorna `failedJobs: []` com indicação clara; erros do gateway propagados como `DomainError`.
  - **Depende de:** T5.1

- [x] **T5.5 — `SyncRepository`**
  - **Arquivos:** `src/application/use-cases/sync-repository.ts`, testes.
  - **Spec:** 03-data-model §5; 02-mcp-contracts §3.6.
  - **Aceite:** segue a ordem do fluxo (sync run → busca → `saveSync`); respeita `scope`; `CAPABILITY_NOT_SUPPORTED` em uma coleção gera `status: "partial"` com `warnings`; falha total gera `failed` e registra o erro no store; retorna `diffFromPrevious` usando `diffSnapshots`.
  - **Depende de:** T5.1

- [ ] **T5.6 — `GetRepositoryHistory`**
  - **Arquivos:** `src/application/use-cases/get-repository-history.ts`, testes.
  - **Spec:** 02-mcp-contracts §2 (`stale`), §3.7.
  - **Aceite:** padrões de datas aplicados; `NO_LOCAL_DATA` quando vazio; `metadata.source = "local"` e `stale` calculado com `DATA_STALE_AFTER_MINUTES`.
  - **Depende de:** T5.1

- [ ] **T5.7 — `AnalyzeReleaseReadiness`**
  - **Arquivos:** `src/application/use-cases/analyze-release-readiness.ts`, testes.
  - **Spec:** 02-mcp-contracts §3.5; 04-risk-rules (completo).
  - **Aceite:** coleta PRs da base branch, issues críticas, runs recentes e último snapshot; delega a decisão ao `assessRelease` (nenhuma regra reimplementada aqui); sem snapshot, R06 entra em `rulesSkipped`; teste de cenário completo com resultado `BLOCKED` e outro com `READY`; cobertura de `src/application/` ≥ 80%.
  - **Depende de:** T5.1
