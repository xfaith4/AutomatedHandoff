# Preflight Architect handoff

Run from AutomatedHandoff with Node 22+ and Git 2.56. Use a trusted local repository. This manual provider boundary is independent of the loop's post-session Architect reviewer.

```powershell
$w = 'tests/workforce'
$run = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([guid]::NewGuid().ToString()))
node "$w/architect.mjs" . C3 "$w/c3.criteria.json" > "$run/brief.json"
Get-Content "$run/brief.json" -Raw
```

Review the sample criteria against the roadmap. A2 includes a suggested regression check. For another feature supply a JSON object mapping independent uppercase IDs to expected behavior. Review the brief for private information. Give the JSON to an approved Architect session and ask it to follow the instructions field and return only the response object. Save the raw reply without fences as answer.json in the same temporary directory.

```powershell
node "$w/architect.mjs" . C3 "$w/c3.criteria.json" "$run/answer.json"
node --test "$w/architect.test.mjs"
```

The second call rebuilds the brief from committed HEAD. Changes to the commit, prompt, evidence or criteria invalidate the previous response. The fingerprint detects mismatches, not authorship. An invalid reply exits nonzero. A blocked reply returns questions. A valid proposal exposes only the simulated scheduling summary alongside the held blueprint. Never clear holds based on a passing simulation.

For C3 check the public wrapper before assigning forwarding changes. If absent from evidence, a useful answer is a blocker asking which wrapper owns the parameter. New files and unsupported paths require further investigation. Review the proposed interfaces, proof quality, scope and budget independently. Neither the model nor its commands are launched by these scripts. No automatic approval or execution is provided.

## Optional single Claude CLI call

The manual flow above remains available. The separate invoke-architect.mjs entry point uses the same Claude installation as the loop via PATH. It does not read Start-Agent settings. Run the offline tests first and inspect the brief locally.

```powershell
node --test tests/workforce/invoke-architect.test.mjs
node tests/workforce/architect.mjs . C3 tests/workforce/c3.criteria.json
```

Use a trusted native CLI and approved account. On Windows, if needed, set $env:ARCHITECT_CLAUDE_PATH to the absolute claude.exe path. Shell wrappers such as .cmd are unsupported. Review user hooks and managed settings first. The next command sends the brief (including roadmap text, paths, identifiers and criteria) to Claude and may incur charges. The final arguments specify estimated USD budget and child timeout in seconds.

```powershell
node tests/workforce/invoke-architect.mjs . C3 tests/workforce/c3.criteria.json --live 1 120
```

One print-mode turn runs from a temporary directory with tools and slash commands disabled and an empty strict MCP config. The CLI inherits the local environment and account settings. This is not an OS sandbox. The timeout targets the direct process, not descendants or local Git scans. There are no retries. See the [Claude CLI reference](https://code.claude.com/docs/en/cli-reference) for version and estimated budget behavior. The cost estimate can differ from actual billing and overshoot before enforcement. A failed call may still cost money. Check usage before retrying.

A successful process returns estimatedUsd, budgetUsd and review. A blocked review preserves questions. A review-only simulation retains owner holds. Missing cost, excessive estimated cost, invalid JSON, stale briefs and unsuccessful calls exit nonzero. Verify on Windows with a small approved brief, confirm the reported cost and holds, and compare git status before and after. No launcher changes, PR creation or worker dispatch occur.

## Inspect acceptance evidence offline

Save the entire stdout from either the manual evaluation or the single CLI call as UTF-8 JSON. For example, append `> "$run/review.json"` to that invocation. A saved result from PR #10 works without another call. An unfinished exchange is different. The updated prompt changes the fingerprint, so finish it on the original commit or regenerate the brief and response together.

```powershell
$report = node tests/workforce/trace.mjs "$run/review.json" | ConvertFrom-Json
$report.status
$report.holds
$report.gaps | Format-Table
$report.rows | Format-List
node --test tests/workforce/trace.test.mjs
```

The trace command reads a local file only. It accepts a completed review, not a raw model response. A blocked result keeps its questions. For a proposal, inspect each criterion against the named consumer, interface, synthetic input and expected result, adverse case and verification step. Multiple components may contribute separate rows. An orphaned criterion appears in gaps. Earlier responses can lack fixtures and consumer names.

An evidence-gaps result identifies missing details or literal repetition of a criterion as its check. Owner-review means the structural checks found no gaps. Neither result approves work, verifies authenticity, refreshes the commit, executes checks or judges whether a proposed test is sufficient. Keep the original review and report local. Malformed input exits nonzero.
