# 01 — Arquitetura

## 1. Camadas e regra de dependência

```
Claude Code / Cursor (cliente MCP)
        │  stdio (JSON-RPC)
        ▼
┌─────────────────────────────┐
│ mcp/            (protocolo) │  registra tools/resources/prompts, valida entrada, formata saída
├─────────────────────────────┤
│ application/   (casos de uso)│  orquestra; depende apenas de domain/ e de ports (interfaces)
├─────────────────────────────┤
│ domain/        (regras puras)│  entidades, regras de risco, sanitização — zero I/O
└─────────────────────────────┘
        ▲ implementa ports
┌─────────────────────────────┐
│ infrastructure/             │  adapters GitHub/GitLab/Bitbucket, SQLite, logger
└─────────────────────────────┘
```

**Regras obrigatórias:**

1. `domain/` não importa nada de `application/`, `infrastructure/`, `mcp/` nem bibliotecas de I/O.
2. `application/` depende de `domain/` e das interfaces em `application/ports/`. Nunca importa `infrastructure/` ou `mcp/`.
3. `mcp/` é fino: valida a entrada (Zod), chama **um** caso de uso e formata a resposta. **Sem regra de negócio.**
4. `infrastructure/` implementa os ports. É o único lugar com `fetch`, SQL e Pino.
5. A composição (injeção de dependências manual) acontece apenas em `src/index.ts` (composition root). Não usar container de DI.
6. Todo caso de uso deve ser testável sem iniciar o servidor MCP.

A regra 1–2 é verificada por lint (`no-restricted-imports` no ESLint), não apenas por convenção.

## 2. Estrutura de pastas

```
mcp-engineering-intelligence/
├── AGENTS.md                     # Regras para qualquer agente de IA (fonte única)
├── CLAUDE.md                     # Importa AGENTS.md + notas específicas do Claude Code
├── .claude/
│   ├── settings.json             # Permissões do harness (bloqueia .env, libera scripts pnpm)
│   └── skills/
│       ├── next-task/SKILL.md    # /next-task: ciclo spec → implementação → verificação → check
│       └── mcp-tool/SKILL.md     # Padrão de tools/resources/prompts MCP
├── specs/                        # Especificação viva e plano de tarefas (interno)
├── docs/                         # Vitrine pública: architecture.md, security.md, adr/
├── src/
│   ├── index.ts                  # Entrypoint stdio + composition root
│   ├── config/
│   │   └── env.ts                # Validação das variáveis de ambiente com Zod
│   ├── domain/
│   │   ├── entities.ts           # Repository, Issue, PullRequest, PipelineRun, SyncRun...
│   │   ├── repository-ref.ts     # Value object provider + path (parse/validação)
│   │   ├── errors.ts             # DomainError + códigos de erro
│   │   ├── risk/
│   │   │   ├── rules.ts          # Regras R01–R07 (funções puras)
│   │   │   └── assess-release.ts # Agrega regras → RiskAssessment
│   │   └── sanitize.ts           # Truncamento, remoção de controle, redação de segredos
│   ├── application/
│   │   ├── ports.ts              # CodeHostGateway, IntelligenceStore, Clock, Logger
│   │   └── use-cases/            # Um arquivo por caso de uso
│   ├── infrastructure/
│   │   ├── http/http-client.ts   # fetch com timeout, retry e leitura de rate limit
│   │   ├── providers/
│   │   │   ├── github/           # github.gateway.ts + github.mapper.ts
│   │   │   ├── gitlab/           # gitlab.gateway.ts + gitlab.mapper.ts
│   │   │   └── bitbucket/        # bitbucket.gateway.ts + bitbucket.mapper.ts
│   │   ├── database/
│   │   │   ├── sqlite.ts         # Conexão + PRAGMAs + runner de migrations
│   │   │   ├── migrate.ts        # CLI de `pnpm run db:migrate`
│   │   │   ├── migrations/       # 001_init.sql, 002_...sql
│   │   │   └── sqlite-store.ts   # Implementa IntelligenceStore
│   │   └── logging/logger.ts     # Pino → stderr, com redact
│   └── mcp/
│       ├── server.ts             # Cria McpServer e registra capabilities
│       ├── response.ts           # Envelope de sucesso/erro (ver 02-mcp-contracts.md)
│       ├── tools/                # Um arquivo por tool
│       ├── resources/            # Um arquivo por resource
│       └── prompts/              # Um arquivo por prompt
├── tests/
│   ├── unit/                     # domain/ e application/ (gateways falsos)
│   ├── integration/              # SQLite real em arquivo temporário; adapters com fetch falso
│   ├── contract/                 # Cliente MCP real contra o servidor
│   └── fixtures/                 # Payloads JSON reais (anonimizados) por provedor
├── data/.gitkeep                 # Banco SQLite local (ignorado pelo Git)
├── .github/workflows/ci.yml      # CI GitHub
├── .gitlab-ci.yml                # CI GitLab
├── bitbucket-pipelines.yml       # CI Bitbucket
├── Dockerfile
├── .env.example
├── package.json · tsconfig.json (+ tsconfig.build.json) · eslint.config.js · .prettierrc · vitest.config.ts
├── README.md
└── LICENSE (MIT)
```

