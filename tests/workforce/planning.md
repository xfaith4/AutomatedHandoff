# Blueprint to reviewed assignments

Run from the repository root with Node 22 or newer.

```powershell
node tests/workforce/plan.mjs tests/workforce/blueprint.json 3
node --test tests/workforce/plan.test.mjs tests/workforce/review.test.mjs
```

The planner reads a curated blueprint. It emits ownership decisions, a proposal compatible with review.mjs, and the [simulation](simulation.md) results. Invalid plans exit nonzero. No subprocess, agent, repository scan or deployment runs.

The architect supplies required criteria independently of component proofs, the frozen contract, integration component ID and unresolved holds. Each component describes one named output, consumed outputs, files, behavior and checks keyed by criterion. Use consumes for actual implementation dependencies. A worker using a frozen fixture can omit the corresponding provider dependency. The integration owner waits for every group.

Try these changes separately in scratch copies of blueprint.json.

| Change | Expected review |
| --- | --- |
| None | dates and evidence together, then resolver |
| Make evidence consume coverage | dates then evidence then resolver |
| Add src/history/dates.ts to evidence files | One worker owns both checks, then resolver |
| Add a hold or reserve the same file as resolver | Stop for blueprint revision |

The lowest component ID labels each merged group. Review combined scope manually before accepting it. The planner cannot infer missing dependencies or judge test quality. Paths are synthetic and the zero SHA is a planning placeholder. This experiment does not implement budget enforcement, isolation or the PowerShell release gates.
