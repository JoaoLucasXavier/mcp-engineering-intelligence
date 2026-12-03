# Etapa 11 — Adapter Bitbucket

**Resultado:** repositórios `bitbucket:` (Bitbucket Cloud) funcionando em todas as tools. Capacidades ausentes são reportadas com `CAPABILITY_NOT_SUPPORTED`.

**Specs:** [00-overview.md](../00-overview.md) §4 · [01-architecture.md](../01-architecture.md) §3, §5

> Mesma regra da Etapa 10: nenhuma mudança em `domain/`, `application/` ou `mcp/`.

---

- [ ] **T11.1 — Fixtures Bitbucket**
  - **Arquivos:** `tests/fixtures/bitbucket/*.json`.
  - **Aceite:** issues, resposta 404 de issue tracker desabilitado, pull requests (com `participants`), diffstat, commit statuses, pipelines, steps e log de step com um token falso; origem documentada.

- [ ] **T11.2 — Mapper Bitbucket**
  - **Arquivos:** `src/infrastructure/providers/bitbucket/bitbucket.mapper.ts`, testes unitários.
  - **Aceite:** PR `OPEN/MERGED/DECLINED/SUPERSEDED` mapeado; aprovação = algum participante com `approved: true` e nenhum com `state: changes_requested`; additions/deletions somados do diffstat; checks a partir de commit statuses (`SUCCESSFUL/FAILED/INPROGRESS/STOPPED`); pipeline `state.name` + `state.result.name` normalizados; `run_id` aceita UUID com chaves; textos sanitizados.
  - **Depende de:** T11.1

- [ ] **T11.3 — Gateway Bitbucket**
  - **Arquivos:** `src/infrastructure/providers/bitbucket/bitbucket.gateway.ts`, `tests/integration/providers/bitbucket.gateway.test.ts`.
  - **Aceite:** endpoints `/repositories/{ws}/{repo}/issues`, `/pullrequests`, `/pullrequests/{id}`, `/pullrequests/{id}/diffstat`, `/commit/{sha}/statuses`, `/pipelines` (ordenado por `-created_on`), `/pipelines/{uuid}/steps`, `/steps/{uuid}/log`; paginação por `next`; issue tracker desabilitado (404 em `/issues` com repo existente) → `CAPABILITY_NOT_SUPPORTED`; autenticação Bearer; **passa na suite `runGatewayContract`** (com ajuste explícito para o caso de capacidade ausente).
  - **Depende de:** T11.2, T4.7

- [ ] **T11.4 — Registro e validação ponta a ponta**
  - **Arquivos:** `src/compose.ts` (`makeGateways`), `tests/contract/tools.test.ts` (caso Bitbucket), `docs/claude-code-setup.md`.
  - **Aceite:** gateway registrado quando `BITBUCKET_TOKEN` existe (stdio) ou quando a requisição traz `X-Bitbucket-Token` (http), com um caso em `tests/contract/http.test.ts`; teste de contrato com `provider: "bitbucket"`; teste de `sync_repository` com issues indisponíveis retornando `partial`; validação manual em um repositório Bitbucket real.
  - **Depende de:** T11.3
