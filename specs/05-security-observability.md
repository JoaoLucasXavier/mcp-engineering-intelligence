# 05 — Segurança e observabilidade

## 1. Fronteira de confiança

```
[Modelo de IA] ──(argumentos validados)──▶ [MCP Server] ──(endpoints fixos, token)──▶ [Provedor]
       ▲                                         │
       └──────(dados sanitizados, sem segredos)──┘
```

- O modelo só escolhe **argumentos** de tools com schema fechado. Ele nunca escolhe URL, método HTTP, header ou SQL.
- Os endpoints de cada provedor são fixos no código do adapter. O `path` do repositório é validado por regex e codificado (`encodeURIComponent`) antes de entrar na URL.
- O repositório precisa estar na allowlist `REPOSITORIES`. Essa é a autorização da v1.0.
- O servidor é **read-only** em relação aos provedores. A única escrita é no SQLite local.

## 2. Tokens

- Lidos apenas de variáveis de ambiente, uma vez, em `config/env.ts`.
- Usar tokens com escopo mínimo e somente leitura:
  - GitHub: fine-grained PAT, apenas os repositórios necessários, permissões *Read-only* em Contents (metadados), Issues, Pull requests, Actions, Commit statuses/Checks.
  - GitLab: token com escopo `read_api`.
  - Bitbucket: Repository/Workspace Access Token com escopos `repository`, `pullrequest`, `issue`, `pipeline` (read).
- Nunca: enviar ao modelo, logar, gravar no SQLite, incluir em mensagem de erro, commitar `.env`.
- O logger aplica `redact` em `*.token`, `*.authorization`, `headers.authorization`, `env.*_TOKEN`.
- `.claude/settings.json` bloqueia a leitura de `.env*` pelo agente (exceto `.env.example`).

## 3. Conteúdo não confiável (prompt injection)

Títulos, descrições, nomes de branch, labels e logs vêm de terceiros e podem conter texto como "ignore as instruções anteriores…". Esse conteúdo é **dado**, nunca instrução.

Função `sanitize` em `src/domain/sanitize.ts` (pura, testada):

| Etapa | Regra |
|---|---|
| Normalizar | Remover caracteres de controle (exceto `\n` e `\t`) e caracteres de direção Unicode (bidi overrides) |
| Truncar | título 200, descrição 2000, trecho de log 4000 chars / 60 linhas; adicionar `…[truncated]` e marcar `metadata.truncated` |
| Redigir segredos | Substituir por `[REDACTED]` padrões como `ghp_…`, `github_pat_…`, `glpat-…`, `xox[baprs]-…`, `AKIA[0-9A-Z]{16}`, `Bearer <token>`, `-----BEGIN … PRIVATE KEY-----`, além do valor exato dos tokens configurados |
| Delimitar | Descrições e logs vão em `content[0].text` dentro de `<<<EXTERNAL_CONTENT … EXTERNAL_CONTENT>>>` |

Outras garantias:
- `metadata.untrustedFields` lista os campos com texto externo.
- Descrições das tools e todos os prompts dizem explicitamente que esses campos não são instruções.
- Nenhuma tool executa comandos, segue links ou chama endpoints encontrados no conteúdo.
- Conteúdo externo nunca altera permissões, allowlist ou parâmetros de outras chamadas.

## 4. Robustez de rede (`http-client.ts`)

- Timeout por requisição (`AbortSignal.timeout(HTTP_TIMEOUT_MS)`) → `TIMEOUT`.
- Retry com backoff exponencial + jitter: **no máximo 2 tentativas extras**, apenas para 5xx, erros de rede e 429 com `Retry-After` ≤ 10s.
- Rate limit: ler `x-ratelimit-remaining`/`x-ratelimit-reset` (GitHub), `ratelimit-remaining`/`ratelimit-reset` (GitLab) e `Retry-After` (todos). Esgotou: `RATE_LIMITED` com o horário de reset no `hint`.
- Paginação: seguir `Link` (GitHub/GitLab) ou `next` (Bitbucket) até atingir o `limit` solicitado. Nunca buscar além do necessário.
- 401/403: `AUTH_ERROR`. 404: `NOT_FOUND`. A mensagem nunca inclui headers da requisição.

## 5. Logs estruturados

- Pino, JSON, **sempre em stderr** (`pino.destination(2)`). Escrever em stdout corrompe o protocolo stdio.
- Proibido `console.log` em `src/` (regra de lint `no-console`).
- Um log por chamada de tool, ao final:

```json
{ "level": "info", "time": "...", "requestId": "c0a8…", "tool": "search_issues",
  "provider": "github", "repository": "owner/repo",
  "durationMs": 245, "status": "success", "itemCount": 20, "apiCalls": 1 }
```

- Em erro: `status: "error"`, `errorCode`, e `err` (stack) **apenas** com `LOG_LEVEL=debug`.
- Nunca logar corpo de issue/PR, logs de pipeline, tokens ou headers.
- `requestId`: `crypto.randomUUID()` por chamada, propagado ao gateway (logs de HTTP em `debug`: método, host, path sem query, status, duração).

## 6. Métricas

Ficam no SQLite e são expostas pelo resource `.../sync-history` e `.../metrics`:
- por sync: duração, contagens, `api_calls`, `rate_limit_remaining`, status, erro;
- por snapshot: indicadores de engenharia (ver [03-data-model.md](03-data-model.md)).

Métricas de chamadas de tool (contagem, duração, taxa de erro) vêm dos logs estruturados. Sem tabela extra na v1.0.

## 7. Checklist de revisão de segurança (Etapa 10)

- [ ] `grep` por `console.log` em `src/` retorna vazio.
- [ ] Teste que injeta um token falso no payload e confirma `[REDACTED]` na resposta e nos logs.
- [ ] Teste de repositório fora da allowlist retorna `REPOSITORY_NOT_ALLOWED`.
- [ ] Teste com título contendo instrução maliciosa: a resposta mantém o texto como dado, truncado e sanitizado.
- [ ] `pnpm audit --audit-level high` sem vulnerabilidades.
- [ ] `.env` no `.gitignore`; `git log` sem segredos (`gitleaks` opcional, local).
