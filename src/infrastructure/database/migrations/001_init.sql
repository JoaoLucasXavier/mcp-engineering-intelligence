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
