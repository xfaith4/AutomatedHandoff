# AutomatedHandoff — Product & Engineering Roadmap

> Project status: Active
>
> Product direction: Unattended Claude Code runs that cost less to restart each session, leave handoffs the next session can trust, and log every loop decision so Ben can see why it happened.

<!--
AUTHORING RULES (not rendered as a section; parsers and agents should still read this comment)

1. SINGLE SOURCE OF TRUTH FOR "ACTIVE": the active release is whichever release
   section below carries `> Status: active`. Do not restate which release is
   active up here in the header — a second field here would just be a second
   place for that fact to go stale. Exactly one release should be `active` at
   any time (see Section 8 guardrail).

2. STATUS VOCABULARY IS LOWERCASE AND FIXED: planned | active | blocked |
   validation | done | archived. Parsers normalize case and common aliases
   (e.g. "in progress" -> active, "shipped" -> done), but always author in
   lowercase to avoid relying on that normalization.

3. MILESTONE IDS (recommended, not required for L3/L4 scoring): prefix a
   checklist item with a short stable tag so it can be referenced from
   roadmap-events.jsonl and from other milestones without relying on the
   wording staying the same:
     - [ ] [[M3]] Implement retry backoff in Poll-Provider.ps1
           `check: pwsh ./tests/Poll-Provider.Tests.ps1`
   Reference a dependency inline when order matters and isn't top-to-bottom:
     - [ ] [[M4]] Wire backoff into dispatcher (depends: M3)
           `check: pwsh ./tests/Dispatcher.Tests.ps1`
   Once assigned, an ID is permanent — never reassign it to a different item.

   Exact form, because these are now parsed rather than decorative:
     - The ID is `[[` + one or more of `A-Z a-z 0-9 . _ -` + `]]`, and it comes
       IMMEDIATELY after the checkbox, before the item text.
     - Case is significant: `[[M4]]` and `(depends: m4)` do not match.
     - The dependency tag is `(depends: ...)` and may appear anywhere in the
       item's first line. Several IDs are COMMA-separated:
         - [ ] [[M5]] Ship the thing (depends: M3, M4)
               `check: pwsh ./tests/Ship.Tests.ps1`
     - Dependencies resolve within this file only. Referencing an ID no item
       declares raises ROADMAP-013; a cycle raises ROADMAP-014.
     - Both markers are stripped from the item's display text, exactly as
       ordinary `[tags]` are, so the console shows the wording and not the
       notation.

4. TOKEN / COST DATA LIVES IN THE LEDGER, NOT HERE: do not hand-maintain a
   running token or dollar total inline in this file. That number decays the
   moment it's not updated. roadmap-events.jsonl is the append-only, always-
   current source; ROADMAP_BUDGET_MODEL.md explains how it's valued. The
   optional Phase plan table below is a point-in-time *estimate* for planning,
   not a running actual.

5. "Recently Completed" (Section 6) is NOT a mirror of the `[x]` items already
   sitting inside active/planned release sections above — leave those where
   they are. Section 6 only holds completed work whose original release
   section has since been archived or removed from Section 5, so that
   history survives even after the section that produced it is gone.
   Alternatively, that surviving history may live in a separate archive file
   instead of Section 6 — a supported layout, not a deviation. See the
   "External archive option" under Section 6 for the required pointer
   convention that makes the split self-describing.

6. "Dispatch readiness" in the Release Index (Section 4) is a computed field
   (derived from `normalizedStatus` + open audit findings), not something to
   hand-author differently from what the tooling would compute. If you're
   filling this out by hand because no tooling exists yet, treat it as a
   best-effort mirror of release status + known blockers, not a separate
   judgment call.

7. THIS FILE OPENS AND CLOSES EVERY AGENT RUN. An agent reads this file before
   it builds anything (a `[ ]` means "not finished", not "nothing exists"), and
   it updates this file as one of the LAST files it writes before the run ends:
   the item the work belongs to is checked `[x]` or its status advanced, in the
   same change set as the code. The only reason the record may lag the code is
   a CI validation that has not yet finished — record the item as built and
   awaiting that check, never "to be recorded later." A run that merges code
   and leaves this file unmoved teaches the next agent to rebuild what exists.
-->

## 1. Product Intent

The [workforce plan](docs/workforce/README.md) extends the serial loop with optional delegation. The first decision point is a reviewable plan at 0.9. Keep Start-Agent usable independently throughout. Release test scripts listed for 0.6 onward are deliverables of those releases.

AutomatedHandoff is the context-rotation loop (`Start-Agent`, `Start-AgentLoop.ps1`) plus the `context-guard.ps1` hook. Together they run `claude -p /handoff` headless against any of Ben's repositories. When context passes a limit, or an item closes well into the budget, the session writes a handoff and stops, and a fresh session picks up from it.

The aim is many unattended sessions in a row with three properties:

- **Cheap to start:** each session pays as little fixed context as possible and gets its state from a loop-built brief, not from rediscovery.
- **Trustworthy handoffs:** each session leaves a handoff that the loop has checked (lint, repair, tests), not one taken on trust.
- **Explainable:** every rotation, stop, retry and repair is logged and shows in the report.

It is a personal tool for Windows and PowerShell 7. It is not a general agent framework, and it does not replace the `/handoff` command or `Add-RunHandoffEntry.ps1`; it drives them.

---

## 2. Product Principles

