# Etapa 08 — Modo remoto: Streamable HTTP com credenciais por requisição

**Resultado:** o mesmo servidor roda em dois modos. O stdio local continua exatamente como está. O novo modo `http` atende vários usuários via Streamable HTTP: cada requisição traz o token e a allowlist do próprio usuário, e o servidor não guarda nenhum segredo nem estado entre requisições.

**Specs:** [01-architecture.md](../01-architecture.md) §1, §5, §7 · [02-mcp-contracts.md](../02-mcp-contracts.md) §6 · [05-security-observability.md](../05-security-observability.md) §8 · [06-testing.md](../06-testing.md) §2–3

> Regra da etapa: **nada muda no modo stdio.** Os testes de contrato e o smoke test stdio da Etapa 07 continuam passando sem alteração. Se uma tarefa exigir mudar o comportamento local, pare e ajuste a spec primeiro.

---

- [ ] **T8.1 — Configuração do modo de transporte**
  - **Objetivo:** `env.ts` valida os dois modos e impede que um servidor remoto suba com segredos do operador.
  - **Arquivos:** `src/config/env.ts`, `.env.example`, `tests/unit/config/env.test.ts`.
  - **Spec:** 01-architecture §5 e §7.
  - **Aceite:** novas variáveis `MCP_TRANSPORT` (`stdio` | `http`, padrão `stdio`), `PORT`, `HOST`, `HTTP_ALLOWED_HOSTS`, `HTTP_TRUST_PROXY` e `HTTP_RATE_LIMIT_PER_MINUTE`, com os padrões da tabela; em `stdio`, as regras atuais ficam idênticas; em `http`, `REPOSITORIES` deixa de ser obrigatória, e `REPOSITORIES` ou qualquer `*_TOKEN` definido **encerra o processo** com mensagem clara (sem valores); `Env` vira uma união discriminada por `MCP_TRANSPORT`; testes cobrem os dois modos e a recusa de token no modo `http`.

- [ ] **T8.2 — Credenciais por requisição**
  - **Objetivo:** ler token(s) e allowlist dos headers HTTP, com validação e sem vazar valores.
  - **Arquivos:** `src/http/request-credentials.ts`, `eslint.config.js`, `tests/unit/http/request-credentials.test.ts`.
  - **Spec:** 02-mcp-contracts §6.2; 05-security-observability §8.
  - **Aceite:** `parseRequestCredentials(headers)` devolve `{ tokens: Partial<Record<Provider, string>>, allowlist: RepositoryRef[] }`; headers `X-GitHub-Token`, `X-GitLab-Token`, `X-Bitbucket-Token` (case-insensitive, máx. 512 chars, sem espaços nem caracteres de controle) e `X-MCP-Repositories` (mesmo formato de `REPOSITORIES`, máx. 20 entradas, cada uma via `parseRepositoryRef`); header ausente = provedor sem token / allowlist vazia; header malformado lança `DomainError('VALIDATION_ERROR')` cuja mensagem cita **o nome** do header e nunca o valor; testes com token falso confirmam que ele não aparece em nenhuma mensagem de erro; `no-restricted-imports` passa a impedir que `domain/` e `application/` importem `http/` e `compose.ts` (01-architecture §1, regra 7).
  - **Depende de:** T8.1

