# Etapa 03 — Persistência SQLite

**Resultado:** banco local com migrations versionadas e um `IntelligenceStore` que persiste sincronizações de forma transacional e idempotente.

**Specs:** [03-data-model.md](../03-data-model.md) · [01-architecture.md](../01-architecture.md) §3

---

- [x] **T3.1 — Port `IntelligenceStore`**
  - **Objetivo:** definir a interface de persistência usada pelos casos de uso.
  - **Arquivos:** `src/application/ports.ts`.
  - **Spec:** 01-architecture §3.
  - **Aceite:** interface `IntelligenceStore` e tipos auxiliares (`SyncPayload`, `RepositoryHistory`, `DateRange`, `RepositorySummary`) definidos; também `Clock` e `Logger` (interface mínima `info/warn/error/debug`); sem implementação.
  - **Depende de:** T2.6

- [ ] **T3.2 — Conexão e runner de migrations**
  - **Objetivo:** abrir o banco com PRAGMAs corretos e aplicar migrations em ordem.
  - **Arquivos:** `src/infrastructure/database/sqlite.ts`, `src/infrastructure/database/migrations/001_init.sql`, script `db:migrate` e `postbuild` (copia `.sql` para `dist/`), `tests/integration/database/migrations.test.ts`.
  - **Spec:** 03-data-model §2–4.
  - **Aceite:** PRAGMAs aplicados e verificados em teste (`foreign_keys = 1`, `journal_mode = wal`); `user_version` incrementado por migration; migration roda em transação (uma migration inválida não deixa o schema pela metade, provado em teste); rodar duas vezes não reaplica nada; `001_init.sql` idêntico à spec.
  - **Depende de:** T1.4

- [ ] **T3.3 — Store: repositórios e sync runs**
  - **Objetivo:** registrar repositórios e o ciclo de vida de uma sincronização.
  - **Arquivos:** `src/infrastructure/database/sqlite-store.ts`, `tests/integration/database/sqlite-store.test.ts`.
  - **Spec:** 03-data-model §5 (passos 1, 2, 5 e regra de concorrência).
  - **Aceite:** `upsertRepository` idempotente; `startSync`/`finishSync`/`failSync`; sync `running` há mais de 10 min é marcado `failed`; um segundo sync concorrente (< 10 min) lança `STORAGE_ERROR`; `listRepositories` retorna `last_synced_at`.
  - **Depende de:** T3.1, T3.2

- [ ] **T3.4 — Store: `saveSync` transacional**
  - **Objetivo:** persistir issues, PRs, runs e snapshot em uma única transação.
  - **Arquivos:** `src/infrastructure/database/sqlite-store.ts`, testes de integração.
  - **Spec:** 03-data-model §5 (passo 4), §1 (o que não armazenar).
  - **Aceite:** upserts via `ON CONFLICT`; itens abertos ausentes na busca passam a `closed`; snapshot gravado com `sync_run_id`; um erro no meio (simulado) faz rollback total e nada fica persistido; **teste de idempotência**: dois `saveSync` com o mesmo payload deixam as tabelas de estado idênticas e geram diff vazio; datas gravadas em ISO UTC.
  - **Depende de:** T3.3

- [ ] **T3.5 — Store: consultas de histórico**
  - **Objetivo:** leituras para histórico, métricas e regra R05/R06.
  - **Arquivos:** `src/infrastructure/database/sqlite-store.ts`, testes de integração.
  - **Spec:** 02-mcp-contracts §3.7; 04-risk-rules §3 (R05, R06).
  - **Aceite:** `getLatestSnapshots`, `getHistory(range)` (snapshots + sync runs no intervalo, ordenados), `getRecentPipelineRuns(branch, limit)`; consultas usam os índices definidos (verificar com `EXPLAIN QUERY PLAN` em um teste ou comentário); retorno mapeado para tipos do domínio (sem linhas cruas do SQLite fora da infraestrutura).
  - **Depende de:** T3.4
