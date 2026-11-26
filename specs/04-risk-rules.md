# 04 — Regras de risco (determinísticas)

## 1. Princípios

- Regras são **funções puras** em `src/domain/risk/`. Recebem entidades do domínio, a config de thresholds e `now` e devolvem `RiskFinding[]`.
- Não usam LLM nem aleatoriedade. A mesma entrada sempre gera a mesma saída.
- Toda regra produz **evidência**: os valores observados que dispararam a regra.
- Se faltar dado para avaliar uma regra (ex.: R06 sem snapshot anterior), ela entra em `rulesSkipped` com o motivo. **Não** assumir valor padrão.
- A política tem versão (`policyVersion: "1"`). Mudou uma regra ou nível padrão: incremente a versão.

## 2. Formato do resultado

```ts
type RiskLevel = "HIGH" | "MEDIUM" | "LOW";

interface RiskFinding {
  ruleId: "R01" | "R02" | "R03" | "R04" | "R05" | "R06" | "R07";
  level: RiskLevel;
  title: string;                       // ex.: "PR #42 has failing checks"
  target: { kind: "pull_request" | "issue" | "pipeline" | "repository"; id: string; url: string };
  evidence: Record<string, string | number | boolean | string[]>;
  evaluatedAt: string;                 // ISO UTC
}
```

## 3. Regras (policyVersion 1)

| ID | Nível | Alvo | Dispara quando | Evidência obrigatória |
|---|---|---|---|---|
| **R01** PR com checks falhando | HIGH | PR | `checks.state === "failure"` | `checksState`, `failedChecks[]` (nomes) |
| **R02** PR sem aprovação | MEDIUM | PR | PR não-draft e `reviews.approved === false` | `approvals: 0`, `changesRequested[]` |
| **R03** PR parada | LOW | PR | PR não-draft e `ageDays > RISK_PR_STALE_DAYS` | `ageDays`, `thresholdDays`, `createdAt` |
| **R04** Issue crítica sem responsável | HIGH | Issue | issue aberta, com ≥ 1 label em `RISK_CRITICAL_LABELS` (case-insensitive) e `assignees.length === 0` | `labels[]`, `matchedLabel` |
| **R05** Falha recorrente de pipeline | MEDIUM | Pipeline (base branch) | nos últimos `RISK_PIPELINE_FAILURE_WINDOW` runs **concluídos** da base branch, falhas ≥ `RISK_PIPELINE_FAILURE_MIN` | `failures`, `window`, `lastFailureUrl` |
| **R06** Crescimento de PRs abertas | LOW | Repositório | existe snapshot anterior com `open_pull_requests ≥ 5`, e `(atual − anterior) / anterior × 100 ≥ RISK_OPEN_PR_GROWTH_PCT` | `before`, `after`, `growthPct`, `previousSnapshotAt` |
| **R07** PR grande | LOW | PR | `additions + deletions > RISK_PR_LARGE_LINES` | `additions`, `deletions`, `thresholdLines` |

Notas:
- **Idade (`ageDays`)**: `floor((now − createdAt) / 86_400_000)`. Usa o `Clock` injetado.
- **Drafts**: excluídos de R02 e R03, contados em `summary.draftPullRequests`. R01 e R07 continuam valendo para drafts.
- **R05 com histórico**: usa runs live da base branch. Se houver menos runs concluídos que o mínimo, a regra vai para `rulesSkipped` com o motivo `"insufficient runs (n)"`.
- **R06** sempre lê do SQLite. Sem snapshot anterior, vai para `rulesSkipped` com o motivo `"no previous snapshot; run sync_repository"`. O piso de 5 PRs evita alarme com números pequenos (ex.: 1 → 2 = +100%).

## 4. Status agregado

```
BLOCKED  se existe ≥ 1 finding HIGH
AT_RISK  senão, se existe ≥ 1 finding MEDIUM
READY    caso contrário (findings LOW são informativos)
```

Ordenação dos findings: nível (HIGH → LOW), depois `ruleId`, depois `target.id`.

## 5. Exposição

- `analyze_release_readiness` aplica todas as regras.
- `get_pull_request_details` aplica apenas as regras de PR (R01, R02, R03, R07).
- O resource `engineering://policies/release-readiness` publica esta tabela com os thresholds **efetivos** da configuração atual. Assim o modelo sabe exatamente qual critério foi usado.

## 6. Testes obrigatórios (por regra)

Para cada regra, teste unitário com: (a) caso que dispara, (b) caso que não dispara, (c) valor exatamente no limite, (d) evidência completa no finding. Para o status agregado, uma tabela de casos com combinações de níveis.
