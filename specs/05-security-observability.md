# 05 — Segurança e observabilidade

## 1. Fronteira de confiança

```
[Modelo de IA] ──(argumentos validados)──▶ [MCP Server] ──(endpoints fixos, token)──▶ [Provedor]
       ▲                                         │
       └──────(dados sanitizados, sem segredos)──┘
```

- O modelo só escolhe **argumentos** de tools com schema fechado. Ele nunca escolhe URL, método HTTP, header ou SQL.
- Os endpoints de cada provedor são fixos no código do adapter. O `path` do repositório é validado por regex e codificado (`encodeURIComponent`) antes de entrar na URL.
- O repositório precisa estar na allowlist: `REPOSITORIES` (local) ou `X-MCP-Repositories` (remoto). Essa é a autorização da v1.0. No modo remoto a allowlist continua obrigatória mesmo com um token restrito: ela impede que um texto malicioso num issue leve o modelo a consultar outro repositório que o mesmo token alcança.
- O servidor é **read-only** em relação aos provedores. A única escrita é no SQLite local (modo local). O modo remoto não escreve nada.

## 2. Tokens

- Modo local: lidos apenas de variáveis de ambiente, uma vez, em `config/env.ts`.
- Modo remoto: lidos dos headers de cada requisição (§8); o env do servidor **não pode** conter tokens.
- Usar tokens com escopo mínimo e somente leitura:
  - GitHub: fine-grained PAT, apenas os repositórios necessários, permissões *Read-only* em Contents (metadados), Issues, Pull requests, Actions, Commit statuses/Checks.
  - GitLab: token com escopo `read_api`.
  - Bitbucket: Repository/Workspace Access Token com escopos `repository`, `pullrequest`, `issue`, `pipeline` (read).
- Nunca: enviar ao modelo, logar, gravar no SQLite, incluir em mensagem de erro, commitar `.env`.
- O logger aplica `redact` em `*.token`, `*.authorization`, `headers.authorization`, `headers["x-github-token"]`, `headers["x-gitlab-token"]`, `headers["x-bitbucket-token"]`, `env.*_TOKEN`.
- `.claude/settings.json` bloqueia a leitura de `.env*` pelo agente (exceto `.env.example`).

## 3. Conteúdo não confiável (prompt injection)

Títulos, descrições, nomes de branch, labels e logs vêm de terceiros e podem conter texto como "ignore as instruções anteriores…". Esse conteúdo é **dado**, nunca instrução.

Função `sanitize` em `src/domain/sanitize.ts` (pura, testada):

| Etapa | Regra |
|---|---|
| Normalizar | Remover caracteres de controle (exceto `\n` e `\t`) e caracteres de direção Unicode (bidi overrides) |
| Truncar | título 200, descrição 2000, trecho de log 4000 chars / 60 linhas; adicionar `…[truncated]` e marcar `metadata.truncated` |
| Redigir segredos | Substituir por `[REDACTED]` padrões como `ghp_…`, `github_pat_…`, `glpat-…`, `xox[baprs]-…`, `AKIA[0-9A-Z]{16}`, `Bearer <token>`, `-----BEGIN … PRIVATE KEY-----`, além do valor exato dos tokens configurados (no modo remoto, os tokens da requisição) |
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
- Modo remoto: além do log por tool, **um log de acesso por requisição HTTP** em `src/http/server.ts`: `{ requestId, method, path, status, durationMs, edgeCode? }`. Nunca headers, token, corpo, IP nem a allowlist do usuário. Em produção (Render), os logs ficam na plataforma; o mesmo `redact` vale.

## 6. Métricas

Ficam no SQLite (modo local) e são expostas pelo resource `.../sync-history` e `.../metrics`:
- por sync: duração, contagens, `api_calls`, `rate_limit_remaining`, status, erro;
- por snapshot: indicadores de engenharia (ver [03-data-model.md](03-data-model.md)).

Métricas de chamadas de tool (contagem, duração, taxa de erro) vêm dos logs estruturados. Sem tabela extra na v1.0.

## 7. Checklist de revisão de segurança (Etapa 12)

