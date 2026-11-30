# Etapa 02 — Domínio e regras de risco

**Resultado:** todo o núcleo de regras de negócio implementado como funções puras e 100% testável sem rede, banco ou MCP.

**Specs:** [00-overview.md](../00-overview.md) §4 · [04-risk-rules.md](../04-risk-rules.md) · [05-security-observability.md](../05-security-observability.md) §3

---

- [x] **T2.1 — Entidades e erros do domínio**
  - **Objetivo:** tipos neutros de provedor usados por todas as camadas.
  - **Arquivos:** `src/domain/entities.ts`, `src/domain/errors.ts`.
  - **Spec:** 00-overview §4; 02-mcp-contracts §2 (códigos de erro).
  - **Aceite:** tipos `Provider`, `Issue`, `PullRequest`, `PullRequestDetails`, `Review`/`ChecksSummary`, `PipelineRun`, `PipelineStatus`, `PipelineFailure`, `RepositorySnapshot`, `SnapshotDiff`, `Page<T>`; classe `DomainError(code, message, { retryable, hint })` com `code` tipado pelos códigos da spec; sem dependências externas além do TypeScript.

- [x] **T2.2 — Value object `RepositoryRef` e allowlist**
  - **Objetivo:** parse e validação de `provider:path` e verificação contra a allowlist.
  - **Arquivos:** `src/domain/repository-ref.ts`, `tests/unit/domain/repository-ref.test.ts`.
  - **Spec:** 02-mcp-contracts §1 (regex do `repository`); 05-security §1.
  - **Aceite:** `parseRepositoryRef("gitlab:group/sub/proj")` funciona; rejeita `..`, espaços, barras duplas e path vazio; `assertAllowed(ref, allowlist)` lança `REPOSITORY_NOT_ALLOWED` com a allowlist no `hint`; comparação case-insensitive para GitHub e Bitbucket e case-sensitive para GitLab (documentar no código o motivo); `env.ts` (T1.5) passa a usar este parse.
  - **Depende de:** T2.1

- [x] **T2.3 — Sanitização de conteúdo externo**
  - **Objetivo:** função pura que neutraliza texto de terceiros.
  - **Arquivos:** `src/domain/sanitize.ts`, `tests/unit/domain/sanitize.test.ts`.
  - **Spec:** 05-security §3.
  - **Aceite:** remove caracteres de controle e bidi; trunca por tipo (title/description/log) e informa se truncou; redige todos os padrões listados e os valores exatos de segredos recebidos por parâmetro; `extractLogExcerpt(log)` implementa a regra de 02-mcp-contracts §3.4; testes com um payload de prompt injection e um token falso `ghp_…`.

- [ ] **T2.4 — Regras de PR (R01, R02, R03, R07)**
  - **Objetivo:** regras determinísticas aplicáveis a uma Pull Request.
  - **Arquivos:** `src/domain/risk/rules.ts`, `src/domain/risk/types.ts`, `tests/unit/domain/risk/pr-rules.test.ts`.
  - **Spec:** 04-risk-rules §2–3.
  - **Aceite:** cada regra recebe `(pr, thresholds, now)` e retorna `RiskFinding | null`; drafts tratados conforme a spec; `ageDays` calculado com `floor`; os 4 testes obrigatórios por regra (04-risk-rules §6).
  - **Depende de:** T2.1

- [ ] **T2.5 — Regras de repositório (R04, R05, R06)**
  - **Objetivo:** regras sobre issues, histórico de pipeline e snapshots.
  - **Arquivos:** `src/domain/risk/rules.ts`, `tests/unit/domain/risk/repo-rules.test.ts`.
  - **Spec:** 04-risk-rules §3 (notas de R05 e R06).
  - **Aceite:** R04 com labels case-insensitive; R05 ignora runs `in_progress`/`cancelled` e retorna "skipped" quando há runs insuficientes; R06 retorna "skipped" sem snapshot anterior e respeita o piso de 5 PRs; os 4 testes obrigatórios por regra.
  - **Depende de:** T2.4

- [ ] **T2.6 — Agregador `assessRelease` e diff de snapshots**
  - **Objetivo:** combinar regras em um resultado único e comparar snapshots.
  - **Arquivos:** `src/domain/risk/assess-release.ts`, `src/domain/snapshot.ts`, testes correspondentes.
  - **Spec:** 04-risk-rules §4; 02-mcp-contracts §3.5 e §3.7 (`SnapshotDiff`); 03-data-model §4 (`repository_snapshots`).
  - **Aceite:** `assessRelease(input)` retorna `{ status, summary, findings, rulesEvaluated, rulesSkipped, policyVersion }` com ordenação determinística; `buildSnapshot(issues, prs, runs, thresholds, now)` calcula os indicadores agregados (inclui mediana de idade); `diffSnapshots(prev, curr)` lista apenas as métricas que mudaram; tabela de casos para o status agregado; cobertura de `src/domain/` ≥ 90%.
  - **Depende de:** T2.5