> Comece com poucos arquivos. Divida um arquivo (ex.: `entities.ts`) só quando ele passar de ~300 linhas ou misturar responsabilidades.

## 3. Ports (contratos internos)

Definidos em `src/application/ports.ts`. Os nomes e responsabilidades são fixos. As assinaturas exatas podem ser refinadas na implementação.

```ts
interface CodeHostGateway {
  readonly provider: Provider; // 'github' | 'gitlab' | 'bitbucket'
  listIssues(repo: RepositoryRef, filter: IssueFilter): Promise<Page<Issue>>;
  listPullRequests(repo: RepositoryRef, filter: PullRequestFilter): Promise<Page<PullRequest>>;
  getPullRequest(repo: RepositoryRef, number: number): Promise<PullRequestDetails>;
  listPipelineRuns(repo: RepositoryRef, filter: PipelineFilter): Promise<Page<PipelineRun>>;
  getPipelineFailure(repo: RepositoryRef, runId: string): Promise<PipelineFailure>;
  getRepository(repo: RepositoryRef): Promise<RepositoryInfo>;   // refinamento T4.1
  usage(): GatewayUsage;                                          // refinamento T4.1
}

interface IntelligenceStore {
  upsertRepository(repo: RepositoryRef, details?: RepositoryDetails): Promise<number>;
  startSync(repositoryId: number, scope: SyncScope): Promise<number>;   // sync_runs 'running'
  saveSync(payload: SyncPayload): Promise<SavedSync>;     // transação única; { syncRun, snapshotId }
  failSync(syncRunId: number, error: { code: ErrorCode; message: string }): Promise<void>;
  getLatestSnapshots(repo: RepositoryRef, limit: number): Promise<RepositorySnapshot[]>;
  getHistory(repo: RepositoryRef, range: DateRange, limit: number): Promise<RepositoryHistory>;
  getRecentPipelineRuns(repo: RepositoryRef, branch: string, limit: number): Promise<PipelineRun[]>;
  listRepositories(): Promise<RepositorySummary[]>;
}

interface Clock { now(): Date }   // permite testes determinísticos de idade/staleness
interface Logger { debug/info/warn/error(message: string, context?: Record<string, unknown>): void }
```

Refinamentos do `IntelligenceStore` (T3.1):
- `startSync`/`failSync` cobrem os passos 2 e 5 do fluxo de sincronização ([03-data-model.md](03-data-model.md) §5), que ficam fora da transação de dados.
- Em `SyncPayload`, cada coleção (`issues`, `pullRequests`, `pipelineRuns`) é opcional: `undefined` significa "não buscada" (fora do `scope` ou falhou num sync `partial`) e não altera as linhas guardadas. O snapshot chega já calculado pelo domínio (`buildSnapshot`).
- `saveSync` devolve também o `snapshotId`, exigido pela resposta de `sync_repository`.
- `getHistory` recebe `limit`, o parâmetro de `get_repository_history`.

Refinamentos do `CodeHostGateway` (T4.1):
- Filtros: `IssueFilter { state, labels, assignee?, updatedSince?, limit }`, `PullRequestFilter { state, targetBranch?, limit }` e `PipelineFilter { branch?, status, limit }`. `updatedSince` atende o recorte de 30 dias do `sync_repository`; `targetBranch`, a coleta por `base_branch` do `analyze_release_readiness`.
- `getRepository(repo)` devolve `{ defaultBranch, webUrl }`: é o padrão de `base_branch` e preenche `repositories.default_branch`/`web_url` no sync.
- `usage()` devolve os contadores acumulados do cliente HTTP (`apiCalls`, `rateLimitRemaining`). O sync lê antes e depois para gravar `api_calls` e `rate_limit_remaining` em `sync_runs`.

O caso de uso recebe um `GatewayRegistry` (mapa `provider → CodeHostGateway`) e escolhe o adapter pelo `RepositoryRef.provider`. Só provedores com token configurado são registrados; `get(provider)` de um provedor ausente lança `AUTH_ERROR` com hint indicando a variável de token.

## 4. Stack e decisões

