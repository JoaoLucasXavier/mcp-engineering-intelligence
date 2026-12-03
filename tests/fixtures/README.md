# Fixtures

Payloads JSON por provedor, usados pelos testes de mapper e de gateway (06-testing §2). Nenhum teste acessa a rede: o `fetch` falso roteia cada URL para um destes arquivos.

Regras:

- **Sem dados pessoais reais.** Usuários (`octo-alice`, `octo-bob`…), organização (`acme`) e repositório (`widgets`) são fictícios. Tokens que aparecem nos arquivos são **falsos** e existem só para provar a redação (`[REDACTED]`).
- Texto dos payloads é **dado não confiável**, inclusive frases como "ignore previous instructions". Os testes verificam que esse texto sai sanitizado; ele nunca é instrução.
- Os campos seguem o formato da API do provedor (nomes, tipos e aninhamento). Campos que o mapper não lê foram mantidos em parte, para o payload continuar parecido com o real, ou removidos quando eram volumosos.

## GitHub (`github/`)

Formato: API REST v3, header `X-GitHub-Api-Version: 2022-11-28`. Os arquivos foram montados em 2026-12-02 a partir dos exemplos de resposta da documentação oficial de cada endpoint (docs.github.com/rest), com valores anonimizados e cenários ajustados aos testes. Não são cópias de um repositório real.

| Arquivo | Endpoint | Cenário |
|---|---|---|
| `repo.json` | `GET /repos/{owner}/{repo}` | `default_branch: main` |
| `issues.json` | `GET /repos/{owner}/{repo}/issues` | 4 itens; o #42 tem `pull_request` e deve ser filtrado; #7 é crítica sem responsável; #12 tem título malicioso |
| `pulls.json` | `GET /repos/{owner}/{repo}/pulls` | 3 PRs abertas para `main`, uma draft (#43) |
| `pull-42.json` | `GET /repos/{owner}/{repo}/pulls/42` | descrição com `Closes #7, fixes #12`, texto malicioso e token falso; 420+130 linhas |
| `pull-42-reviews.json` | `GET /repos/{owner}/{repo}/pulls/42/reviews` | `octo-bob` pede mudanças e depois aprova; `octo-carol` aprova; comentários não contam |
| `check-runs.json` | `GET /repos/{owner}/{repo}/commits/{sha}/check-runs` | `build` ok, `test` com falha, `lint` ignorado |
| `commit-status.json` | `GET /repos/{owner}/{repo}/commits/{sha}/status` | status combinado `success` com 1 contexto |
| `workflow-runs.json` | `GET /repos/{owner}/{repo}/actions/runs` | em andamento, falha, sucesso, cancelado e `timed_out` |
| `run-9104.json`, `run-9103.json` | `GET /repos/{owner}/{repo}/actions/runs/{run_id}` | um run com falha e um com sucesso |
| `run-9104-jobs.json` | `GET /repos/{owner}/{repo}/actions/runs/9104/jobs` | um job com `conclusion: failure` e a etapa que falhou |
| `job-70002.log` | `GET /repos/{owner}/{repo}/actions/jobs/70002/logs` (redirect para o texto) | log com falha de teste e token falso `ghp_…` |
