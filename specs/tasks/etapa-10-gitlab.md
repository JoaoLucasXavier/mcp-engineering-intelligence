# Etapa 10 — Adapter GitLab

**Resultado:** repositórios `gitlab:` (gitlab.com ou self-managed) funcionando em todas as tools, **sem nenhuma mudança** em `domain/`, `application/` ou `mcp/`.

**Specs:** [00-overview.md](../00-overview.md) §4 · [01-architecture.md](../01-architecture.md) §3, §5

> Se for preciso mudar o domínio ou os casos de uso para encaixar o GitLab, pare: o port está vazando detalhes do GitHub. Ajuste o port e a spec primeiro, em uma tarefa separada.

---

- [ ] **T10.1 — Fixtures GitLab**
  - **Arquivos:** `tests/fixtures/gitlab/*.json`.
  - **Aceite:** issues, merge requests, detalhe de MR (com `changes_count`/diff stats), approvals, pipelines, jobs com falha e trace de job com um token falso `glpat-…`; origem documentada no README das fixtures.

- [ ] **T10.2 — Mapper GitLab**
  - **Arquivos:** `src/infrastructure/providers/gitlab/gitlab.mapper.ts`, testes unitários.
  - **Aceite:** `iid` vira `number`; MR `opened/closed/merged` mapeado para o domínio; `draft` (ou título `Draft:`) detectado; aprovação vem de `approved`/`approved_by`; status de pipeline normalizado (`success`, `failed`→`failure`, `running|pending|created`→`in_progress`, `canceled|skipped`→`cancelled`); textos sanitizados.
  - **Depende de:** T10.1

- [ ] **T10.3 — Gateway GitLab**
  - **Arquivos:** `src/infrastructure/providers/gitlab/gitlab.gateway.ts`, `tests/integration/providers/gitlab.gateway.test.ts`.
  - **Aceite:** project ID = `encodeURIComponent(path)`; endpoints `/projects/:id/issues`, `/merge_requests`, `/merge_requests/:iid`, `/merge_requests/:iid/approvals`, `/pipelines`, `/pipelines/:id/jobs`, `/jobs/:id/trace`; `assignee=none` → `assignee_id=None`; header `PRIVATE-TOKEN`; base URL de `GITLAB_API_URL`; **passa na suite `runGatewayContract`**.
  - **Depende de:** T10.2, T4.7

- [ ] **T10.4 — Registro e validação ponta a ponta**
  - **Arquivos:** `src/compose.ts` (`makeGateways`), `tests/contract/tools.test.ts` (caso GitLab), `docs/claude-code-setup.md`.
  - **Aceite:** gateway registrado quando `GITLAB_TOKEN` existe (stdio) ou quando a requisição traz `X-GitLab-Token` (http), com um caso em `tests/contract/http.test.ts`; um teste de contrato usando `provider: "gitlab"` com path aninhado; validação manual em um projeto GitLab real (registrar resultado no doc).
  - **Depende de:** T10.3