| Item | Escolha | Motivo |
|---|---|---|
| Runtime | **Node.js 24 LTS** | LTS ativo; fixado em `.nvmrc` e `engines`. |
| Linguagem | TypeScript `strict`, ESM | Tipagem forte nos contratos. |
| MCP | SDK oficial TypeScript (versão estável atual, **fixada**) | Ver nota abaixo. |
| Validação | Zod | Usado pelo SDK MCP para schemas de entrada/saída. |
| HTTP | `fetch` nativo + `http-client.ts` próprio | Um cliente uniforme para os 3 provedores; sem SDKs por provedor; fácil de testar injetando `fetch`. |
| Banco | SQLite via `better-sqlite3` + migrations `.sql` versionadas | Síncrono, rápido, transações simples; mostra domínio de SQL sem o peso de um ORM. |
| Logs | Pino (destino **stderr**) | stdout é reservado ao protocolo stdio. |
| Testes | Vitest (+ cobertura v8) | Rápido, ESM nativo. |
| Qualidade | ESLint (flat config, typescript-eslint) + Prettier | Padrão de mercado. |
| Build | `tsc` → `dist/` | Sem bundler: menos peças. |
| Pacotes | **pnpm** (fixado em `packageManager`, via Corepack) | Instalação rápida, lockfile determinístico e `node_modules` estrito, que impede importar dependências não declaradas. |
| Container | Dockerfile multi-stage | Execução reproduzível (`docker run -i`). Sem docker-compose: stdio não precisa de orquestração. |

**Nota sobre o SDK MCP:** o SDK TypeScript passou por reorganização de pacotes (`@modelcontextprotocol/sdk` na linha v1; pacotes separados `@modelcontextprotocol/server`/`client` na linha mais nova). Na tarefa T1.2, verifique qual é a linha **estável** atual no registro npm e fixe a versão exata no `package.json`. Registre a escolha em AGENTS.md (seção "Versões fixadas") e no ADR-002. Siga somente a documentação dessa versão e não misture exemplos de APIs diferentes.

## 5. Configuração (variáveis de ambiente)

Validadas em `src/config/env.ts` na inicialização. Se a configuração for inválida, o processo encerra com uma mensagem clara em stderr, sem mostrar valores de tokens.

| Variável | Obrigatória | Padrão | Descrição |
|---|---|---|---|
| `REPOSITORIES` | sim | — | Allowlist separada por vírgula: `github:owner/repo,gitlab:group/sub/proj,bitbucket:ws/repo` |
| `GITHUB_TOKEN` | se houver repo `github:` | — | Fine-grained PAT, somente leitura |
| `GITHUB_API_URL` | não | `https://api.github.com` | Permite GitHub Enterprise |
| `GITLAB_TOKEN` | se houver repo `gitlab:` | — | PAT/Project token com `read_api` |
| `GITLAB_API_URL` | não | `https://gitlab.com/api/v4` | Permite GitLab self-managed |
| `BITBUCKET_TOKEN` | se houver repo `bitbucket:` | — | Repository/Workspace Access Token (Bearer), leitura |
| `BITBUCKET_API_URL` | não | `https://api.bitbucket.org/2.0` | |
| `DATABASE_PATH` | não | `./data/engineering.db` | |
| `HTTP_TIMEOUT_MS` | não | `10000` | |
| `LOG_LEVEL` | não | `info` | |
| `RISK_PR_STALE_DAYS` | não | `7` | Ver [04-risk-rules.md](04-risk-rules.md) |
| `RISK_PR_LARGE_LINES` | não | `500` | |
| `RISK_CRITICAL_LABELS` | não | `critical,blocker,P0,priority:critical` | |
| `RISK_PIPELINE_FAILURE_WINDOW` | não | `10` | |
| `RISK_PIPELINE_FAILURE_MIN` | não | `3` | |
| `RISK_OPEN_PR_GROWTH_PCT` | não | `20` | |
| `DATA_STALE_AFTER_MINUTES` | não | `60` | Marca dados locais como antigos |

Todos os valores ficam no `.env.example` com comentários. O `.env` real nunca é commitado.

## 6. Convenções de código

- Arquivos em `kebab-case`; tipos/classes em `PascalCase`; funções em `camelCase`.
- Tools MCP em `snake_case` (padrão do ecossistema MCP).
- Datas: `Date` no domínio, ISO-8601 UTC (`toISOString()`) na borda (JSON e SQLite).
- Erros: lançar `DomainError(code, message, details?)` e converter **apenas** em `mcp/response.ts`.
- Sem `any`. Payloads externos entram como `unknown` e passam por schema Zod no mapper.
- Commits: Conventional Commits (`feat:`, `fix:`, `test:`, `docs:`, `chore:`, `refactor:`).