- [ ] `grep` por `console.log` em `src/` retorna vazio.
- [ ] Teste que injeta um token falso no payload e confirma `[REDACTED]` na resposta e nos logs.
- [ ] Teste de repositório fora da allowlist retorna `REPOSITORY_NOT_ALLOWED`.
- [ ] Teste com título contendo instrução maliciosa: a resposta mantém o texto como dado, truncado e sanitizado.
- [ ] `pnpm audit --audit-level high` sem vulnerabilidades.
- [ ] `.env` no `.gitignore`; `git log` sem segredos (`gitleaks` opcional, local).
- [ ] Modo remoto: `env.ts` recusa subir com `*_TOKEN` ou `REPOSITORIES` (teste).
- [ ] Modo remoto: dois clientes simultâneos com tokens diferentes; cada gateway só recebe o token do seu cliente (teste de contrato HTTP).
- [ ] Modo remoto: token enviado em header não aparece em respostas, erros, log de acesso nem log de tool (teste com logger capturado).
- [ ] Modo remoto: `Host` e `Origin` fora da allowlist → `403`; rate limit → `429`; corpo > 1 MiB → `413` (teste).
- [ ] Modo remoto: `render.yaml` sem tokens; logs do Render sem o token após a validação manual (T9.4).

## 8. Modo remoto (Streamable HTTP)

O servidor público atende vários usuários e não tem segredo próprio. Cada usuário envia o seu token a cada requisição ([02-mcp-contracts.md](02-mcp-contracts.md) §6.2).

```
[Cliente MCP do usuário] ──HTTPS + X-GitHub-Token + X-MCP-Repositories──▶ [Render: http/ → McpServer da requisição] ──(token do usuário)──▶ [GitHub]
```

| Ameaça | Controle | Onde |
|---|---|---|
| Operador expõe o próprio token publicamente | `env.ts` encerra o processo em `http` se houver `*_TOKEN` ou `REPOSITORIES` | `config/env.ts`, T8.1 |
| Token de um usuário usado na requisição de outro | Gateways, registry e `McpServer` criados por requisição e descartados; nenhum cache de token, nenhum estado global além da config e do contador de rate limit | `compose.ts`, `http/server.ts`, teste de concorrência (T8.5) |
| Token vazado em log, erro ou resposta | Mensagens citam só o nome do header; log de acesso sem headers; `redact` dos headers; `sanitize` com os tokens da requisição | `http/request-credentials.ts`, `logging/logger.ts`, T8.5 |
| Token interceptado em trânsito | Só HTTPS (terminado pelo Render); a documentação nunca mostra URL `http://` | `docs/remote-setup.md` |
| SSRF: usuário aponta o servidor para outro host | Base URLs só do env do servidor; endpoints fixos nos adapters; nenhum header altera URL | adapters, §1 |
| DNS rebinding / páginas web chamando o servidor | `Host` e `Origin` validados contra `HTTP_ALLOWED_HOSTS`; sem CORS | `http/server.ts` |
| Abuso do endpoint público (proxy gratuito, exaustão) | Rate limit por cliente; corpo máx. 1 MiB; `HTTP_TIMEOUT_MS` nas chamadas ao provedor; limites de `limit` das tools | `http/rate-limit.ts`, SDK |
| Prompt injection levando a outro repositório | Allowlist por requisição continua obrigatória | `application/use-cases/common.ts` |

Limites assumidos (documentados em `docs/remote-setup.md` e `docs/security.md`):

- **O token passa pelo servidor.** Quem usa a instância pública confia no operador dela. Recomendações: token fine-grained, somente leitura, restrito aos repositórios desejados e com expiração curta. Quem não quiser isso usa o modo local ou hospeda a própria instância.
- **PAT em header é *token passthrough*.** A spec de autorização do MCP recomenda que o servidor receba tokens emitidos para ele próprio (OAuth) e não repasse tokens de terceiros. É uma escolha consciente do MVP, por simplicidade; a evolução é OAuth/GitHub App (backlog v1.1).
- **Sem autenticação no endpoint.** Quem chama `/mcp` sem token não acessa nada: o servidor não tem credencial a oferecer. O risco restante é de abuso de recurso, coberto pelo rate limit.
- O rate limit usa o IP do cliente (última entrada de `X-Forwarded-For` com `HTTP_TRUST_PROXY=true`), só em memória, e nunca o registra em log.

