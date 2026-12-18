# Local planning readiness · schema version 1

Start with the [approved plan](approval.md). Keep the trusted receipt hash independent of the history. Use the same PowerShell 7 variables. The example policy hg0.limits.json covers only the synthetic dates, evidence and resolver assignments. For another feature create a separate limits.json outside the target with exactly its assignment IDs. Choose a short project alias without spaces. These illustrative limits do not set spending defaults.

```powershell
node --test tests/workforce/approved-plan.test.mjs
$policy = Join-Path $history 'limits.json'
$raw = node "$w/readiness.mjs" @inputs $history $trustedHash $policy
$code = $LASTEXITCODE
if ($code -notin 0,2) { throw 'No usable snapshot' }
$snapshot = $raw | ConvertFrom-Json
$snapshot.budget
$snapshot.decisions | Format-Table code, jobId, criterion, question
$snapshot.assignments | Format-Table id, status, usdCents, sessions
```

## Policy and results

- workers limits parallelism. maxUsdCents and maxSessions cover the entire plan. Each assignment, including integration, needs positive integer usdCents and sessions. Reserve room for expected retries within each allocation. Unknown fields, incomplete policies, overflow and invalid approvals fail with exit 1 and no report.
- Exit 0 means plan-ready. The first wave is planned and dependent jobs are waiting. No job has started. Exit 2 means blocked. Every assignment is held, waves are empty and decisions identify the planning changes needed. Resolve by revising limits or obtaining a corrected, newly approved review. Never edit an output report to authorize work.
- The approved plan validates paths, dependencies and coverage. The extra check rejects verification text that merely repeats the objective. A human must still judge independence and quality. Limits are arithmetic preflight checks only. No execution ledger, enforcement, model call, reservation or billing occurs.

## Dashboard contract

The snapshot is local JSON. dispatchAllowed is always false. The receipt anchors the reviewed scope. Policy changes do not modify the approval. The planId digest binds the project, receipt, allocations, worker limit and findings. Key assignments by planId and id. Decision IDs are stable across identical evaluations. Each has an open status, code, question and affected job and criterion when applicable. Codes are budget, sessions and check.

Display allocated amounts separately from spentUsdCents and usedSessions. Null means unmeasured, never zero. The same report can be read without parsing prompts or terminal text. No account data, source paths, checks, raw model output or owner notes are copied into this summary. Treat project and contract labels, hashes and IDs as private. The report is neither a live feed nor an authenticated remote control. Discard cached state after any approval or policy change. Refuse unsupported schema versions.
