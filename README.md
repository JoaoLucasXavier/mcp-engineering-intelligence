# MCP Engineering Intelligence

Servidor MCP (stdio) em Node.js + TypeScript que expõe issues, Pull Requests e pipelines do GitHub, GitLab e Bitbucket para assistentes de IA, com análise de risco de release determinística e histórico em SQLite.

> **Status:** em desenvolvimento. Ainda não há funcionalidades utilizáveis.

## Requisitos

- Node.js 24 LTS (versão em [`.nvmrc`](.nvmrc))

## Comandos

```bash
npm ci            # instala as dependências
npm run verify    # typecheck + lint + format:check + build + testes
```

## Especificação

O escopo, a arquitetura e o plano de execução estão em [`specs/`](specs/). Comece por [`specs/00-overview.md`](specs/00-overview.md).

## Licença

[MIT](LICENSE)
