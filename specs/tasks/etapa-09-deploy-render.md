# Etapa 09 — Deploy gratuito no Render e conexão remota

**Resultado:** uma instância pública e gratuita do modo remoto no Render. Qualquer desenvolvedor a configura no Claude Code ou no Cursor só com a URL e o próprio token, sem clonar nem instalar nada. **Marco: MCP remoto público.**

**Specs:** [01-architecture.md](../01-architecture.md) §7 · [05-security-observability.md](../05-security-observability.md) §8

> O servidor público **nunca** recebe um token do operador. As variáveis de ambiente do Render só contêm configuração; o `env.ts` (T8.1) recusa subir com `*_TOKEN` no modo `http`.

---

- [ ] **T9.1 — Imagem Docker para os dois modos**
  - **Objetivo:** a mesma imagem roda stdio (padrão) ou HTTP, escolhido por variável de ambiente.
  - **Arquivos:** `Dockerfile`, `tests/unit/dockerfile.test.ts`.
  - **Spec:** 01-architecture §7.
  - **Aceite:** o padrão continua stdio (`docker run -i` da T7.5 inalterado); `EXPOSE 3000`; sem `HEALTHCHECK` na imagem (no modo stdio ele falharia; no Render o health check é da plataforma); validado localmente com `docker run --rm -p 3000:3000 -e MCP_TRANSPORT=http -e HOST=0.0.0.0 -e HTTP_ALLOWED_HOSTS=localhost <imagem>` + `curl localhost:3000/healthz` (resultado no corpo do commit).
  - **Depende de:** T8.6

- [ ] **T9.2 — Blueprint do Render**
  - **Objetivo:** deploy reproduzível a partir do repositório, sem segredos versionados.
  - **Arquivos:** `render.yaml`, `tests/unit/render-blueprint.test.ts`.
  - **Spec:** 01-architecture §7.2.
  - **Aceite:** um serviço `type: web`, `runtime: docker`, `plan: free`, `healthCheckPath: /healthz`, deploy automático da `main`; `envVars` só com `MCP_TRANSPORT=http`, `HOST=0.0.0.0`, `HTTP_TRUST_PROXY=true`, `HTTP_ALLOWED_HOSTS` (hostname `*.onrender.com` do serviço) e `LOG_LEVEL=info`; `PORT` fica a cargo do Render; o teste lê o arquivo como texto e falha se houver qualquer chave `*_TOKEN` ou `REPOSITORIES`.
  - **Depende de:** T9.1

- [ ] **T9.3 — Guia de conexão remota**
  - **Objetivo:** documentar, para quem vai usar a instância pública, como conectar e o que esperar.
  - **Arquivos:** `docs/remote-setup.md`.
  - **Spec:** 02-mcp-contracts §6; 05-security-observability §8.
  - **Aceite:** criação do token por provedor com permissões mínimas, restrito aos repositórios escolhidos e com expiração curta; Claude Code (`claude mcp add --transport http … --header …` e `.mcp.json` com o token vindo de variável de ambiente, nunca literal); Cursor (`mcp.json` com `url` e `headers`); formato de `X-MCP-Repositories`; catálogo disponível no modo remoto e o que fica só no local (histórico); modelo de confiança em linguagem direta (o token passa pelo servidor a cada requisição, não é gravado nem logado; quem não quiser isso usa o modo local); limitações do plano gratuito (o serviço dorme após inatividade e a primeira chamada pode levar ~1 min ou dar timeout; limite de requisições por minuto); como hospedar a própria instância (Docker ou Render). A sintaxe de headers e variáveis de cada cliente é conferida na documentação atual do cliente.
  - **Depende de:** T9.2

- [ ] **T9.4 — Deploy e validação manual**
  - **Objetivo:** publicar a instância e validá-la com um cliente real e um repositório real.
  - **Arquivos:** `docs/remote-setup.md` (seção "Validação"), `specs/tasks/etapa-09-deploy-render.md`.
  - **Spec:** 05-security-observability §8.
  - **Aceite:** serviço criado no Render a partir do `render.yaml`; `/healthz` responde pela URL pública; Claude Code conectado via HTTP com um token fine-grained próprio; as 5 tools do catálogo remoto executadas em um repositório real; `get_pull_request_details` sem `X-MCP-Repositories` devolve `REPOSITORY_NOT_ALLOWED` citando o header; nos logs do Render, nenhuma ocorrência do token (busca pelo prefixo); tempo de cold start medido; tabela de resultados registrada no doc, com a URL pública.
  - **Depende de:** T9.3
