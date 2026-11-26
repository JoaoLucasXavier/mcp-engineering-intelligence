# 06 — Testes e CI

## 1. Pirâmide

| Nível | Pasta | O que cobre | Dependências reais |
|---|---|---|---|
| Unitário | `tests/unit/` | Regras de risco, sanitize, parse de `RepositoryRef`, env, mappers, casos de uso | Nenhuma (gateways/store falsos, `Clock` fixo) |
| Integração | `tests/integration/` | SQLite (migrations, upsert, transação, idempotência), adapters HTTP com `fetch` falso + fixtures, http-client (retry, timeout, rate limit) | SQLite em arquivo temporário |
| Contrato MCP | `tests/contract/` | Protocolo real: cliente MCP do SDK conectado ao servidor | Servidor completo com gateways falsos |

Comandos (`package.json`):

```
npm run test              # unit + integration + contract
npm run test:unit
npm run test:integration
npm run test:contract
npm run test:coverage
npm run verify            # typecheck && lint && format:check && build && test
```

**Nenhum teste acessa a rede.** Testes contra APIs reais ficam só no roteiro manual da T7.6.

## 2. Diretrizes

- Use `Clock` fixo em todos os testes que dependem de tempo.
- **Fixtures**: payloads JSON reais e anonimizados por provedor em `tests/fixtures/{github,gitlab,bitbucket}/`. Os mappers são testados contra eles.
- **Fetch falso**: o `http-client` recebe `fetch` por injeção. Os testes passam uma função que roteia por URL para a fixture. Sem bibliotecas de mock HTTP.
- **Suite compartilhada de adapters**: `tests/integration/providers/gateway-contract.ts` define o mesmo conjunto de asserções do port `CodeHostGateway` e roda contra os 3 adapters. Garante que os três se comportam igual para o domínio.
- **SQLite**: cada teste cria o banco em `os.tmpdir()` com nome único e remove ao final.
- **Contrato MCP**: conectar `Client` e `McpServer` pelo transporte em memória do SDK (`InMemoryTransport` ou equivalente da versão fixada). Mais **um** smoke test que inicia `dist/index.js` via stdio e executa `tools/list`.

## 3. Casos mínimos do contrato MCP

- `initialize` retorna as capabilities `tools`, `resources` e `prompts`.
- `tools/list` retorna as 7 tools, cada uma com `inputSchema`, `outputSchema` e `annotations`.
- `tools/call` de cada tool: caminho feliz com `structuredContent` válido contra o `outputSchema`.
- `tools/call` com argumento inválido → `isError: true`, `VALIDATION_ERROR`.
- `tools/call` com repositório fora da allowlist → `REPOSITORY_NOT_ALLOWED`.
- `tools/call` com gateway lançando rate limit → `RATE_LIMITED`, `retryable: true`.
- `resources/list` e `resources/templates/list`; `resources/read` de cada URI.
- `prompts/list` com os 4 prompts; `prompts/get` com argumentos válidos e inválidos.

## 4. Cobertura

Limite configurado no `vitest.config.ts`: **≥ 90% de linhas em `src/domain/`** e **≥ 80% em `src/application/`**. Sem meta global. Cobertura de `mcp/` e `infrastructure/` vem dos testes de contrato e integração e não tem número fixo, para não incentivar testes artificiais.

## 5. CI em três plataformas

Toda a lógica fica nos scripts npm. Os arquivos de CI só chamam `npm ci`, `npm run verify` e `npm audit`. Com isso o repositório funciona igual no GitHub, GitLab e Bitbucket.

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
      - uses: actions/checkout@v4   # fixar por SHA na T1.6
      - uses: actions/setup-node@v4
        with: { node-version-file: .nvmrc, cache: npm }
      - run: npm ci
      - run: npm run verify
      - run: npm audit --audit-level=high
```

**`.gitlab-ci.yml`**
```yaml
image: node:24-bookworm-slim
cache:
  key: { files: [package-lock.json] }
  paths: [.npm/]
verify:
  script:
    - npm ci --cache .npm --prefer-offline
    - npm run verify
    - npm audit --audit-level=high
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
```

**`bitbucket-pipelines.yml`**
```yaml
image: node:24-bookworm-slim
definitions:
  steps:
    - step: &verify
        name: Verify
        caches: [node]
        script:
          - npm ci
          - npm run verify
          - npm audit --audit-level=high
pipelines:
  pull-requests:
    '**':
      - step: *verify
  branches:
    main:
      - step: *verify
```

> `better-sqlite3` é um módulo nativo. As imagens `bookworm-slim` usam binários pré-compilados. Se a instalação falhar no CI, adicionar `python3 make g++` antes do `npm ci`.
