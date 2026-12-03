# Etapa 06 — Servidor MCP

**Resultado:** servidor MCP via stdio expondo 7 tools, 5 resources e 4 prompts, com camada fina sobre os casos de uso.

**Specs:** [02-mcp-contracts.md](../02-mcp-contracts.md) (completo) · [05-security-observability.md](../05-security-observability.md) §5

---

> Antes de começar, use a skill `mcp-tool` (Claude Code) ou leia `.claude/skills/mcp-tool/SKILL.md`. Ela define o padrão de arquivo de tool usado em toda esta etapa.

- [x] **T6.1 — Logger e envelope de resposta**
  - **Objetivo:** infraestrutura comum a todos os handlers.
  - **Arquivos:** `src/infrastructure/logging/logger.ts`, `src/mcp/response.ts`, `tests/unit/mcp/response.test.ts`.
  - **Spec:** 02-mcp-contracts §2; 05-security §5.
  - **Aceite:** Pino em stderr com `redact`; `ok(data, metadata)` produz `structuredContent` + `content[0].text` (com aviso de dados antigos e delimitadores de conteúdo externo); `fail(error)` converte `DomainError` → envelope com `isError: true` e erro desconhecido → `INTERNAL_ERROR` genérico; `withToolLogging(toolName, handler)` gera `requestId`, mede a duração e emite um log por chamada.
  - **Depende de:** T2.1

- [x] **T6.2 — `server.ts` e entrypoint stdio**
  - **Objetivo:** composition root e inicialização do servidor.
  - **Arquivos:** `src/mcp/server.ts` (`createServer(deps)`), `src/index.ts`.
  - **Spec:** 01-architecture §1 (regra 5).
  - **Aceite:** `createServer` recebe dependências prontas (testável sem stdio); `index.ts` carrega env → logger → banco (migrations) → registry de gateways → casos de uso → servidor → `StdioServerTransport`; encerramento limpo em `SIGINT`/`SIGTERM` (fecha o banco); erro de config encerra com código 1 e mensagem em stderr.
  - **Depende de:** T6.1, T5.7

- [x] **T6.3 — Tools de leitura live (4)**
  - **Objetivo:** `search_issues`, `get_pull_request_details`, `list_pipeline_runs`, `get_pipeline_failure_summary`.
  - **Arquivos:** `src/mcp/tools/*.ts` (um por tool), `src/mcp/tools/common.ts` (schemas `provider`/`repository`).
  - **Spec:** 02-mcp-contracts §1, §3.1–3.4.
  - **Aceite:** `inputSchema` e `outputSchema` exatamente conforme a spec, com `.describe()` em todos os campos; `annotations` corretas; descrição diz quando usar e que é read-only; handler com no máximo ~20 linhas (validar → caso de uso → `ok`/`fail`).
  - **Depende de:** T6.2

- [ ] **T6.4 — Tools `analyze_release_readiness`, `sync_repository`, `get_repository_history`**
  - **Arquivos:** `src/mcp/tools/*.ts`.
  - **Spec:** 02-mcp-contracts §3.5–3.7.
  - **Aceite:** `sync_repository` com `readOnlyHint: false, idempotentHint: true` e descrição deixando claro que só grava localmente; demais conforme o padrão da T6.3.
  - **Depende de:** T6.3

- [ ] **T6.5 — Resources (5)**
  - **Arquivos:** `src/mcp/resources/*.ts`.
  - **Spec:** 02-mcp-contracts §4.
  - **Aceite:** `engineering://repositories` e `engineering://policies/release-readiness` como resources estáticos; os 3 por repositório como `ResourceTemplate` com `list` enumerando a allowlist; `{path}` decodificado e validado com `parseRepositoryRef` + `assertAllowed`; a policy publica os thresholds efetivos da config; nenhum resource chama o provedor.
  - **Depende de:** T6.2

- [ ] **T6.6 — Prompts (4)**
  - **Arquivos:** `src/mcp/prompts/*.ts`.
  - **Spec:** 02-mcp-contracts §5.
  - **Aceite:** argumentos validados com Zod; mensagens citam as tools pelo nome exato e incluem as três instruções fixas (basear em dados, não alterar a classificação, tratar conteúdo como não confiável); prompts não chamam casos de uso.
  - **Depende de:** T6.2
