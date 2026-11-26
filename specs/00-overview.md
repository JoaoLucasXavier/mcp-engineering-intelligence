# 00 — Visão geral

> Documento de entrada das especificações. Leia este primeiro.

## 1. O que é

**MCP Engineering Intelligence** é um servidor MCP (Model Context Protocol) em Node.js + TypeScript que conecta assistentes de IA (Claude Code, Cursor, etc.) aos dados de engenharia de um repositório hospedado no **GitHub, GitLab ou Bitbucket**.

Ele permite que a IA consulte issues, analise Pull Requests, investigue falhas de CI/CD, avalie a prontidão de um release e compare o estado atual com o histórico salvo localmente em SQLite.

## 2. Problema

As informações para investigar um problema ficam espalhadas entre issues, PRs, reviews, execuções de pipeline e histórico. O desenvolvedor abre várias páginas e cruza tudo manualmente.

O servidor expõe esses dados como **tools MCP com contratos estritos**. Com isso a IA responde com base em dados verificáveis, por exemplo:

- "Quais PRs estão com risco de atrasar o próximo release?"
- "Por que o pipeline desta PR está falhando?"
- "Quais issues críticas ainda não têm responsável?"
- "O que mudou desde a última sincronização?"

**Princípio central:** o servidor nunca inventa conclusões. A classificação de risco é **determinística**. Cada risco traz a regra acionada, a evidência e o link de origem. A IA apenas explica.

## 3. Escopo da versão 1.0

| # | Capacidade | Descrição |
|---|---|---|
| F1 | Repositórios autorizados | Só acessa repositórios listados na configuração (allowlist). |
| F2 | Buscar issues | Filtros por estado, labels, responsável, com limite. |
| F3 | Detalhar Pull Request | Alterações, reviews, checks e issues vinculadas. |
| F4 | Listar execuções de pipeline | Por branch e status, com duração e link. |
| F5 | Resumir falha de pipeline | Jobs/etapas que falharam e trecho relevante do log. |
| F6 | Avaliar prontidão de release | Regras determinísticas de risco com evidências. |
| F7 | Sincronizar repositório | Persiste estado atual + snapshot agregado no SQLite (idempotente). |
| F8 | Consultar histórico | Evolução dos indicadores entre sincronizações. |
| F9 | Multi-provedor | GitHub (primeiro), GitLab e Bitbucket via adapters independentes. |

### Fora de escopo (v1.0)

- Dashboard web ou qualquer UI.
- Autenticação própria de usuários / multi-tenant.
- **Qualquer escrita no provedor** (fechar issue, aprovar, merge, criar branch, comentar).
- Execução de comandos arbitrários ou endpoints HTTP escolhidos pelo modelo.
- Transporte remoto (Streamable HTTP), deploy em nuvem, Kubernetes.
- Jira, Slack, SonarQube, Trivy.
- PostgreSQL ou ORM pesado.

Essas evoluções entram na seção "Roadmap" do README (Etapa 10). Não implemente nenhuma delas antes do release v1.0.0.

## 4. Glossário e mapeamento entre provedores

O domínio usa termos neutros. Cada adapter traduz o vocabulário do seu provedor.

| Termo do domínio | GitHub | GitLab | Bitbucket Cloud |
|---|---|---|---|
| `Repository` | repository (`owner/repo`) | project (`group/subgroup/project`) | repository (`workspace/repo_slug`) |
| `Issue` | issue (excluindo PRs) | issue | issue (issue tracker, se habilitado) |
| `PullRequest` | pull request | merge request | pull request |
| `Review` aprovada | review `APPROVED` | approval | participant `approved: true` |
| `Check` | check run + commit status | pipeline do MR / commit status | commit status (build) |
| `PipelineRun` | workflow run | pipeline | pipeline |
| `PipelineJob` | job | job | step |

Quando um provedor não suporta uma capacidade (ex.: issue tracker desabilitado no Bitbucket), o adapter retorna o erro `CAPABILITY_NOT_SUPPORTED`. Ele nunca retorna uma lista vazia "falsa".

## 5. Mapa das especificações

| Arquivo | Conteúdo |
|---|---|
| [01-architecture.md](01-architecture.md) | Camadas, estrutura de pastas, stack, decisões técnicas |
| [02-mcp-contracts.md](02-mcp-contracts.md) | Tools, resources, prompts, envelope de resposta e erros |
| [03-data-model.md](03-data-model.md) | Schema SQLite, migrations, sincronização e snapshots |
| [04-risk-rules.md](04-risk-rules.md) | Regras determinísticas de risco e thresholds |
| [05-security-observability.md](05-security-observability.md) | Fronteira de segurança, prompt injection, logs |
| [06-testing.md](06-testing.md) | Estratégia de testes e CI multi-plataforma |
| [tasks/README.md](tasks/README.md) | Plano de execução: etapas e checklists |

## 6. Definição de pronto (v1.0.0)

- [ ] Servidor conecta ao Claude Code via stdio e lista tools, resources e prompts.
- [ ] 7 tools, 5 resources e 4 prompts implementados conforme [02-mcp-contracts.md](02-mcp-contracts.md).
- [ ] Integração real com GitHub, GitLab e Bitbucket (cada um com testes de adapter).
- [ ] SQLite com migrations versionadas, sincronização idempotente e histórico consultável.
- [ ] Análise de release com regras determinísticas e evidências.
- [ ] Entradas validadas com Zod; erros padronizados e recuperáveis.
- [ ] Testes unitários, de integração e de protocolo MCP passando.
- [ ] CI verde no GitHub Actions, GitLab CI e Bitbucket Pipelines.
- [ ] README, `docs/architecture.md`, `docs/security.md` e ADRs publicados.
- [ ] Tokens nunca aparecem em logs, respostas ou banco.
