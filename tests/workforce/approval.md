# Freeze a planning decision

Use a trusted checkout root and one private, persistent directory per repository and feature outside the checkout. The input is a completed [Architect review](architect-guide.md) with all [criterion evidence](trace.mjs) present. A blocked answer requires investigation. Do not manufacture missing fixtures or dismiss a release gate.

## Prepare

From AutomatedHandoff in PowerShell 7, adjust the target, milestone and saved review path. Keep the exact criteria file used for that review.

```powershell
$target = (Get-Location).Path
$w = 'tests/workforce'
$history = Join-Path $HOME 'AutomatedHandoffReviews/AutomatedHandoff/C3'
New-Item -ItemType Directory -Force -Path $history | Out-Null
$inputs = @($target, 'C3', "$w/c3.criteria.json", "$history/review.json")
$decision = Join-Path $history 'decision-1.json'
node "$w/approval.mjs" prepare @inputs > $decision
if ($LASTEXITCODE) { throw 'Review not ready' }
```

Inspect the entire snapshot. Confirm file ownership, interfaces, affected consumers, contract version and synthetic examples. Shared files are discovery hints and may be incomplete. Edit only owner, extractionDecision and each decisions entry's resolution. Explain why extraction is needed or unnecessary. Record specific evidence for each hold. If any issue remains unresolved, stop here. This tool checks presence, not the truth of a decision.

## Record and verify

Only the owner should run approve. Use first for an empty history. Preserve the returned hash separately from the history.

```powershell
$receipt = node "$w/approval.mjs" approve @inputs $history first $decision | ConvertFrom-Json
if ($LASTEXITCODE) { throw 'No approval recorded' }
$receipt.hash
node "$w/approval.mjs" verify @inputs $history $receipt.hash
```

For a revision, prepare a new decision file and replace first with the previous trusted hash. Version numbers increase independently of the Architect's contract label. Each receipt includes the complete snapshot, decisions, timestamp and predecessor hash. Older receipts remain available for audit but cannot verify as current. Restore damaged history from a trusted backup.

All commands recheck committed HEAD, the current prompt, criteria and evidence. Working edits are outside this snapshot. A changed baseline requires a fresh review. A changed proposal requires fresh approval. Object key order is ignored in decision comparison, but the original brief fingerprint depends on the original criteria ordering. No Claude invocation, worker dispatch, staging changes or automatic release approval occurs.

Local hashes detect changes relative to a trusted receipt. They are not signatures or access controls. Protect the records as private project data. Run offline tests with `node --test tests/workforce/approval.test.mjs`.

## Generate a foreman plan from the approved review

Continue with the same PowerShell variables from above. For a new session restore the original inputs and your independently saved trusted receipt hash. Never select a replacement hash automatically from the history.

```powershell
$trustedHash = $receipt.hash
$rawPlan = node "$w/approved-plan.mjs" @inputs $history $trustedHash 3
if ($LASTEXITCODE) { throw 'No current approved plan' }
$workPlan = $rawPlan | ConvertFrom-Json
$workPlan.assignments | Format-Table wave, id, role, dependsOn, writes
$workPlan.assignments[0] | Format-List
$workPlan.assignments[0].acceptance | Format-List
```

The final argument bounds simultaneous assignments per wave (default 3). Use 1 for a serial comparison. The existing plan.mjs simulation remains independent and carries no approval. This command rebuilds the brief at committed HEAD, checks review evidence, verifies the trusted latest receipt and plans a temporary copy. It does not change the held review. A failed check exits nonzero without a JSON plan.

Inspect every assignment's interface, consumer, prerequisites, allowed writes, synthetic fixtures and adverse case. Compare shared paths with the owner decisions in the receipt. The report is a point-in-time plan, not a worker authorization. Regenerate after any change to the baseline or approval. Dirty working files are outside the snapshot. No budget enforcement, workspace isolation, model invocation, worker launch or publication happens here.

Run the disposable end-to-end fixture with `node --test tests/workforce/approved-plan.test.mjs`. It creates its own synthetic approval. No real owner decision is required for testing.