- **Measure, never claim** — every efficiency change has to move a number in the `session.startup` metrics or the loop log, compared against a recorded baseline.
- **Deterministic before model** — anything PowerShell can compute (git facts, handoff parsing, test results, lint) is computed by the loop, never left for the agent to discover with tool calls.
- **Every decision is visible** — each rotation, stop, retry and injected brief writes a log field and shows in `agent-loop-report.html`; no decision exists only in a terminal line.
- **A guard never breaks the agent** — hooks always exit 0 and report failures on stderr.
- **Interactive sessions are not loop runs** — loop-only behavior must not fire outside `Start-AgentLoop.ps1`.

---

## 3. Current State Summary

As of 2026-12-03:

- **Built:** the loop, the guard, until-done mode, the run log, the HTML report and the model-written summary (before this roadmap); release 0.1 (no MCP servers by default, split cache metric, loop-built session brief, loop-only Stop guard); release 0.2 (handoff lint enforced once by the Stop guard, item-boundary rotation, JSON rotation reason, one-shot `--resume` repair); X2 (multi-result sessions); X3 (`Start-Agent` auto-update); and C1 and C2 of release 0.3 (`-TestCommand` between sessions, result in the next brief, `-StopOnTestFailures`). All of it is committed.
- **Verified by stand-in:** 75 scenarios in `tests/Test-AgentLoop.ps1` pass against `tests/Fake-Claude.ps1`, covering every item above.
- **Verified live:** release 0.1 only. Two single-session runs on MyFinancialLedger on 2026-11-11 (A1 with the brief, A7 without it) showed 0 MCP servers, about 48k first-call context, and the first edit at call 20 vs 30. That is n=1 per arm, on different items.
- **Not verified live:** everything from release 0.2 onward (X4), test commands and `-StopOnTestFailures` (X6), and an end-to-end until-done run on a real roadmap (X6).
- **Known gaps:** the lint checks the handoff's shape, not its truth, so only `-TestCommand` checks claims. The 100k `-BoundaryLimit` default is untuned.
- **Next:** C3 (`-RepairModel`), which closes release 0.3.
- **Built ahead of its release (2026-12-16, approved by Ben):** AR1, the opt-in `-ArchitectReview` step of release 0.5. Verified by stand-in: 11 reviewer scenarios and the full `tests/Test-AgentLoop.ps1` suite pass (2026-12-17); merged in PR 1. Not verified live (AR4).

---

## 4. Release Index

| Release | Status  | Purpose                                                            | Dispatch readiness                |
| ------- | ------- | ------------------------------------------------------------------ | --------------------------------- |
| 0.1     | done    | Baseline, cache visibility, loop-built brief, loop-only Stop guard | done 2026-11-11 (Section 6)       |
| 0.2     | done    | Handoff quality checks and rotation when an item finishes          | done 2026-11-30 (Section 6)       |
| 0.3     | active  | Tests run between sessions; cheaper model for repair sessions      | C3 built; X4/X6 live checks pending                   |
| 0.4     | planned | Handoff snapshot (review.md) and a commit per item                 | planned (D1, D2 approved)         |
| 0.5     | planned | Read-only Architect review between sessions                        | planned (AR1 built 2026-12-16)    |
| 0.6 | planned | Repository discovery | planned |
| 0.7 | planned | Roadmap analysis | planned |
| 0.8 | planned | Engineering blueprints | planned |
| 0.9 | planned | Foreman and dry runs | planned |
| 0.10 | planned | Laboratory isolation | planned |
| 0.11 | planned | Concurrent preparation | planned |
| 0.12 | planned | Isolated implementation | planned |
| 0.13 | planned | Single integration owner | planned |
| 0.14 | planned | Delegation reporting | planned |
| 1.0 | planned | Cross-project validation | planned |

_Exactly one row above should show `active`. If a second release needs to become active, close out or explicitly re-status the first one in the same edit._

---

## 5. Release Roadmap

## Release 0.3 — Verified progress between sessions

> Status: active

**Goal:** The loop itself checks the repository between sessions and hands the result to the next session, so "Verified:" claims are checked rather than taken on trust.

#### Product outcomes

- A next session learns about a broken test from its brief, not from a later failure.

#### Engineering milestones

- [x] [[C1]] New `-TestCommand` (repository `testCommand` now requires `-AllowRepoTestCommand`): run after each session with a `-TestTimeoutSec` limit, log `session.tests` (exit code, duration, the first 40 failure lines) and show it in the report. *(completed: 2026-12-01)*
      `check: pwsh -NoProfile -File tests/Test-AgentLoop.ps1`
- [x] [[C2]] `New-SessionBrief` adds the last test result, and the until-done stop logic treats `-StopOnTestFailures <n>` failures in a row as `blocked`. (depends: A4, C1) *(completed: 2026-12-01)*
      `check: pwsh -NoProfile -File tests/Test-AgentLoop.ps1`
- [x] [[C3]] `-RepairModel` (default `sonnet`) for B5 repair sessions, logged on the `repair` line. (depends: B5) *(completed: 2026-12-19)*
      `check: pwsh -NoProfile -File tests/Test-AgentLoop.ps1 -Only repair-model-override`

#### Acceptance criteria

- Scenarios with a passing and a failing `-TestCommand` pass, and the failure text shows up in the next session's recorded brief.
- Repairs request Sonnet by default or the explicit `-RepairModel`, without changing the session model. The repair log shows the requested model and the CLI-reported model when available.

#### Out of scope

- Running tests inside the agent's session; this is loop-side only.

#### Validation plan

- Run `pwsh -NoProfile -File tests/Test-AgentLoop.ps1` and confirm exit code 0, with the new passing, failing and timed-out `-TestCommand` scenarios and the `-StopOnTestFailures` blocked scenario listed as passed.
- Run the parse check from `CLAUDE.md` and confirm 0 errors in every `*.ps1`.
- Manual smoke test: serve a scenario's `.claude/state` on `127.0.0.1` and confirm the report shows `session.tests` (exit code, duration, failure lines) in the session detail, with no console errors.

