# Etapa 10 — Documentação, revisão de segurança e release v1.0.0

**Resultado:** projeto pronto para avaliação técnica: documentação pública clara, segurança revisada e release publicado.

**Specs:** [00-overview.md](../00-overview.md) §6 · [05-security-observability.md](../05-security-observability.md) §7

---

- [ ] **T10.1 — README completo**
  - **Arquivos:** `README.md`.
  - **Aceite:** nesta ordem: nome e descrição; problema; demonstração (GIF/vídeo curto ou transcrição); diagrama de arquitetura (Mermaid); tabela de tools/resources/prompts; provedores suportados (GitHub, GitLab, Bitbucket) com o mapeamento de termos; stack; instalação; criação de token com permissões mínimas **por provedor**; conexão ao Claude Code e ao Cursor; exemplos de perguntas; schema SQLite (resumo); segurança (resumo + link); testes (comandos); ADRs (links); roadmap (de `specs/tasks/backlog.md`). Badges de CI e licença. Sem afirmações que o código não sustenta.

- [ ] **T10.2 — `docs/architecture.md`**
  - **Aceite:** camadas e regra de dependência; diagrama de sequência (Mermaid) de `analyze_release_readiness`; como adicionar um novo provedor (passo a passo citando o port e a suite de contrato). Até ~2 páginas, linkando `specs/` para detalhes.

- [ ] **T10.3 — `docs/security.md`**
  - **Aceite:** modelo de ameaças curto (token, prompt injection, SSRF/endpoint arbitrário, vazamento em logs, repositório não autorizado) com a mitigação implementada e onde está no código/testes.

- [ ] **T10.4 — ADRs**
  - **Arquivos:** `docs/adr/0001-*.md` … `0006-*.md` (formato: Contexto, Decisão, Alternativas consideradas, Consequências; máx. 1 página cada).
  - **Aceite:** 0001 SQLite + `better-sqlite3` sem ORM; 0002 stdio como transporte inicial + versão do SDK MCP fixada; 0003 arquitetura em camadas com ports/adapters; 0004 análise de risco determinística; 0005 snapshots agregados por sync; 0006 fronteira read-only, allowlist e tratamento de conteúdo não confiável. (Opcional: 0007 multi-provedor via `fetch` próprio em vez de SDKs.)

- [ ] **T10.5 — Revisão de segurança**
  - **Aceite:** todos os itens do checklist em 05-security-observability §7 marcados; rodar `/security-review` (Claude Code) ou revisão equivalente e resolver os achados relevantes; resultado resumido no corpo do commit.

- [ ] **T10.6 — Release v1.0.0**
  - **Arquivos:** `CHANGELOG.md`, `package.json` (`version: 1.0.0`).
  - **Aceite:** todas as etapas `[x]` em `specs/tasks/README.md`; checklist de "Definição de pronto" em 00-overview §6 completo; `pnpm run verify` verde localmente e no CI; tag `v1.0.0` anotada; release publicado no provedor de hospedagem escolhido com notas do CHANGELOG.
