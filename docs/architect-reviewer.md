# Architect reviewer between sessions (first version)

Status: wired into the loop on 2026-12-16, with Ben's approval, behind the opt-in `-ArchitectReview` switch.
The applied loop change is kept as `docs/proposed/Start-AgentLoop.architect-review.patch` for reference.
Roadmap: release 0.5, items AR1 to AR4.

## What it does

After each session, `Invoke-ArchitectReview.ps1` compares three things:

1. **What the session was asked to do:** the handoff's top entry as the session found it.
2. **What it changed:** `git diff` from the session's start commit to the working tree, plus new commits
   and untracked files.
3. **What the record says now:** the new handoff entry and `ROADMAP.md`.

It works in two layers, so the loop's own checks come before any model call:

| Layer | What | Cost | Output |
| --- | --- | --- | --- |
| Deterministic | 9 PowerShell checks (table below) | none | `checks`, and findings with `source: deterministic` |
| Model | One `claude -p --json-schema` call on Sonnet. It gets Read and Grep only, runs with `disableAllHooks`, `--strict-mcp-config` and `--no-session-persistence`, and reads the prompt from stdin. This is the same pattern as `Invoke-LoopSummary.ps1`. | ≤ `-MaxBudgetUsd` (0.50) | Findings with `source: model`, a verdict, a check of the Next item, and roadmap suggestions |

It writes four things and edits nothing in the repo:

- a `review` line in `agent-loop.log.jsonl`, with the full checks and findings
- one ledger line per finding in `.claude/state/architect-ledger.jsonl`, plus the optional cross-project
  ledger at `$env:AGENT_LOOP_GLOBAL_LEDGER`
- `runs/<runId>-s<n>-review-digest.md`, which is what the model read
- `runs/<runId>-s<n>-review-brief.md`, at most 900 characters, which the loop adds to the next session's brief

If the model call fails, the deterministic findings are still logged and ledgered. The verdict then comes
from those checks, with `verdictSource: checks`.

## Deterministic checks

| Check | Fails when | Finding code | Severity |
| --- | --- | --- | --- |
| `active-release` | Not exactly one `> Status: active` | AR-ACTIVE-RELEASE | error |
| `next-label-resolves` | The handoff has no `(X next)` label, the label is not a `[[ID]]`, or it says DONE while items are open | AR-HANDOFF-VAGUE / AR-NEXT-MISMATCH | warning / error |
| `next-label-open` | Next points at an item already `[x]`, or at one whose `depends:` items are open | AR-NEXT-MISMATCH | error / warning |
| `ids-kept` | An ID present at the start commit is gone | AR-ID-CHANGED | error |
| `checked-items-stamped` | An item was checked this session without `*(completed: YYYY-MM-DD)*` | AR-ROADMAP-UNMOVED | warning |
| `roadmap-moved` | Files outside the roadmap and handoff changed, but ROADMAP.md did not. Skipped on soft- and hard-limit rotations. | AR-ROADMAP-UNMOVED | warning |
| `commit-claim` | Did or Safe says "committed" but HEAD did not move | AR-CLAIM-CONTRADICTED | error |
| `tests-vs-claim` | Verified claims green, but the loop's own test run failed | AR-CLAIM-CONTRADICTED | error |
| `verified-has-evidence` | Verified is empty or has no number or exit code | AR-CLAIM-UNBACKED | warning |

The model adds what PowerShell can't judge:

- whether the session did the item it was pointed at
- whether its claims hold against the diff
- whether Next agrees with the roadmap's own next item
- scope creep, docs lag (X1), a loop decision with no log field, a crossed owner gate
- a handoff too vague for a fresh session to act on (AR-HANDOFF-VAGUE)

AR-HANDOFF-VAGUE is the miscommunication count you asked for.

## Contract

The contract is `architect-review.schema.json` (`$id: architect_review.v1`). It is a superset of the
`review_findings.v1` contract from your other project, the one your `critic` agent is bound to in
`active-agents.yaml`. Every finding carries the four fields that contract requires: `severity`
(`info|warning|error`), `file`, `message` and `evidence`. So the findings array validates as
`review_findings.v1` as-is. The extra fields are:

- `code`: the fixed AR-* catalog, so the ledger can count by kind across runs
- `claim`: what the handoff said
- `recommendation`: the fix, addressed to the next session

The top level adds `verdict`, `headline`, `itemWorked`, `nextItemCheck`, `roadmapSuggestions` (input for
a later Technical Writer step) and `briefNote`.

## Tests

`pwsh -NoProfile -File tests/Test-ArchitectReview.ps1` ran 11 scenarios, 0 failed, on PowerShell 7.4.6
(Linux). Each scenario builds a throwaway git repo and uses `tests/Fake-Reviewer.ps1` as the CLI. The
scenarios cover:

