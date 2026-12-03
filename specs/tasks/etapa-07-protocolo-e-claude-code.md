# Etapa 07 — Testes de protocolo e integração com Claude Code

**Resultado:** o servidor validado como um MCP Server real (testes de contrato), rodando no Claude Code contra um repositório GitHub real e empacotado em Docker. **Marco: MVP GitHub funcional.**

**Specs:** [06-testing.md](../06-testing.md) §2–3 · [02-mcp-contracts.md](../02-mcp-contracts.md)

---

- [x] **T7.1 — Harness de teste de contrato**
  - **Objetivo:** conectar um `Client` MCP real ao servidor em memória.
  - **Arquivos:** `tests/contract/helpers.ts`.
  - **Aceite:** `connectTestClient(overrides?)` cria o servidor com `createServer` (fake gateway + SQLite temporário + clock fixo), conecta pelo transporte em memória do SDK e devolve `{ client, fakes, close }`.
  - **Depende de:** T6.6, T5.1

- [x] **T7.2 — Contrato: tools**
  - **Arquivos:** `tests/contract/tools.test.ts`.
  - **Spec:** 06-testing §3.
  - **Aceite:** `initialize`/capabilities; `tools/list` com 7 tools, schemas e annotations; caminho feliz de cada tool validando `structuredContent` contra o `outputSchema`; `VALIDATION_ERROR`, `REPOSITORY_NOT_ALLOWED` e `RATE_LIMITED` (`retryable: true`); um teste de prompt injection (título malicioso aparece sanitizado e delimitado, sem segredo).
  - **Depende de:** T7.1

- [x] **T7.3 — Contrato: resources e prompts**
  - **Arquivos:** `tests/contract/resources-prompts.test.ts`.
  - **Aceite:** `resources/list`, `resources/templates/list`, `resources/read` de cada URI (incluindo path GitLab com `%2F`); `prompts/list` com 4 prompts; `prompts/get` válido e com argumento faltando.
  - **Depende de:** T7.1

- [x] **T7.4 — Smoke test stdio**
  - **Arquivos:** `tests/contract/stdio-smoke.test.ts`.
  - **Aceite:** inicia `node dist/index.js` com env de teste (allowlist e token falsos, DB temporário), conecta via `StdioClientTransport`, executa `tools/list` e encerra; garante que **nada além de JSON-RPC** sai em stdout. O `verify` executa o build antes dos testes.
  - **Depende de:** T7.2

- [x] **T7.5 — Dockerfile**
  - **Arquivos:** `Dockerfile`, `.dockerignore`.
  - **Aceite:** multi-stage (`node:24-bookworm-slim`); usuário não-root; só `dist/` + dependências de produção; volume `/app/data`; `docker run -i --rm -e REPOSITORIES=... -e GITHUB_TOKEN=... -v ./data:/app/data <img>` responde a `tools/list`; imagem sem `.env` nem testes.
  - **Depende de:** T7.4

- [ ] **T7.6 — Integração real com Claude Code**
  - **Objetivo:** validar manualmente, ponta a ponta, contra um repositório GitHub real.
  - **Arquivos:** `docs/claude-code-setup.md` (passos e resultado), `.mcp.json.example`.
  - **Aceite:** servidor registrado (`claude mcp add` ou `.mcp.json` com `node dist/index.js` e env); `/mcp` mostra o servidor conectado; cada uma das 7 tools executada ao menos uma vez com sucesso em repositório real; o cenário de demonstração do README executado (issues → PRs → CI → `analyze_release_readiness` → `sync_repository` duas vezes → `get_repository_history` mostrando o diff); problemas encontrados viram tarefas ou ajustes de spec. O token **não** vai no `.mcp.json` commitado (use variável de ambiente do shell).
  - **Depende de:** T7.4
  - **Status:** roteiro em `docs/claude-code-setup.md` e `.mcp.json.example` prontos (`.mcp.json` local fica no `.gitignore`). Falta a execução manual com token real e o preenchimento da tabela de resultado.
