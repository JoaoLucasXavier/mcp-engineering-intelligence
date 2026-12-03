# 06 — Testes e CI

## 1. Pirâmide

| Nível | Pasta | O que cobre | Dependências reais |
|---|---|---|---|
| Unitário | `tests/unit/` | Regras de risco, sanitize, parse de `RepositoryRef`, env, mappers, casos de uso | Nenhuma (gateways/store falsos, `Clock` fixo) |
| Integração | `tests/integration/` | SQLite (migrations, upsert, transação, idempotência), adapters HTTP com `fetch` falso + fixtures, http-client (retry, timeout, rate limit) | SQLite em arquivo temporário |
| Contrato MCP | `tests/contract/` | Protocolo real: cliente MCP do SDK conectado ao servidor, em memória (stdio) e via HTTP em `127.0.0.1` (modo remoto) | Servidor completo com gateways falsos |

Comandos (`package.json`):

```
pnpm run test             # unit + integration + contract
pnpm run test:unit
pnpm run test:integration
pnpm run test:contract
pnpm run test:coverage
pnpm run verify           # typecheck && lint && format:check && build && test
```

**Nenhum teste acessa a rede externa.** Os testes do modo remoto sobem o servidor HTTP em `127.0.0.1`, porta `0` (loopback, sem acesso externo). Testes contra APIs reais ficam só nos roteiros manuais (T7.6, T9.4).

## 2. Diretrizes

- Use `Clock` fixo em todos os testes que dependem de tempo.
- **Fixtures**: payloads JSON reais e anonimizados por provedor em `tests/fixtures/{github,gitlab,bitbucket}/`. Os mappers são testados contra eles.
- **Fetch falso**: o `http-client` recebe `fetch` por injeção. Os testes passam uma função que roteia por URL para a fixture. Sem bibliotecas de mock HTTP.
- **Suite compartilhada de adapters**: `tests/integration/providers/gateway-contract.ts` define o mesmo conjunto de asserções do port `CodeHostGateway` e roda contra os 3 adapters. Garante que os três se comportam igual para o domínio.
- **SQLite**: cada teste cria o banco em `os.tmpdir()` com nome único e remove ao final.
- **Contrato MCP**: conectar `Client` e `McpServer` pelo transporte em memória do SDK (`InMemoryTransport` ou equivalente da versão fixada). Mais **um** smoke test que inicia `dist/index.js` via stdio e executa `tools/list`.
- **Contrato HTTP (modo remoto)**: `tests/contract/http.test.ts` sobe `src/http/server.ts` em `127.0.0.1:0` com `makeGateways` substituído por um fake que registra o token recebido, e conecta `Client` com o transporte Streamable HTTP de `@modelcontextprotocol/client`, passando os headers. Mais **um** smoke test que inicia `dist/index.js` com `MCP_TRANSPORT=http` e executa `/healthz` e `tools/list`.

## 3. Casos mínimos do contrato MCP

- `initialize` retorna as capabilities `tools`, `resources` e `prompts`.
- `tools/list` retorna as 7 tools, cada uma com `inputSchema`, `outputSchema` e `annotations`.
- `tools/call` de cada tool: caminho feliz com `structuredContent` válido contra o `outputSchema`.
- `tools/call` com argumento inválido → `isError: true`, `VALIDATION_ERROR`.
- `tools/call` com repositório fora da allowlist → `REPOSITORY_NOT_ALLOWED`.
- `tools/call` com gateway lançando rate limit → `RATE_LIMITED`, `retryable: true`.
- `resources/list` e `resources/templates/list`; `resources/read` de cada URI.
- `prompts/list` com os 4 prompts; `prompts/get` com argumentos válidos e inválidos.

**Modo remoto** (via HTTP, [02-mcp-contracts.md](02-mcp-contracts.md) §6):

