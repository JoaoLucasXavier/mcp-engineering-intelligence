# 03 — Modelo de dados (SQLite)

## 1. Princípios

- O SQLite é um **cache histórico**, não a fonte da verdade. A fonte é sempre o provedor.
- O SQLite existe só no **modo local** (stdio). No modo remoto o processo não abre o banco e as capacidades de histórico não são registradas ([02-mcp-contracts.md](02-mcp-contracts.md) §6.1). Histórico remoto com isolamento por usuário fica para o backlog (PostgreSQL, v1.2).
- Guardar só o necessário para análise. **Não** armazenar diffs, comentários, descrições completas nem logs. Para esses dados, guardar o `url` de origem.
- Datas em ISO-8601 UTC (`TEXT`). Ex.: `2026-11-25T20:00:00.000Z`.
- Nenhum token ou credencial no banco.
- Estado atual (`issues`, `pull_requests`) é feito com **upsert**. Histórico é feito com **snapshot agregado** por sincronização (`repository_snapshots`). `pipeline_runs` são imutáveis e ficam acumulados.

> Decisão (ADR-005): snapshots **agregados** por sync, em vez de uma cópia de cada issue/PR a cada sync. Cobrem os requisitos (evolução de métricas, comparação entre syncs) com uma fração do volume e da complexidade.

## 2. Conexão

Em `infrastructure/database/sqlite.ts`, ao abrir:

```sql
PRAGMA journal_mode = WAL;     -- leituras concorrentes durante sync
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;    -- espera até 5s por lock antes de STORAGE_ERROR
PRAGMA synchronous = NORMAL;
```

O diretório de `DATABASE_PATH` é criado se não existir.

## 3. Migrations

- Arquivos `src/infrastructure/database/migrations/NNN_descricao.sql`, aplicados em ordem.
- Versão controlada por `PRAGMA user_version`. Cada migration roda em transação e incrementa a versão.
- Executadas automaticamente na inicialização do servidor e via `pnpm run db:migrate`.
- Migrations aplicadas são **imutáveis**. Toda mudança entra como uma nova migration.
- O build copia os `.sql` para `dist/` (script `postbuild`).

## 4. Schema (`001_init.sql`)