- a clean session (all checks pass, no ledger lines)
- deterministic drift (6 checks fail, ledger matches findings)
- an unmoved roadmap, and a mid-item rotation that skips that check
- model findings merged in, plus the global ledger
- the text-fallback output
- a model error and a crash, where the checks are still logged
- `-DigestOnly`, which makes no call
- the read-only call itself: the exact tools, hooks off, no MCP, no write tool, `TK_DISABLE` scoped,
  and the digest path given in the prompt
- the contract's compatibility with `review_findings.v1`

Two more checks:

- **Patched loop, smoke run.** I applied the patch to a copy and ran 2 sessions against Fake-Claude with
  `-ArchitectReview`. Each session got a `review` line and `session.review`. The session-2 brief carried
  the session-1 review note. The "asked to do" part came from the pre-session handoff copy. The patched
  file has 0 parse errors.
- **Real ROADMAP.md and current-handoff.md, `-DigestOnly`.** All checks pass. This found and fixed one
  bug: the example items in the authoring comment (`[[M3]]`…) had been parsed as milestones.

Not verified:

- **A live Sonnet review.** The container's `claude` is not signed in, and the call failed with an auth
  error. The failure path logged it correctly.
- **The full `tests/Test-AgentLoop.ps1` suite on the patched loop.** It needs
  `~/.claude/scripts/Add-RunHandoffEntry.ps1`, which is not here. The switch is off by default, so
  existing scenarios should be unaffected, but that is unmeasured.

## Guesses (marked; each is a one-line change if wrong)

1. **Off by default:** `-ArchitectReview` turns it on. It adds a model call per session, and "measure,
   never claim" argues for a baseline first.
2. **Advisory only.** It feeds the next brief and the ledger but never stops the loop. A later
   `-StopOnReviewDrift <n>`, like `-StopOnTestFailures`, could make `drift` block an until-done run.
3. **Read and Grep only, no Glob.** That is what the task named. The summary call also has Glob.
4. **Budget is $0.50 per review, on Sonnet.** Review cost counts toward the loop's `-MaxCostUsd` total.
5. **The diff base is the session's start commit, against the working tree.** Uncommitted changes from
   before the session show up too, and the prompt tells the model not to credit them.
6. **Failed and rate-limited sessions are not reviewed.**
7. **"Verified has evidence" means it contains a digit or `exit 0`.** That is crude on purpose; the model
   judges the rest.
8. **The ledger is per repo, plus an opt-in global path (an env var).** The env var is how cross-project
   learning would work without a config file.
9. **The AR-* code catalog** (12 codes, including AR-OTHER). It is fixed so counts stay comparable across
   projects.

## Edits made to existing files (applied 2026-12-16)

| File | Change |
| --- | --- |
| `Start-AgentLoop.ps1` | The patch in `docs/proposed/`, 107 lines, which applies cleanly. It adds `-ArchitectReview`, `-ReviewModel` and `-ReviewMaxBudgetUsd`; copies the handoff before each session; runs the review after tests; logs `session.review` and `loop-start.architectReview`; passes the review into `New-SessionBrief` ahead of the roadmap part. |
| `Start-Agent.ps1` | Pass `-ArchitectReview`, `-ReviewModel` and `-ReviewMaxBudgetUsd` through. |
| `Install-AgentLoop.ps1` (line 32) and `tests/Test-AgentLoop.ps1` (line 767) | Add `Invoke-ArchitectReview.ps1`, `ArchitectReviewPrompt.md` and `architect-review.schema.json` to the runtime file lists. |
| `tests/Test-AgentLoop.ps1` | Two scenarios: one with the review on, which checks the `review` line, `session.review` and the next brief; and one with the review off, which checks there is no `review` line. |
| `README.md`, `CLAUDE.md` | A section like the summary's: parameters, log fields, files (X1). |
| `ROADMAP.md` | A planned release, "0.5 — Architect review between sessions": AR1 (wiring and tests), AR2 (report panel for `session.review` and ledger counts), AR3 (cross-project ledger rollup), AR4 (owner live check). Release 0.3 stays the only active one. |
| `AgentLoopReport.html` | Not changed. Rendering `session.review` is AR2. |
| `tests/Fake-Claude.ps1` | A call with `--json-schema` goes to `Fake-Reviewer.ps1`, so the step counter does not advance. |

## Your checks

```powershell
pwsh -NoProfile -File tests\Test-AgentLoop.ps1        # full suite; not runnable in my container
pwsh -NoProfile -File tests\Test-ArchitectReview.ps1
Start-Agent -UpdateOnly
Start-Agent F:\Development\20_Staging\Financial\MyFinancialLedger -Max 2 -ArchitectReview
```

Then confirm three things:

- **The log:** each `session` line has `review.verdict`, and a matching `review` line has `costUsd`.
- **The brief:** `runs/<stamp>-s2-brief.md` contains "Architect review of session 1".
- **The ledger:** `.claude/state/architect-ledger.jsonl` exists if there were findings.

Record the review cost per session. That is the number guess 4 depends on.
