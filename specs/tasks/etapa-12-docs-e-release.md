# Etapa 12 — Documentação, revisão de segurança e release v1.0.0

**Resultado:** projeto pronto para avaliação técnica: documentação pública clara, segurança revisada e release publicado.

**Specs:** [00-overview.md](../00-overview.md) §6 · [05-security-observability.md](../05-security-observability.md) §7

---

- [ ] **T12.1 — README completo**
  - **Arquivos:** `README.md`.
  - **Aceite:** nesta ordem: nome e descrição; problema; demonstração (GIF/vídeo curto ou transcrição); diagrama de arquitetura (Mermaid); tabela de tools/resources/prompts; provedores suportados (GitHub, GitLab, Bitbucket) com o mapeamento de termos; stack; os dois modos de uso (**remoto**, com a URL da instância pública e o token do próprio usuário, e **local** via stdio), com uma tabela do que cada um oferece; instalação local; criação de token com permissões mínimas **por provedor**; conexão ao Claude Code e ao Cursor nos dois modos (link para `docs/remote-setup.md`); exemplos de perguntas; schema SQLite (resumo); segurança (resumo + link); testes (comandos); ADRs (links); roadmap (de `specs/tasks/backlog.md`). Badges de CI e licença. Sem afirmações que o código não sustenta.

- [ ] **T12.2 — `docs/architecture.md`**
  - **Aceite:** camadas e regra de dependência; os dois modos de execução e o que muda na composição (credenciais de env × de headers, com × sem SQLite); diagrama de sequência (Mermaid) de `analyze_release_readiness`; como adicionar um novo provedor (passo a passo citando o port e a suite de contrato). Até ~2 páginas, linkando `specs/` para detalhes.

- [ ] **T12.3 — `docs/security.md`**
  - **Aceite:** modelo de ameaças curto (token, prompt injection, SSRF/endpoint arbitrário, vazamento em logs, repositório não autorizado e, no modo remoto, token em trânsito pelo servidor, vazamento entre usuários, DNS rebinding e abuso do endpoint público) com a mitigação implementada e onde está no código/testes.

- [ ] **T12.4 — ADRs**
  - **Arquivos:** `docs/adr/0001-*.md` … `0008-*.md` (formato: Contexto, Decisão, Alternativas consideradas, Consequências; máx. 1 página cada).
  - **Aceite:** 0001 SQLite + `better-sqlite3` sem ORM; 0002 transportes: stdio local + Streamable HTTP stateless, e versão do SDK MCP fixada; 0003 arquitetura em camadas com ports/adapters; 0004 análise de risco determinística; 0005 snapshots agregados por sync; 0006 fronteira read-only, allowlist e tratamento de conteúdo não confiável; 0007 credenciais por requisição no modo remoto (PAT em header, servidor sem segredos nem estado; OAuth como evolução); 0008 hospedagem gratuita no Render (alternativas: Cloud Run, Cloudflare Workers, que exigiria trocar o `better-sqlite3`). (Opcional: 0009 multi-provedor via `fetch` próprio em vez de SDKs.)

- [ ] **T12.5 — Revisão de segurança**
  - **Aceite:** todos os itens do checklist em 05-security-observability §7 marcados; rodar `/security-review` (Claude Code) ou revisão equivalente e resolver os achados relevantes; resultado resumido no corpo do commit.

- [ ] **T12.6 — Release v1.0.0**
  - **Arquivos:** `CHANGELOG.md`, `package.json` (`version: 1.0.0`).
  - **Aceite:** todas as etapas `[x]` em `specs/tasks/README.md`; checklist de "Definição de pronto" em 00-overview §6 completo; `pnpm run verify` verde localmente e no CI; tag `v1.0.0` anotada; release publicado no provedor de hospedagem escolhido com notas do CHANGELOG.
