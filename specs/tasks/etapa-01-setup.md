# Etapa 01 — Setup do projeto e CI

**Resultado:** repositório versionado, TypeScript compilando, lint/format/testes rodando localmente e no CI das três plataformas. Ainda sem funcionalidades.

**Specs:** [01-architecture.md](../01-architecture.md) §4–6 · [06-testing.md](../06-testing.md) §5

---

- [x] **T1.1 — Inicializar repositório Git**
  - **Objetivo:** versionar o projeto com os arquivos base.
  - **Arquivos:** `.gitignore`, `.gitattributes`, `.editorconfig`, `.nvmrc` (`24`), `LICENSE` (MIT), `data/.gitkeep`.
  - **Aceite:** `git init -b main` executado; `.gitignore` cobre `node_modules/`, `dist/`, `coverage/`, `data/*` (exceto `.gitkeep`), `.env`, `.env.*` (exceto `.env.example`), `*.db*`, `.claude/settings.local.json`; `.gitattributes` com `* text=auto eol=lf`.

- [x] **T1.2 — package.json, TypeScript e SDK MCP**
  - **Objetivo:** projeto Node ESM com TypeScript strict e dependências principais fixadas.
  - **Arquivos:** `package.json`, `pnpm-lock.yaml`, `tsconfig.json`, `src/index.ts` (placeholder que loga "starting" em stderr).
  - **Spec:** 01-architecture §4 (nota sobre o SDK MCP).
  - **Aceite:** `"type": "module"`, `"engines": { "node": ">=24" }`; `tsconfig` com `strict`, `noUncheckedIndexedAccess`, `module/moduleResolution: NodeNext`, `outDir: dist`; versão **estável** do SDK MCP verificada no npm e fixada (sem `^`), junto com `zod`, `pino` e `better-sqlite3`; a versão escolhida do SDK está registrada na seção "Versões fixadas" do `AGENTS.md`; `pnpm run build` gera `dist/index.js`; `pnpm run typecheck` passa.

- [x] **T1.3 — ESLint e Prettier**
  - **Objetivo:** padronização e guardas de arquitetura automáticos.
  - **Arquivos:** `eslint.config.js`, `.prettierrc`, `.prettierignore`.
  - **Spec:** 01-architecture §1 (regras 1–2), 05-security §5 (`no-console`).
  - **Aceite:** typescript-eslint com regras type-aware; `no-console: error` em `src/`; `@typescript-eslint/no-explicit-any: error`; `no-restricted-imports` impede `src/domain/**` de importar `application|infrastructure|mcp` e `src/application/**` de importar `infrastructure|mcp`; scripts `lint`, `lint:fix`, `format`, `format:check` funcionando.

- [x] **T1.4 — Vitest e script `verify`**
  - **Objetivo:** estrutura de testes em três níveis e um comando único de verificação.
  - **Arquivos:** `vitest.config.ts`, `tests/unit/smoke.test.ts`.
  - **Spec:** 06-testing §1 e §4.
  - **Aceite:** scripts `test`, `test:unit`, `test:integration`, `test:contract`, `test:coverage`, `verify` (= `typecheck && lint && format:check && build && test`; o build vem antes porque o smoke test stdio usa `dist/`); thresholds de cobertura configurados para `src/domain/` (90%) e `src/application/` (80%); `pnpm run verify` passa.

- [x] **T1.5 — Configuração de ambiente (`env.ts`)**
  - **Objetivo:** validar as variáveis de ambiente na inicialização.
  - **Arquivos:** `src/config/env.ts`, `.env.example`, `tests/unit/config/env.test.ts`.
  - **Spec:** 01-architecture §5.
  - **Aceite:** schema Zod com todos os campos e padrões da tabela; `REPOSITORIES` vira uma lista de `{ provider, path }` (o parse do value object fica na T2.2, aqui pode ser um parse simples); exige o token do provedor usado na allowlist; mensagem de erro lista os campos inválidos **sem mostrar valores**; `.env.example` documentado; testes de caso válido, campo ausente e token faltando para o provedor.

- [x] **T1.6 — CI nas três plataformas**
  - **Objetivo:** pipeline idêntico no GitHub Actions, GitLab CI e Bitbucket Pipelines.
  - **Arquivos:** `.github/workflows/ci.yml`, `.gitlab-ci.yml`, `bitbucket-pipelines.yml`.
  - **Spec:** 06-testing §5.
  - **Aceite:** os três arquivos rodam `pnpm install --frozen-lockfile`, `pnpm run verify` e `pnpm audit --audit-level high`; GitHub Actions com `permissions: contents: read` e actions fixadas por SHA (com a versão em comentário); YAML válido (ex.: `pnpm dlx yaml-lint` ou validador da plataforma); CI verde em pelo menos uma plataforma após o push.

- [x] **T1.7 — README inicial**
  - **Objetivo:** apresentação mínima enquanto o projeto é construído.
  - **Arquivos:** `README.md`.
  - **Aceite:** nome, descrição em uma frase, status "em desenvolvimento", requisitos (Node 24), comandos `pnpm install --frozen-lockfile` / `pnpm run verify` e link para `specs/00-overview.md`. A versão completa é feita na T10.1.
