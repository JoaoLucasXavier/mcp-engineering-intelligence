@AGENTS.md

## Específico do Claude Code

- `/next-task [ID]` executa o ciclo completo de uma tarefa: spec → implementação → `pnpm run verify` → checkbox → commit sugerido.
- A skill `mcp-tool` define o padrão para criar ou alterar tools, resources e prompts em `src/mcp/`. Use-a na Etapa 06 e em qualquer mudança de contrato MCP.
- Para revisar antes de commitar, use os comandos nativos `/code-review` e `/security-review` (este último é obrigatório na T12.5).
- Permissões do projeto ficam em `.claude/settings.json`: comandos de verificação liberados e `.env` bloqueado. Preferências pessoais vão em `.claude/settings.local.json` (ignorado pelo Git).
- Trabalhe uma etapa por sessão. Ao trocar de etapa, use `/clear` para manter o contexto enxuto. O estado do projeto fica nos checkboxes, não na conversa.