- [ ] **T8.3 — Composição compartilhada e catálogo sem histórico**
  - **Objetivo:** montar casos de uso e servidor MCP a partir de credenciais, com ou sem SQLite, sem duplicar a fiação entre os modos.
  - **Arquivos:** `src/compose.ts`, `src/index.ts`, `src/mcp/server.ts`, `src/mcp/prompts/prepare-release-report.ts`, `src/application/ports.ts` (`GatewayRegistry`), `src/application/use-cases/analyze-release-readiness.ts`, `src/application/use-cases/common.ts`, testes unitários e de contrato.
  - **Spec:** 01-architecture §1 (regra 5) e §3; 02-mcp-contracts §6.1.
  - **Aceite:** `compose.ts` exporta `makeGateways(tokens, options)` e `buildServer({ registry, store?, allowlist, hints, ... })`, e `index.ts` (stdio) passa a usá-los sem mudar o comportamento; sem `store`, `createServer` registra só o catálogo remoto (5 tools, 2 resources, 3 prompts; §6.1) e `prepare_release_report` omite o passo de `get_repository_history`; `AnalyzeReleaseReadiness` aceita `store` opcional e, sem ele, R06 vai para `rulesSkipped` com o motivo `local history is not available on the remote server`; os hints de `AUTH_ERROR` (registry) e `REPOSITORY_NOT_ALLOWED` (allowlist vazia) vêm da composição, de modo que o modo remoto cita os headers e o local cita as variáveis de ambiente (a camada `application/` não conhece HTTP); um teste de contrato em memória valida o catálogo remoto.
  - **Depende de:** T8.2

- [ ] **T8.4 — Servidor HTTP**
  - **Objetivo:** expor `POST /mcp` (Streamable HTTP stateless) e `GET /healthz`, com as proteções de borda.
  - **Arquivos:** `src/http/server.ts`, `src/http/rate-limit.ts`, `src/index.ts`, `package.json` (`@modelcontextprotocol/node`), `AGENTS.md` (versões fixadas), testes unitários do rate limit.
  - **Spec:** 01-architecture §7; 02-mcp-contracts §6.3–6.4; 05-security-observability §5 e §8.
  - **Aceite:** `node:http` + `createMcpHandler(factory, { legacy: 'stateless', maxRequestBodySize: 1 MiB })` adaptado com `toNodeHandler` de `@modelcontextprotocol/node` (versão exata fixada; sem Express); a factory lê os headers de `ctx.requestInfo`, chama `parseRequestCredentials` e monta **um servidor novo por requisição** via `buildServer` (gateways com o token daquela requisição, sem `store`); a ordem das checagens e os status HTTP seguem §6.4; `index.ts` em modo `http` não abre o SQLite, loga `server started` com a porta efetiva e encerra com `SIGTERM`/`SIGINT` (fecha o `http.Server` e chama `handler.close()`); um log de acesso por requisição (§5) sem headers, token, IP nem corpo.
  - **Depende de:** T8.3

- [ ] **T8.5 — Testes de contrato via HTTP**
  - **Objetivo:** provar o isolamento entre usuários e as proteções de borda com um cliente MCP real sobre HTTP.
  - **Arquivos:** `tests/contract/http.test.ts`, `tests/contract/http-helpers.ts`.
  - **Spec:** 06-testing §3 (casos do modo remoto).
  - **Aceite:** servidor em `127.0.0.1` na porta `0`, com `makeGateways` substituído por fakes que registram o token recebido; cliente `Client` + transporte Streamable HTTP do `@modelcontextprotocol/client` com headers; todos os casos de 06-testing §3 ("Modo remoto") passam, incluindo dois clientes simultâneos com tokens e allowlists diferentes, em que cada fake só recebe o token do seu cliente; um token falso nunca aparece nas respostas nem nos logs capturados.
  - **Depende de:** T8.4

- [ ] **T8.6 — Smoke test do build em modo HTTP**
  - **Objetivo:** validar `dist/index.js` real em modo `http`, como o deploy vai rodar.
  - **Arquivos:** `tests/contract/http-smoke.test.ts`.
  - **Spec:** 06-testing §2.
  - **Aceite:** inicia `node dist/index.js` com `MCP_TRANSPORT=http`, `PORT=0` e nenhum token; lê a porta do log `server started` (stderr); `GET /healthz` → 200; `tools/list` via HTTP → 5 tools; encerra com `SIGTERM` e código 0. Pulado (como o smoke stdio) quando não há build.
  - **Depende de:** T8.4
