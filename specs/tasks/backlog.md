# Backlog (pós v1.0)

Ideias **fora do escopo da v1.0**. Não implemente antes do release `v1.0.0`. Na Etapa 10, este arquivo vira a seção "Roadmap" do README.

| Versão sugerida | Item | Observação |
|---|---|---|
| v1.1 | Transporte Streamable HTTP | Exige autenticação/autorização (OAuth) antes de expor remotamente |
| v1.2 | Deploy em nuvem (ex.: AWS ECS/Lambda) | Depende da v1.1 |
| v1.3 | Métricas de tools e tracing (OpenTelemetry) | Hoje só existem logs estruturados |
| v1.4 | Integração SonarQube | Qualidade e cobertura como nova regra de risco |
| v1.5 | Integração Trivy | Vulnerabilidades como nova regra de risco |
| — | Retenção/limpeza de dados antigos no SQLite | Volume atual não justifica |
| — | Jira como fonte de issues | Novo adapter de issues, separado do code host |
