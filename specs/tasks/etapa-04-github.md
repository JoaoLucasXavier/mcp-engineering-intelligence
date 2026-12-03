# Etapa 04 — Cliente HTTP e adapter GitHub

**Resultado:** um cliente HTTP robusto e reutilizável e o adapter GitHub implementando o port `CodeHostGateway`, testado com fixtures e sem rede.

**Specs:** [01-architecture.md](../01-architecture.md) §3 · [05-security-observability.md](../05-security-observability.md) §4 · [06-testing.md](../06-testing.md) §2 · [00-overview.md](../00-overview.md) §4

---

- [x] **T4.1 — Port `CodeHostGateway` e `GatewayRegistry`**
  - **Objetivo:** contrato único que os três adapters implementam.
  - **Arquivos:** `src/application/ports.ts`.
  - **Spec:** 01-architecture §3.
  - **Aceite:** interface com os 5 métodos e os tipos de filtro (`IssueFilter`, `PullRequestFilter`, `PipelineFilter`); `GatewayRegistry.get(provider)` lança `AUTH_ERROR` com hint quando o provedor não está configurado.
  - **Depende de:** T2.1

- [x] **T4.2 — `http-client.ts`**
  - **Objetivo:** wrapper de `fetch` com timeout, retry, paginação e mapeamento de erros.
  - **Arquivos:** `src/infrastructure/http/http-client.ts`, `tests/integration/http/http-client.test.ts`.
  - **Spec:** 05-security §4.
  - **Aceite:** `fetch` injetável; timeout gera `TIMEOUT`; retry só em 5xx/rede/429 curto (máx. 2 tentativas extras, backoff com jitter e `sleep` injetável para teste rápido); 401/403/404/429 mapeados para os códigos da spec; lê headers de rate limit e expõe `rateLimitRemaining` e `apiCalls`; helper de paginação por `Link` e por `next` com parada no `limit`; nenhuma mensagem de erro contém headers ou token (teste dedicado).
  - **Depende de:** T2.1

- [ ] **T4.3 — Fixtures GitHub**
  - **Objetivo:** payloads reais e anonimizados para testes.
  - **Arquivos:** `tests/fixtures/github/*.json`.
  - **Aceite:** fixtures para: lista de issues (incluindo um item que é PR, que deve ser filtrado), lista de PRs, detalhe de PR, reviews, check-runs, commit status combinado, workflow runs, jobs de um run com falha, log de job (texto) contendo um token falso. Origem documentada em `tests/fixtures/README.md` (endpoint e data da captura). Sem dados pessoais reais.

- [ ] **T4.4 — Mapper GitHub**
  - **Objetivo:** converter payloads `unknown` do GitHub em entidades do domínio.
  - **Arquivos:** `src/infrastructure/providers/github/github.mapper.ts`, `tests/unit/infrastructure/github.mapper.test.ts`.
  - **Spec:** 00-overview §4; 02-mcp-contracts §3 (campos de saída); 05-security §3.
  - **Aceite:** cada payload validado com schema Zod mínimo (só os campos usados; `passthrough` não é necessário); issues com `pull_request` excluídas; `checks.state` combina check-runs e commit status (qualquer falha → `failure`; algum pendente → `pending`); status de workflow normalizado; textos passam por `sanitize`; `linkedIssues` extraídos de `closes|fixes|resolves #N`.
  - **Depende de:** T2.3, T4.3

- [ ] **T4.5 — Gateway GitHub: issues e pull requests**
  - **Objetivo:** implementar `listIssues`, `listPullRequests` e `getPullRequest`.
  - **Arquivos:** `src/infrastructure/providers/github/github.gateway.ts`, `tests/integration/providers/github.gateway.test.ts`.
  - **Aceite:** endpoints fixos (`/repos/{owner}/{repo}/issues`, `/pulls`, `/pulls/{n}`, `/pulls/{n}/reviews`, `/commits/{sha}/check-runs`, `/commits/{sha}/status`); filtro de labels e `assignee=none` repassados à API; respeita `limit`; aprovação = última review de cada revisor é `APPROVED` e nenhuma está em `CHANGES_REQUESTED`; testes com fetch falso roteado para fixtures.
  - **Depende de:** T4.1, T4.2, T4.4

- [ ] **T4.6 — Gateway GitHub: pipelines**
  - **Objetivo:** implementar `listPipelineRuns` e `getPipelineFailure`.
  - **Arquivos:** `src/infrastructure/providers/github/github.gateway.ts`, testes de integração.
  - **Spec:** 02-mcp-contracts §3.3–3.4.
  - **Aceite:** `/actions/runs` com filtros `branch` e `status`; `getPipelineFailure` busca `/actions/runs/{id}/jobs`, seleciona jobs com `conclusion = failure`, baixa `/actions/jobs/{id}/logs` (segue o redirect) e aplica `extractLogExcerpt` + redação; teste confirma que o token falso da fixture de log sai como `[REDACTED]`.
  - **Depende de:** T4.5

- [ ] **T4.7 — Suite compartilhada de contrato de gateway**
  - **Objetivo:** asserções reutilizáveis que todo adapter precisa passar.
  - **Arquivos:** `tests/integration/providers/gateway-contract.ts`, uso no teste do GitHub.
  - **Spec:** 06-testing §2.
  - **Aceite:** função `runGatewayContract(name, makeGateway)` cobre: tipos de retorno válidos, respeito ao `limit`, `NOT_FOUND` para PR inexistente, status de pipeline normalizado, textos sanitizados; o adapter GitHub passa na suite.
  - **Depende de:** T4.6