#### Risks and blockers

- A slow or hanging test command adds wall time to every session; `-TestTimeoutSec` must kill it and log a timeout rather than stall the loop.
- A flaky test could stop an until-done run as `blocked`; `-StopOnTestFailures` counts consecutive failures, so a single flake does not stop the run.
- Test output can crowd the brief; only the first 40 failure lines are kept, and the test section must fit inside `-BriefMaxChars`.
- A test command that writes files changes `git status`, which the brief and the stall check read.

#### Dependencies

- A4 (done): `New-SessionBrief` is where C2 adds the last test result.
- B5 (done): the repair session that C3 gives its own `-RepairModel`.
- The until-done `blocked` outcome and `Get-HandoffBrief` decision path in `Start-AgentLoop.ps1`, which C2 extends.

#### Known issues

- X4: release 0.2's live check (a real `--resume` repair, boundary-limit tuning) still needs an authorized live cloud sandbox; it does not block C1-C3.
- X6: C1 and C2 have run only against the stand-in CLI; a live until-done run with a trusted fixture command still needs an authorized cloud sandbox.

## Release 0.4 — Handoff snapshot and a commit per item

> Status: planned

**Goal:** The active handoff is a 50–100 line snapshot kept apart from history, and until-done runs commit each item on a run branch, then open a PR at the end.

#### Product outcomes

- Startup reads a short snapshot instead of a growing history file.

#### Engineering milestones

- [ ] [[D1]] Active handoff snapshot (spec: `review.md`): `Add-RunHandoffEntry.ps1` writes a replaceable active snapshot with an atomic write that keeps the previous one, and history stays in `handoff-log.json`. Approved 2026-11-11.
      `check: pwsh -NoProfile -File tests/Test-AgentLoop.ps1`
- [ ] [[D2]] Verify migration of a representative long handoff to the snapshot format in a cloud fixture after D1 lands. Preserve the historical log and verify the snapshot remains authoritative. Migrating the real MyFinancialLedger handoff is an optional follow-up, not a prerequisite. (depends: D1)
      `check: pwsh -NoProfile -File tests/Test-AgentLoop.ps1`
- [ ] [[D3]] commit-and-pr (approved 2026-11-06): a commit per item on a run branch, a final PR session and one repair session.
      `check: pwsh -NoProfile -File tests/Test-AgentLoop.ps1`

#### Acceptance criteria

- The active snapshot stays at 100 lines or fewer across a multi-session stand-in run, and a stand-in until-done run ends with one commit per item and a PR session.

#### Out of scope

- Pushing or opening PRs without Ben's go-ahead on the target repository.

#### Validation plan

- Run `pwsh -NoProfile -File tests/Test-AgentLoop.ps1` and confirm exit code 0.

## Release 0.5 — Read-only Architect review between sessions

> Status: planned

**Goal:** After each session the loop checks what the session changed against its handoff and `ROADMAP.md`, tells the next session what is off, and keeps a ledger of what it catches, so drift and miscommunication are counted instead of rediscovered. Design: `docs/architect-reviewer.md`.

#### Product outcomes

- A next session learns from its brief that the previous handoff's claims, roadmap record or Next pointer were wrong, before it acts on them.
- Across runs and repositories, the ledger shows which kinds of miscommunication recur.

#### Engineering milestones

- [x] [[AR1]] `Invoke-ArchitectReview.ps1` (9 deterministic checks, then one Sonnet `claude -p --json-schema` call with Read and Grep only), wired into `Start-AgentLoop.ps1` behind `-ArchitectReview`: logs a `review` line and `session.review`, appends `.claude/state/architect-ledger.jsonl`, and feeds the next brief. Output contract `architect_review.v1` (findings validate as `review_findings.v1`). (depends: C1) *(completed: 2026-12-17; `tests/Test-ArchitectReview.ps1` 11/11, full `tests/Test-AgentLoop.ps1` passed on Windows (Ben), merged in PR 1)*
      `check: pwsh -NoProfile -File tests/Test-ArchitectReview.ps1; pwsh -NoProfile -File tests/Test-AgentLoop.ps1`
- [x] [[AR2]] `AgentLoopReport.html` renders Architect review verdict, counts, detailed findings, and per-run totals by code. (depends: AR1) *(completed: 2026-12-19)*
      `check: node --test tests/Test-AgentLoopReport.mjs`
- [ ] [[AR3]] Cross-project rollup of the ledger by AR-* code and repository, shared with the miscommunication ledger draft in `ledger/` rather than a second rollup. (depends: AR1)
      `check: pwsh -NoProfile -File tests/Test-ArchitectReview.ps1`
- [ ] [[AR4]] Live check in an authorized PowerShell-capable cloud sandbox: run two sessions with `-ArchitectReview` on a synthetic project. Confirm `session.review.verdict` on each reviewed session, matching `review` lines with `costUsd`, and "Architect review of session 1" in the second brief. Record cost against the 0.50 USD review budget. (depends: AR1)
      `check: pwsh -NoProfile -File Start-Agent.ps1 -Repo <fixture> -NoUpdate -Max 2 -ArchitectReview`

#### Acceptance criteria

- With `-ArchitectReview` off, logs and briefs are unchanged. With it on, every reviewed session has a `review` line, and a failed model call still logs the deterministic findings.

#### Out of scope

- The reviewer editing files, stopping the run, or applying its `roadmapSuggestions`. It is advisory in this release.

#### Validation plan