- `initialize` e `tools/list` funcionam sem nenhum header de credencial; `tools/list` retorna as 5 tools do catálogo remoto, `resources/list` os 2 resources e `prompts/list` os 3 prompts.
- `tools/call` sem `X-GitHub-Token` → `AUTH_ERROR` com hint citando o header.
- `tools/call` sem `X-MCP-Repositories`, ou com repositório fora dele → `REPOSITORY_NOT_ALLOWED`.
- `tools/call` com token e allowlist → sucesso, e o fake recebeu exatamente aquele token.
- Dois clientes simultâneos com tokens e allowlists diferentes: cada um vê só a sua allowlist e cada fake recebe só o seu token.
- `analyze_release_readiness` → R06 em `rulesSkipped` com o motivo do modo remoto.
- `engineering://repositories` lista a allowlist da requisição.
- Header de credencial malformado → `400`; `Host` ou `Origin` fora de `HTTP_ALLOWED_HOSTS` → `403`; acima do rate limit → `429` com `Retry-After`; corpo > 1 MiB → `413`; `GET /mcp` → `405`; `GET /healthz` → `200`; rota desconhecida → `404`.
- Um token falso (`ghp_…`) enviado em header não aparece em nenhuma resposta nem nos logs capturados (acesso e tool).

## 4. Cobertura

Limite configurado no `vitest.config.ts`: **≥ 90% de linhas em `src/domain/`** e **≥ 80% em `src/application/`**. Sem meta global. Cobertura de `mcp/` e `infrastructure/` vem dos testes de contrato e integração e não tem número fixo, para não incentivar testes artificiais.

## 5. CI em três plataformas

Toda a lógica fica nos scripts do `package.json`. Os arquivos de CI só chamam `pnpm install --frozen-lockfile`, `pnpm run verify` e `pnpm audit`. Com isso o repositório funciona igual no GitHub, GitLab e Bitbucket. A versão do pnpm vem do campo `packageManager` do `package.json` (no GitHub, via `pnpm/action-setup`; no GitLab e no Bitbucket, via Corepack, que acompanha o Node 24).

**`.github/workflows/ci.yml`**
```yaml
name: CI
on:
  pull_request:
  push:
    branches: [main]
permissions:
  contents: read
jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@<sha> # vX.Y.Z
        with: { persist-credentials: false }
      - uses: pnpm/action-setup@<sha> # vX.Y.Z
      - uses: actions/setup-node@<sha> # vX.Y.Z
        with: { node-version-file: .nvmrc, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - run: pnpm run verify
      - run: pnpm audit --audit-level high
```

**`.gitlab-ci.yml`**
```yaml
image: node:24-bookworm-slim
variables:
  COREPACK_ENABLE_DOWNLOAD_PROMPT: '0'
cache:
  key: { files: [pnpm-lock.yaml] }
  paths: [.pnpm-store/]
verify:
  before_script:
    - corepack enable pnpm
  script:
    - pnpm install --frozen-lockfile --store-dir .pnpm-store
    - pnpm run verify
    - pnpm audit --audit-level high
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
```

**`bitbucket-pipelines.yml`**
```yaml
image: node:24-bookworm-slim
definitions:
  caches:
    pnpm: .pnpm-store
  steps:
    - step: &verify
        name: Verify
        caches: [pnpm]
        script:
          - export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
          - corepack enable pnpm
          - pnpm install --frozen-lockfile --store-dir .pnpm-store
          - pnpm run verify
          - pnpm audit --audit-level high
pipelines:
  pull-requests:
    '**':
      - step: *verify
  branches:
    main:
      - step: *verify
```

> `better-sqlite3` é um módulo nativo, mas a versão fixada já traz binários pré-compilados (`prebuilds/`) e não tem script de instalação, então funciona com o bloqueio de scripts de build do pnpm. Se uma versão futura precisar compilar, libere o pacote em `pnpm-workspace.yaml` (`allowBuilds`) e adicione `python3 make g++` à imagem.
