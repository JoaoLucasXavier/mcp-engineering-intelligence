# Backlog (pós v1.0)

Ideias **fora do escopo da v1.0**. Não implemente antes do release `v1.0.0`. Na Etapa 12, este arquivo vira a seção "Roadmap" do README.

| Versão sugerida | Item | Observação |
|---|---|---|
| v1.1 | OAuth / GitHub App no modo remoto | Substitui o PAT em header por autorização conforme a spec de autorização do MCP (o servidor vira resource server; sem *token passthrough*). Ver 05-security §8 |
| v1.2 | Histórico remoto em PostgreSQL | `sync_repository`, `get_repository_history` e resources locais no modo remoto, com dados isolados por usuário (identidade vinda do OAuth da v1.1). Hoje o modo remoto é stateless |
| — | Outras hospedagens (Cloud Run, Fly.io) | O Render gratuito dorme após inatividade; avaliar se o uso justificar |
| v1.3 | Métricas de tools e tracing (OpenTelemetry) | Hoje só existem logs estruturados |
| v1.4 | Integração SonarQube | Qualidade e cobertura como nova regra de risco |
| v1.5 | Integração Trivy | Vulnerabilidades como nova regra de risco |
| — | Retenção/limpeza de dados antigos no SQLite | Volume atual não justifica |
| — | Jira como fonte de issues | Novo adapter de issues, separado do code host |