- Run both test scripts and confirm exit code 0; run the parse check from `CLAUDE.md`.

---

## Release 0.6 — Repository discovery

> Status: planned

#### Product outcomes

Inventory a pinned commit without target writes.

#### Engineering milestones

- [ ] [[WF1A]] Capture tracked components, imports, ownership hints and test commands with source locations (depends: AR4)
- [ ] [[WF1B]] Merge optional project policies with conservative defaults and report ambiguous or missing evidence (depends: WF1A)

#### Acceptance criteria

- Two scans of the same clean fixture agree. Unknown build commands remain unexecuted.

#### Out of scope

Executing discovered scripts.

#### Validation plan

- Compare a PowerShell repo and a web fixture, including dirty files and a secret canary. Add the cases to the release test script and record stand-in and live evidence separately.
  `check: pwsh -File ./tests/workforce/Release-0.6.Tests.ps1`

---

## Release 0.7 — Roadmap analysis

> Status: planned

#### Product outcomes

Explain which outcomes can be prepared next.

#### Engineering milestones

- [ ] [[WF2A]] Parse stable IDs, release gates, owner holds and dependencies into a graph (depends: WF1B)
- [ ] [[WF2B]] Report ready, blocked and serial candidates with evidence for each decision (depends: WF2A)

#### Acceptance criteria

- No blocked item becomes eligible. Unknown IDs and cycles produce actionable diagnostics.

#### Out of scope

Changing project priorities.

#### Validation plan

- Replay duplicate, missing, cyclic and valid dependency fixtures in different orders. Add the cases to the release test script and record stand-in and live evidence separately.
  `check: pwsh -File ./tests/workforce/Release-0.7.Tests.ps1`

---

## Release 0.8 — Engineering blueprints

> Status: planned

#### Product outcomes

Define isolation before allocating workers.

#### Engineering milestones

- [ ] [[WF3A]] Map each acceptance criterion to an interface, fixture, consumer and verification step (depends: WF2B)
- [ ] [[WF3B]] Version the contract and record shared files, extraction needs and owner decisions (depends: WF3A)

#### Acceptance criteria

- Every criterion has a check. An unresolved shared interface prevents dispatch.

#### Out of scope

Editing application modules.

#### Validation plan

- Review the three cases in docs/workforce/pilot.md and invalidate a changed contract. Add the cases to the release test script and record stand-in and live evidence separately.
  `check: pwsh -File ./tests/workforce/Release-0.8.Tests.ps1`

---

## Release 0.9 — Foreman and dry runs

> Status: planned

#### Product outcomes

Review a complete plan without launching workers.

#### Engineering milestones

- [ ] [[WF4A]] Generate bounded assignments and integration order from the approved blueprint (depends: WF3B)
- [ ] [[WF4B]] Validate paths, dependency closure, budget and independent checks before emitting waves (depends: WF4A)

#### Acceptance criteria

- The HG0 example yields two independent workers. A coupled change stays serial.

#### Out of scope

Worker execution.

#### Validation plan

- Run the simulation cases under tests/workforce and inspect target status before and after. Add the cases to the release test script and record stand-in and live evidence separately.
  `check: pwsh -File ./tests/workforce/Release-0.9.Tests.ps1`

---

## Release 0.10 — Laboratory isolation

> Status: planned

#### Product outcomes

Use [Hyper-V](tests/workforce/hyperv.md) as the primary Windows worker provider. Keep experiments outside delivery environments. Windows Sandbox is a retired experiment and is not required.

#### Engineering milestones

- [ ] [[WF5A]] Provision disposable workspaces from a pinned SHA with separate state and synthetic data (depends: WF4B)
- [ ] [[HV1]] Validate read-only host inventory, explicit resource reserves and storage placement on Windows. Record measured capacity and owner choice of guest image. (depends: WF5A)
      `check: node --test tests/workforce/hyperv-capacity.test.mjs`
- [ ] [[HV2]] Provision one disposable Generation 2 worker from a reviewed offline parent VHDX. Verify zero adapters, isolated differencing disk and guest-only credentials before any payload. (depends: HV1)
- [ ] [[HV3]] Test PowerShell Direct with synthetic inputs, bounded output collection, two sibling VMs, interruption and cleanup by recorded VM ID. Preserve unrelated host resources. (depends: HV2)
- [ ] [[WF5B]] Enforce credential, remote, filesystem and network boundaries before any agent starts. Require live Hyper-V denial evidence. (depends: HV3)

#### Acceptance criteria

- Denied writes and deployment attempts leave the parent checkout and UAT untouched.

#### Out of scope

Live deployment.

#### Validation plan

- Exercise cancellation, stale leases and cleanup with canary paths and fake remotes. Add the cases to the release test script and record stand-in and live evidence separately.
  `check: pwsh -File ./tests/workforce/Release-0.10.Tests.ps1`

---

## Release 0.11 — Concurrent preparation

> Status: planned

#### Product outcomes

Prepare evidence with bounded parallel sessions.

#### Engineering milestones

- [ ] [[WF6A]] Add an opt-in PowerShell entry point with per-job handoffs, logs and context rotation (depends: WF5B)
- [ ] [[WF6B]] Reserve aggregate cost and session capacity atomically and collect reports and fixtures (depends: WF6A)

#### Acceptance criteria

- Two stand-ins overlap without sharing state. Restart skips accepted work and honors caps.

#### Out of scope

Application edits.

#### Validation plan

- Simulate rate limits, crashes, exhausted budget and duplicate results. Add the cases to the release test script and record stand-in and live evidence separately.
  `check: pwsh -File ./tests/workforce/Release-0.11.Tests.ps1`