```sql
CREATE TABLE repositories (
  id              INTEGER PRIMARY KEY,
  provider        TEXT NOT NULL CHECK (provider IN ('github','gitlab','bitbucket')),
  path            TEXT NOT NULL,              -- owner/repo | group/sub/proj | workspace/repo
  default_branch  TEXT,
  web_url         TEXT,
  created_at      TEXT NOT NULL,
  last_synced_at  TEXT,
  UNIQUE (provider, path)
);

CREATE TABLE issues (
  id              INTEGER PRIMARY KEY,
  repository_id   INTEGER NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  number          INTEGER NOT NULL,
  title           TEXT NOT NULL,              -- sanitizado, máx. 200 chars
  state           TEXT NOT NULL CHECK (state IN ('open','closed')),
  labels          TEXT NOT NULL DEFAULT '[]', -- JSON array
  assignees       TEXT NOT NULL DEFAULT '[]', -- JSON array
  author          TEXT,
  url             TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  closed_at       TEXT,
  synced_at       TEXT NOT NULL,
  UNIQUE (repository_id, number)
);
CREATE INDEX idx_issues_repo_state ON issues (repository_id, state, updated_at);

CREATE TABLE pull_requests (
  id              INTEGER PRIMARY KEY,
  repository_id   INTEGER NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  number          INTEGER NOT NULL,
  title           TEXT NOT NULL,
  state           TEXT NOT NULL CHECK (state IN ('open','closed','merged')),
  draft           INTEGER NOT NULL DEFAULT 0,
  author          TEXT,
  source_branch   TEXT NOT NULL,
  target_branch   TEXT NOT NULL,
  additions       INTEGER,
  deletions       INTEGER,
  approved        INTEGER,                    -- 0/1/NULL (desconhecido)
  checks_state    TEXT CHECK (checks_state IN ('success','failure','pending','none')),
  url             TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  closed_at       TEXT,
  synced_at       TEXT NOT NULL,
  UNIQUE (repository_id, number)
);
CREATE INDEX idx_prs_repo_state ON pull_requests (repository_id, state, target_branch);

CREATE TABLE pipeline_runs (
  id              INTEGER PRIMARY KEY,
  repository_id   INTEGER NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  external_id     TEXT NOT NULL,              -- id do provedor (string: Bitbucket usa UUID)
  name            TEXT,
  branch          TEXT,
  commit_sha      TEXT,
  status          TEXT NOT NULL CHECK (status IN ('success','failure','in_progress','cancelled')),
  started_at      TEXT,
  finished_at     TEXT,
  duration_seconds INTEGER,
  url             TEXT NOT NULL,
  synced_at       TEXT NOT NULL,
  UNIQUE (repository_id, external_id)
);
CREATE INDEX idx_runs_repo_branch_time ON pipeline_runs (repository_id, branch, started_at DESC);

CREATE TABLE sync_runs (
  id              INTEGER PRIMARY KEY,
  repository_id   INTEGER NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  scope           TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('running','success','partial','failed')),
  started_at      TEXT NOT NULL,
  finished_at     TEXT,
  duration_ms     INTEGER,
  issues_count    INTEGER NOT NULL DEFAULT 0,
  prs_count       INTEGER NOT NULL DEFAULT 0,
  runs_count      INTEGER NOT NULL DEFAULT 0,
  api_calls       INTEGER NOT NULL DEFAULT 0,
  rate_limit_remaining INTEGER,
  error_code      TEXT,
  error_message   TEXT                        -- mensagem sanitizada, sem segredos
);
CREATE INDEX idx_sync_runs_repo_time ON sync_runs (repository_id, started_at DESC);

CREATE TABLE repository_snapshots (
  id                          INTEGER PRIMARY KEY,
  repository_id               INTEGER NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  sync_run_id                 INTEGER NOT NULL UNIQUE REFERENCES sync_runs(id) ON DELETE CASCADE,
  taken_at                    TEXT NOT NULL,
  open_issues                 INTEGER NOT NULL,
  critical_unassigned_issues  INTEGER NOT NULL,
  open_pull_requests          INTEGER NOT NULL,
  draft_pull_requests         INTEGER NOT NULL,
  unapproved_pull_requests    INTEGER NOT NULL,
  failing_pull_requests       INTEGER NOT NULL,
  median_pr_age_days          REAL,
  failed_runs_last_50         INTEGER NOT NULL
);
CREATE INDEX idx_snapshots_repo_time ON repository_snapshots (repository_id, taken_at DESC);
```

## 5. Fluxo de sincronização (`sync_repository`)

1. Valida a allowlist e faz upsert em `repositories`.
2. Insere `sync_runs` com `status = 'running'` (fora da transação de dados, para registrar falhas).
3. Busca dados no provedor (fora da transação; I/O de rede não segura lock do banco).
4. **Em uma transação:**
   - upsert de `issues` e `pull_requests` (`INSERT ... ON CONFLICT (repository_id, number) DO UPDATE`);
   - itens locais com `state = 'open'` que não vieram na busca de abertos passam a `closed`. Exceção: PRs, que ficam `closed` até o provedor indicar `merged`, quando conhecido;
   - `INSERT ... ON CONFLICT DO UPDATE` em `pipeline_runs` (runs em andamento mudam de status);
   - calcula e insere `repository_snapshots`;
   - atualiza `sync_runs` (status, contagens, duração) e `repositories.last_synced_at`.
5. Falha na busca ou na transação: rollback dos dados e `sync_runs.status = 'failed'` com `error_code`.

**Idempotência:** rodar o sync duas vezes sem mudança no provedor deixa as tabelas de estado idênticas e gera um novo snapshot com os mesmos números (diff vazio). Esse comportamento precisa de um teste de integração.

**Concorrência:** um sync por repositório por vez. Um sync que encontra outro `running` há menos de 10 minutos retorna `STORAGE_ERROR` com hint. Um `running` mais antigo que isso é marcado como `failed` (processo morto).

## 6. Retenção

Sem limpeza automática na v1.0. O volume esperado é baixo (snapshots agregados + até 50 runs por sync com upsert). Documentado como item de roadmap.