---

## Release 0.12 — Isolated implementation

> Status: planned

#### Product outcomes

Produce independently verifiable local patches.

#### Engineering milestones

- [ ] [[WF7A]] Dispatch only eligible assignments and bind results to input and contract hashes (depends: WF6B)
- [ ] [[WF7B]] Check actual changes and rerun package tests in a clean workspace before acceptance (depends: WF7A)

#### Acceptance criteria

- Reject stale results, untracked extras and scope escapes. No worker publishes a branch.

#### Out of scope

Shared wiring by workers.

#### Validation plan

- Inject sibling edits, renames, link escapes and a false passing report. Add the cases to the release test script and record stand-in and live evidence separately.
  `check: pwsh -File ./tests/workforce/Release-0.12.Tests.ps1`

---

## Release 0.13 — Single integration owner

> Status: planned

#### Product outcomes

Deliver one reviewable change per outcome.

#### Engineering milestones

- [ ] [[WF8A]] Apply accepted patches in dependency order and reserve shared files for the integrator (depends: WF7B)
- [ ] [[WF8B]] Run combined checks and prepare a single review diff with provenance and rollback instructions (depends: WF8A)

#### Acceptance criteria

- A semantic conflict blocks delivery even when patches apply cleanly.

#### Out of scope

Automatic merge or UAT approval.

#### Validation plan

- Rehearse failed integration, baseline drift and clean replay from accepted artifacts. Add the cases to the release test script and record stand-in and live evidence separately.
  `check: pwsh -File ./tests/workforce/Release-0.13.Tests.ps1`

---

## Release 0.14 — Delegation reporting

> Status: planned

#### Product outcomes

Identify whether concurrency earns its cost.

#### Engineering milestones

- [ ] [[WF9A]] Join package events to existing JSONL run IDs and render an HTML timeline (depends: WF8B)
- [ ] [[WF9B]] Compare paired serial and parallel runs including retries, review and discarded work (depends: WF9A)

#### Acceptance criteria

- Totals reconcile with the ledger and missing measurements remain unknown.

#### Out of scope

Automatic worker tuning.

#### Validation plan

- Replay a failed worker and duplicate events. Check elapsed time against overlapping intervals. Add the cases to the release test script and record stand-in and live evidence separately.
  `check: pwsh -File ./tests/workforce/Release-0.14.Tests.ps1`

---

## Release 1.0 — Cross-project validation

> Status: planned

#### Product outcomes

Demonstrate portability and preserve serial operation.

#### Engineering milestones

- [ ] [[WF10A]] Run matched trials in the archive lab and an unrelated PowerShell project (depends: WF9B)
- [ ] [[WF10B]] Document onboarding, opt-out, recovery, provider limitations and measured results (depends: WF10A)

#### Acceptance criteria

- Both projects pass existing checks without engine edits. Owner reviews live evidence.

#### Out of scope

Mandatory parallel execution.

#### Validation plan

- Repeat the pilot and legacy launcher smoke tests. Publish a go or hold decision per project. Add the cases to the release test script and record stand-in and live evidence separately.
  `check: pwsh -File ./tests/workforce/Release-1.0.Tests.ps1`

---

## 6. Recently Completed

The work built before this roadmap (the loop, the guard, until-done, the report, the summary, the startup-overhead changes) is recorded in `current-handoff.md` and the git history.

### Archived: Release 0.2 — Handoffs worth trusting and clean rotation (milestones B1-B5) *(completed: 2026-11-30)*

**Goal:** Sessions end on item boundaries, and a handoff that fails a deterministic quality check is fixed before the next session starts, with the result logged.

**Product outcomes:**

- Fewer sessions start mid-item, and none starts from a handoff missing a concrete Next.

**Engineering milestones:**

- [x] [[B1]] New `Test-HandoffEntry` in `Resolve-HandoffFile.ps1` (shared by the loop and the guard): the top entry needs a Next naming a file, command or item ID, a Verified line containing at least one command, and a Safe-to-proceed starting with yes or no; returns a list of problems. *(completed: 2026-11-11)*
      `check: pwsh -NoProfile -File tests/Test-AgentLoop.ps1`
- [x] [[B2]] The `Stop` branch of `context-guard.ps1` blocks once with the `Test-HandoffEntry` problems as the reason; the loop logs them as `session.handoffLint`. (depends: B1, A3) *(completed: 2026-11-11)*
      `check: pwsh -NoProfile -File tests/Test-AgentLoop.ps1`
- [x] [[B3]] Rotate at the item boundary: on `PostToolUse`, if the handoff was rewritten this session and context is above `AGENT_LOOP_BOUNDARY_TOKENS` (new `-BoundaryLimit`, default 100000), write `rotate.flag` with reason `boundary` and tell the agent to stop. *(completed: 2026-11-11)*
      `check: pwsh -NoProfile -File tests/Test-AgentLoop.ps1`
- [x] [[B4]] `rotate.flag` holds a JSON reason (`soft-limit`, `hard-limit`, `boundary`); the `session` line logs `rotateReason` and the report shows it in the session table. (depends: B3) *(completed: 2026-11-13)*
      `check: pwsh -NoProfile -File tests/Test-AgentLoop.ps1`
- [x] [[B5]] Handoff repair on a warm cache: when a session ends with no valid handoff, run `claude -p --resume <sessionId>` with a fixed "write the handoff entry" prompt, `--max-turns 5`, logged as a `repair` line; at most one repair per session. (depends: B1) *(completed: 2026-11-13)*
      `check: pwsh -NoProfile -File tests/Test-AgentLoop.ps1`

**Acceptance criteria:**

- Stand-in scenarios cover lint pass, lint fail plus block, boundary rotation, the hard-limit reason and a successful and failed repair, and all pass.
- The report shows the rotation reason and lint result for every session.

**Out of scope:**

- Model-graded handoff quality; the checks are regexes only.

**Validation plan:**

- Run `pwsh -NoProfile -File tests/Test-AgentLoop.ps1` and confirm exit code 0, with the new lint, boundary and repair scenarios listed as passed.
- Run the parse check from `CLAUDE.md` and confirm 0 errors in every `*.ps1`.
- Manual smoke test: serve `.claude/state` on `127.0.0.1` and confirm the report shows the rotation reason and lint result per session, with no console errors.

**Risks and blockers:**

- Too low a boundary limit could rotate before useful work; the 100k default is a guess to tune against live numbers.

**Dependencies:**

- A3 (done): the `Stop` guard already returns early outside loop runs, so B2's block only fires under `AGENT_LOOP_RUN_ID`.
- `~/.claude/scripts/Add-RunHandoffEntry.ps1` entry shape (Did, Verified, Safe to proceed, Next, Owner), which `Test-HandoffEntry` checks.

**Known issues:**

- X2: a session with more than one `result` event is logged from the last one only, so B5's repair accounting would undercount until X2 is fixed. (Resolved 2026-11-13: X2 done.)

Validation run, 2026-11-30, all acceptance criteria met:

- `pwsh -NoProfile -File tests/Test-AgentLoop.ps1`: 66 scenarios, 0 failed, exit 0 (lint, boundary, hard-limit, legacy-flag, repair and multi-result scenarios included).
- Parse check from `CLAUDE.md`: 0 errors in every `*.ps1` and `tests/*.ps1`.
- Report smoke test on `127.0.0.1` against the `legacy-flag` and `repair-lint` scenario reports: the session table shows the Rotation column (`boundary`, `soft limit`), the session detail shows Rotation reason, Tokens at rotation, Handoff lint and Handoff repair, and the console shows no messages.
- Not verified live: a real `--resume` repair (session id kept, warm cache) and the 100k boundary default against live numbers; tracked as X4.

### Archived: zero-cost startup and a visible baseline (milestones A1-A7) *(completed: 2026-11-11)*

Goal: every session starts with a brief built by the loop, pays no fixed overhead it does not need, and the log shows what each session received and what its first call cost.

- [x] [[A1]] Live baseline: Ben reinstalls into both profiles, reloads the profile and runs one session on MyFinancialLedger; record `firstCallCtx`, `firstCallCacheRead`, `ctxAtFirstEdit`, `firstEditCall` and `mcpServers` in `current-handoff.md` against the old baseline (~50k / ~75k / call 21 / 36 servers). *(completed: 2026-11-11)*
      Owner run; this session cannot launch a nested `claude -p`. In a PowerShell 7 terminal, run in order:
      1. `pwsh -NoProfile -File "F:\Development\20_Staging\AI Projects\AutomatedHandoff\Install-AgentLoop.ps1" -SkipHooks -ProfilePath "$HOME\OneDrive\Documents\PowerShell\Microsoft.VSCode_profile.ps1"`
      2. `pwsh -NoProfile -File "F:\Development\20_Staging\AI Projects\AutomatedHandoff\Install-AgentLoop.ps1" -SkipHooks -ProfilePath "$HOME\OneDrive\Documents\PowerShell\Microsoft.PowerShell_profile.ps1"`
      3. `. $PROFILE`
      4. `Start-Agent F:\Development\20_Staging\Financial\MyFinancialLedger -Max 1`
      Use the profile function `Start-Agent`, not `Start-AgentLoop`: the script is not on PATH, and `-Max` is ambiguous against its `-MaxSessions`, `-MaxCostUsd` and `-MaxTokens`. A Startup line that shows a cache-hit percentage confirms the run used the reinstalled copy.
      Done 2026-11-11, run 20261111-062509 (finished, 50 turns, $2.17): firstCallCtx 47,976, firstCallCacheRead 16,444 (34%), firstEditCall 20, ctxAtFirstEdit 84,905, mcpServers 0 (was ~50k / call 21 / ~75k / 36). The reinstalled copy already includes A4, so this run carried a 1,767-char brief; it is the with-brief run, not a no-brief baseline.
      `check: Start-Agent F:\Development\20_Staging\Financial\MyFinancialLedger -Max 1`
- [x] [[A2]] `Get-StartupMetrics` in `Start-AgentLoop.ps1` records `firstCallCacheRead` and `firstCallCacheCreation` separately (today it adds them together at line 274); `AgentLoopReport.html` shows a cache-hit ratio in the Startup tile and the detail row. *(completed: 2026-11-11)*
      `check: pwsh -NoProfile -File tests/Test-AgentLoop.ps1`
- [x] [[A3]] Gate the `Stop` branch of `context-guard.ps1` on `AGENT_LOOP_RUN_ID` so it only blocks inside loop runs; add a scenario where the guard is called without the variable and must not block. *(completed: 2026-11-11)*
      `check: pwsh -NoProfile -File tests/Test-AgentLoop.ps1`
- [x] [[A4]] New `New-SessionBrief` in `Start-AgentLoop.ps1`: from `Get-HandoffBrief`, `git rev-parse`, `git status --porcelain`, the commits since the last session and the roadmap section named by the top entry's label, build a brief capped by a new `-BriefMaxChars` (default 4000) and pass it with `--append-system-prompt`; `-NoBrief` opts out. *(completed: 2026-11-11)*
      Built with `--append-system-prompt-file runs/<stamp>-s<n>-brief.md` instead of the inline flag, so newlines and quotes survive Windows argument passing; the file is also A5's raw brief path.
      `check: pwsh -NoProfile -File tests/Test-AgentLoop.ps1`
- [x] [[A5]] Log the brief: the `session` line carries `brief.chars`, `brief.sha` and the raw brief path `runs/<stamp>-s<n>-brief.md`; the report's session detail links it. (depends: A4) *(completed: 2026-11-11)*
      `brief.sha` is the SHA-256 of the file's bytes and `brief.path` is absolute, like `rawLog`; `brief` is null with `-NoBrief` or when building it failed. The report links it as a `file:///` URL.
      `check: pwsh -NoProfile -File tests/Test-AgentLoop.ps1`
- [x] [[A6]] Stand-in scenarios `brief-injected` and `brief-optout` check the `--append-system-prompt` argument recorded by `tests/Fake-Claude.ps1` and the `brief` log fields. (depends: A4, A5) *(completed: 2026-11-11)*
      Checks `--append-system-prompt-file` (A4's form); a seeded `ROADMAP.md` checks that session 2's brief carries session 1's entry, commit and roadmap item. A third scenario, `brief-capped`, checks the `-BriefMaxChars` cut and marker.
      `check: pwsh -NoProfile -File tests/Test-AgentLoop.ps1`
- [x] [[A7]] Live comparison: one `-Max 1` run on MyFinancialLedger with the brief, with `firstEditCall` and `ctxAtFirstEdit` recorded next to the A1 numbers in `current-handoff.md`. (depends: A1, A6) *(completed: 2026-11-11)*
      Because A1 already carried the brief, A7 is the counterpart run with `Start-Agent ... -Max 1 -NoBrief` (passthrough added 2026-11-11; needs a reinstall). Compare its numbers with A1's. One pair of single runs on different items is noisy, so record the item each run worked on.
      `check: Start-Agent F:\Development\20_Staging\Financial\MyFinancialLedger -Max 1 -NoBrief`
      Done 2026-11-11, run 20261111-064504 (item C.6a, no brief file, `brief` null): firstCallCtx 47,900, firstEditCall 30, ctxAtFirstEdit 94,176. A1 with the brief (item C.5): 47,976 / 20 / 84,905. Counting `sed -i` edits too: call 15 with the brief against call 25 without. The brief cost no measurable first-call context and came with the earlier first edit, but n=1 on different items.

Acceptance criteria, all met on 2026-11-11:

- All scenarios in `tests/Test-AgentLoop.ps1` pass, the new ones included, and every `*.ps1` parses with zero errors.
- The A7 run shows a lower `firstEditCall` or `ctxAtFirstEdit` than A1, or the handoff records that it didn't and why.
- An interactive session that changes nothing ends without a Stop-guard block.

Validation run: `tests/Test-AgentLoop.ps1` 24 scenarios, 0 failed; parse check 0 errors; report smoke test on 127.0.0.1 (cache-hit tile and brief link render, no console errors).
Live result: A1 with the brief reached its first edit at call 20 with 84,905 context; A7 without it at call 30 with 94,176 (single runs on different items).

---

## 7. Cross-Cutting Engineering Work

### Cloud-first validation

Use Codex cloud for portable repository work and disposable hosted Windows runners for PowerShell and Windows fixtures. No personal computer, profile, filesystem, or credentials are prerequisites for repository acceptance. Run checks that need an authenticated model only in a separately authorized cloud sandbox on synthetic data; label stand-in results separately from live results. Hyper-V-specific checks still require a cloud host with the full isolation capability, not an ordinary hosted runner.

### Local Execution Worker · parallel workstream

Keep the deterministic [local adapter](tests/workforce/local-worker.md) in AutomatedHandoff. The foreman owns intent, the owner controls capabilities and evidence release, and the worker returns bounded facts. Existing release order and HV3 remain unchanged. Never treat a PR, issue comment or queue entry as execution authority.

- [x] [[LEW1]] Define versioned request/result envelopes with worker, operation, scope, expiry, unique ID and evidence digest. Verify rejection of unsupported operations and changed inputs. *(completed: 2026-12-19; implementation in PR #19, synthetic verification in required Windows CI)*
      `check: node --test tests/workforce/local-worker.test.mjs`
- [x] [[LEW2]] Validate the manual read-only PowerShell adapter on hosted Windows with disposable inputs, including replay, expiry, path changes, links and separate audit writes. (depends: LEW1) *(completed: 2026-12-19; [hosted Windows evidence](https://github.com/xfaith4/AutomatedHandoff/actions/runs/50461663369))*
      `check: pwsh -NoProfile -NonInteractive -File tests/workforce/Test-LocalWorker.ps1`
      This verifies the adapter, not enrollment, remote intake or a future deployment host.
- [ ] [[LEW3]] Gate remote intake on owner-managed root aliases, authenticated issuers, separate approval, persistent atomic claims, cancellation, redaction and audit recovery. Test forged and stale work before enabling transport. (depends: LEW2)
- [ ] [[LEW4]] Prototype a private GitHub transport with synthetic requests and metadata-only results. Review permissions, duplicate delivery, offline recovery and revocation. No repository-provided commands. (depends: LEW3)
- [ ] [[LEW5]] Bind integration checks to approved commit, plan and isolated Hyper-V guest. Return bounded evidence for independent review. Never run proposed code on the host. (depends: LEW4, WF5B)
- [ ] [[LEW6]] Register additional hosts by stable identity, capabilities and expiration. Verify mismatched hosts, retired keys and unavailable workers fail closed. (depends: LEW5)

### Mobile readiness across releases

Keep the [local readiness snapshot](tests/workforce/readiness.md) independent of PowerShell rendering. The following requirements apply within the existing release sequence. Preserve the serial launcher and owner UAT gates.

- **0.9** — Report project, feature, approved commit and receipt, bounded assignments, integer budgets and structured blockers. Distinguish a valid plan from permission to run.
- **0.10–0.11** — Persist run and attempt identifiers outside checkouts. Record ordered events and replay them after restart. Reserve all costs and sessions atomically, including retries. Test duplicate delivery, interrupted runs and stale reads.
- **0.12–0.13** — Link decisions to the exact approved version, affected assignments and evidence. Invalidate stale choices. Keep commands separate from status data and preserve local authority.
- **0.14** — Render the same state in a responsive read-only HTML report. Verify narrow phone and desktop widths, keyboard access, timestamps, unknown costs, pending decisions and no sensitive details in summaries.
- **1.0** — Verify consistent status and totals across projects and replayed reports. No network service required.

After 1.0, consider authenticated read-only access first, then a PWA and notifications. Evaluate scoped remote decisions and pause requests separately with identity, expiration, replay protection, revocation and audit tests. Exclude arbitrary remote shell execution. These are future options outside current dispatch scope.

### Existing cross-cutting milestones

- [ ] [[X1]] Update `README.md` and `CLAUDE.md` in the same change as each milestone that adds a parameter or log field. [non-blocker]
      `check: pwsh -NoProfile -File tests/Test-AgentLoop.ps1`
- [x] [[X2]] A session with more than one `result` event is logged from the last one only. `Start-AgentLoop.ps1` keeps `$result = $e`, so turns, tokens and duration come from the final segment. Seen in run 20261111-064504: a background task re-woke the session after its first result (42 turns, $1.78), and the log shows 4 turns and 446k tokens. `total_cost_usd` is cumulative, so cost is right. Sum `num_turns`, the result tokens and `duration_ms` across result events, keep the last cost, and add a Fake-Claude scenario with two results. This also matters for `-MaxTokens`. [non-blocker] *(completed: 2026-11-13; turns and tokens summed, last cost kept, `session.resultEvents` added; `durationSec` was already wall-clock, so `duration_ms` needed no sum)*
      `check: pwsh -NoProfile -File tests/Test-AgentLoop.ps1`
- [x] [[X3]] `Start-Agent` auto-updates: the profile holds only an alias to the installed `Start-Agent.ps1`, which syncs changed runtime files from the source folder in `install.json` (`Install-AgentLoop.ps1 -FilesOnly`, refused on parse errors) and re-runs itself when replaced; `-NoUpdate`, `-UpdateOnly`. *(completed: 2026-11-11)*
      `check: pwsh -NoProfile -File tests/Test-AgentLoop.ps1`
- [ ] [[X4]] Live check in an authorized PowerShell-capable cloud sandbox on a synthetic project. Exercise boundary rotation and a real repair; verify `rotateReason`, `handoffLint`, and matching `repairSessionId`, and record observed cache reads and context instead of assuming reuse across models. [non-blocker]
      `check: pwsh -NoProfile -File Start-Agent.ps1 -Repo <fixture> -NoUpdate -Max 1`
- [x] [[X5]] `AgentLoopReport.html` shows `session.testFailStreak` in the session detail and next to the Tests column; a scenario report renders it. (depends: C2) [non-blocker] *(completed: 2026-12-19)*
      `check: node --test tests/Test-AgentLoopReport.mjs`
      `check: pwsh -NoProfile -File tests/Test-AgentLoop.ps1`
- [ ] [[X6]] Live check in an authorized PowerShell-capable cloud sandbox on a synthetic project. Pass a trusted fixture test explicitly; confirm `session.tests`, the tests section in the second brief, and an until-done stop reason (`done`, `blocked` or `stalled`) on `loop-end`. (depends: C2) [non-blocker]
      `check: pwsh -NoProfile -File Start-Agent.ps1 -Repo <fixture> -NoUpdate -UntilDone -Max 3 -TestCommand <audited fixture command> -StopOnTestFailures 2`

---

## 8. Risks and Design Guardrails

- Only one release may carry `Status: active` at a time; the active-release blockquote in Section 5 is the sole source of truth for this.
- No efficiency milestone counts as done on stand-in results alone if it claims a live improvement; it needs a live `startup` comparison.
- Every new loop decision writes a log field before it gets a report view; nothing is shown that isn't in `agent-loop.log.jsonl`.
- Source edits take effect on the next `Start-Agent`, which syncs changed files into `~/.claude/agent-loop` (X3). Interactive sessions keep the installed `context-guard.ps1` until then, so a guard change is not live in them until a `Start-Agent` or `Start-Agent -UpdateOnly` runs.
- A stand-in pass is not a live pass. The Current State Summary keeps the two apart, and a live-check item (like X4 or X6) tracks each release's verification in an authorized sandbox.

---

## 9. Definition of Done for Release Execution

A release should not be marked `done` unless:

- All checklist items for that release are implemented, moved to a future release, or explicitly blocked.
- Acceptance criteria are verifiably satisfied.
- Validation commands and smoke tests have been run or explicitly documented as unavailable.
- Affected docs (`README.md`, `CLAUDE.md`) are updated where workflow or behavior changed.
- Logging and error handling are sufficient to diagnose failures.
- Later releases were not partially started just to create the illusion of momentum.
- The release and each completed milestone carry absolute completion dates in `YYYY-MM-DD` format.
- Milestone IDs referenced elsewhere still resolve; none were renumbered or removed.
