# AutomatedHandoff

A context-rotation loop for long, unattended Claude Code runs.

`Start-Agent <repo>` runs `claude -p /handoff` headless against a target repository. A hook watches each session's context. Once the context passes a limit, or the agent finishes an item well into its budget, the hook tells the agent to write its handoff and stop. The outer loop then starts a fresh session, which picks up from that handoff. Work continues across as many sessions as it needs, and no session runs into auto-compaction.

The project has three goals:

- **Cheap restarts.** Every new session pays a fixed startup cost. The loop strips what a session doesn't need (MCP servers, a duplicate handoff injection) and hands it a short brief built from git and the handoff, so the agent doesn't rediscover that state with tool calls.
- **Handoffs the next session can trust.** The handoff entry is linted. A session that leaves no valid entry is resumed once to write one. The repo's tests can run between sessions, so a "Verified:" claim gets checked.
- **Visible decisions.** Every rotation, stop, retry, repair and test run writes a line to a JSONL log, and the log renders as a standalone HTML report.

See the [planned workforce workflow](docs/workforce/README.md) for component isolation, example assignments and the laboratory pilot. These are design materials. Current launcher usage is unchanged.

The [workforce readiness experiment](tests/workforce/readiness.md) checks approved plans against cost and session limits. It produces local JSON for future desktop and mobile views. No installation or live model call is required.

## Status

This is a personal tool for Windows and PowerShell 7, under active development. The planned work is in [ROADMAP.md](ROADMAP.md), and the latest run state is in [current-handoff.md](current-handoff.md).

How it has been verified:

| What | Evidence |
| --- | --- |
| Loop decisions, guard, brief, lint, repair, test runs, auto-update | 83 scenarios in `tests/Test-AgentLoop.ps1`, all run against a stand-in CLI (`tests/Fake-Claude.ps1`) |
| Rotation, run log, report, no-MCP startup, session brief | Live single-session runs on a real repository (2026-11-11, runs `20261111-062509` and `20261111-064504`) |
| Handoff lint and repair, boundary rotation, rotation reasons, test command, `-StopOnTestFailures` | **Stand-in only.** Not yet run live (roadmap items X4 and X6) |
| Until-done mode end to end | **Stand-in only.** No live multi-item run recorded |
| Architect review between sessions (`-ArchitectReview`) | **Stand-in only.** 11 scenarios in `tests/Test-ArchitectReview.ps1`, plus `review-on` and `review-off` in `tests/Test-AgentLoop.ps1`. No live Sonnet review yet (roadmap item AR4) |

## How it works

```text
Start-Agent <repo>
  └─ syncs changed files from this folder into ~/.claude/agent-loop
  └─ Start-AgentLoop.ps1
       for each session:
         build brief (git state, handoff top entry, roadmap item)
         claude -p /handoff --append-system-prompt-file <brief>   (no MCP servers)
           │  PostToolUse hook (context-guard.ps1):
           │    handoff written and context ≥ 100k → rotate (reason: boundary)
           │    context ≥ 170k                      → rotate (reason: soft-limit)
           │    context ≥ 190k                      → warn on every call (reason: hard-limit)
           │  Stop hook: block once if the handoff is stale or fails the lint
           ▼
         no valid handoff entry?   → resume the session once to write it (repair)
         -TestCommand set?         → run the tests, log the result for the next brief
         decide: rotate, continue, or stop
       at the end: session table, model-written summary, HTML report
```

### When the loop stops

Without `-UntilDone`, the loop stops on the first of these:

- A session ends without a rotation (no `rotate.flag`). The item finished under the limit.
- The handoff's top entry says DONE: a `Status: DONE` or `Status: COMPLETE` line, a `(DONE next)` label, or a Next line that starts with `DONE`.
- A session exits non-zero or emits no `result` event.
- The result is a usage-limit error. With `-RateLimitWait`, the loop sleeps and starts a new session instead.
- A cost or token cap is reached, or `-Max` sessions have run.

After every session the loop prints a brief with these rows: the outcome, the decision and the reason for it, the top entry's Did / Next / Safe / Owner lines, whether a commit landed, the lint result, any repair, the test result, the startup metrics and the running budget.

## Requirements

- PowerShell 7. The scripts use `??` and `[IO.Path]::GetRelativePath`.
- The Claude Code CLI. The loop looks for it in `-ClaudePath`, then `$env:CLAUDE_EXE`, then `PATH`, then the usual Windows install locations.
- A `/handoff` slash command in `~/.claude/commands/handoff.md`. Each session runs it to read the handoff and continue from its Next action.
- Optional but expected: `~/.claude/scripts/Add-RunHandoffEntry.ps1`. It writes handoff entries in the shape the lint checks, plus `handoff-log.json`, which the report shows under each session.

## Install

The files in this folder are the source. The installer copies the runtime files to `~/.claude/agent-loop/`, registers the hooks, and adds a `Start-Agent` alias to your PowerShell profile:

```powershell
pwsh -NoProfile -File "<this folder>\Install-AgentLoop.ps1"
. $PROFILE
```

Run it with an absolute path. A relative path fails when your current folder is a target repo.

You only run the installer once per profile. It records this folder in `~/.claude/agent-loop/install.json`, and every later `Start-Agent` call copies the runtime files that changed (`Install-AgentLoop.ps1 -FilesOnly`) before it runs. Edits here therefore take effect on the next run. That includes uncommitted edits and whichever branch is checked out. If any source script fails to parse, nothing is copied, and the installed copy runs with a warning. `-NoUpdate` skips the sync, and `-UpdateOnly` syncs without starting a run.

One exception: interactive sessions use the installed `context-guard.ps1` until the next `Start-Agent` or `Start-Agent -UpdateOnly`.

| Parameter | Default | Purpose |
| --- | --- | --- |
| `-ToolsDir` | `~/.claude/agent-loop` | Where the runtime files go. |
| `-ProfilePath` | `$PROFILE` | Profile that gets the `Start-Agent` alias. The VS Code terminal loads `Microsoft.VSCode_profile.ps1`, so pass that path if you run from VS Code. |
| `-SkipHooks` | off | Leave `~/.claude/settings.json` alone. Use it on reinstalls. |
| `-FilesOnly` | off | Copy only the runtime files that differ, and output their names. No hooks, no profile, no `install.json`. |

The installer backs up `~/.claude/settings.json` before it merges the `PostToolUse` and `Stop` hooks, and skips the merge if they are already there. It writes the alias between `# >>> agent-loop >>>` and `# <<< agent-loop <<<` markers, so re-running it replaces the block instead of adding a second one.

## Usage

```powershell
Start-Agent F:\Development\MyRepo -Max 8
Start-Agent                                         # current folder
Start-Agent . -HandoffFile docs\CURRENT-HANDOFF.md  # saved for later runs
Start-Agent . -UntilDone -Max 20 -MaxCost 60 -TestCommand 'pwsh -File tests\Run.ps1'
```

| Parameter | Default | Purpose |
| --- | --- | --- |
| `-Repo` (positional) | current folder | Target repository. Moves up to the git root. |
| `-Max` | `10` | Maximum number of sessions. |
| `-UntilDone` | off | Keep starting sessions after each finished item; see [Until-done mode](#until-done-mode). |
| `-MaxCost` | `0` (none) | Stop once the run's summed estimated cost reaches this many USD. |
| `-MaxTokens` | `0` (none) | Stop once the summed input, cache and output tokens reach this count. |
| `-RateLimitWait` | `0` (stop) | Minutes to sleep after a usage-limit result before a new session. At most three waits per run. |
| `-Mode` | `auto` | Permission mode: `auto`, `acceptEdits`, `manual`, `dontAsk`, `plan`, or `bypassPermissions`. |
| `-Prompt` | `/handoff` | The prompt each session starts with. |
| `-HandoffFile` | auto-discovered | Handoff path relative to the repo. Merged into `.claude/agent-loop.json`. |
| `-Tools` | `Bash(pwsh:*)`, `Edit`, `Write`, `Read`, `Glob`, `Grep` | Passed as `--allowedTools`. |
| `-ExtraArgs` | none | Extra CLI arguments, for example `'--model','opus'`. |
| `-SoftLimit` | `170000` | Context tokens at which the guard forces a rotation. |
| `-HardLimit` | `190000` | Past this, the guard warns on every tool call. Must be above `-SoftLimit`. |
| `-BoundaryLimit` | `100000` | Rotate once the handoff is written above this context. `0` turns it off. Must be below `-SoftLimit`. |
| `-NoBrief` | off | Skip the pre-session brief. |
| `-BriefMaxChars` | `4000` | Cap on the brief. The roadmap part is cut first. |
| `-NoRepair` | off | Don't resume a session that left no valid handoff entry. |
| `-RepairModel` | `sonnet` | Model requested only for handoff repairs; does not change the main session model. |
| `-TestCommand` | none | Command to run after each session. Takes precedence over repository settings, including an explicit empty string. |
| `-AllowRepoTestCommand` | off | Permit the reviewed `testCommand` from `.claude/agent-loop.json` for this run only. |
| `-TestTimeoutSec` | `600` | Kill the test command after this long. Falls back to `testTimeoutSec`. |
| `-StopOnTestFailures` | `0` (off) | With `-UntilDone`, stop as `blocked` after this many failing test runs in a row. Falls back to `stopOnTestFailures`. |
| `-ArchitectReview` | off | After each session, review its diff and handoff against `ROADMAP.md` (read-only) and add the result to the next brief. |
| `-ReviewModel` | `sonnet` | Model for the review call. |
| `-ReviewMaxBudgetUsd` | `0.5` | `--max-budget-usd` for each review call. |
| `-McpConfig` | none | Load only the MCP servers in this file. Without it, sessions load none. |
| `-KeepMcp` | off | Load the usual MCP servers. Every session pays their fixed context cost. |
| `-KeepHygieneInjection` | off | Let the session-hygiene hook inject its own handoff and enforce its own budget too. |
| `-NoUpdate`, `-UpdateOnly` | off | Skip the sync from source, or sync and stop. |

Some options exist only on `Start-AgentLoop.ps1`: `-NoSummary`, `-SummaryModel` (default `sonnet`), `-StallSessions` (2), `-MaxConsecutiveFailures` (2), `-StopOnOwnerItems`, `-MaxRateLimitWaits` (3), `-UntilDoneSteer`, `-RoadmapFile` (`ROADMAP.md`), `-LogPath` and `-ClaudePath`.

`Start-Agent` also adds `.claude/state/` to the repo's `.gitignore`, creating that file if it is missing. It warns if no handoff file exists yet.

Headless runs have no one to approve a permission prompt, so any denied tool call is printed after each session. With `acceptEdits` and the narrow default `-Tools` list, `git`, `npx` and compound shell commands get denied; `auto` avoids most of that.

### Where the handoff is found

`Resolve-HandoffFile.ps1` returns the first hit from this list:

1. An explicit `-HandoffFile` value.
2. `handoffFile` in `<repo>/.claude/agent-loop.json`.
3. The first case-insensitive match for `current-handoff.md`, `docs/current-handoff.md`, or `.claude/current-handoff.md`.
4. A default of `current-handoff.md`.

## Until-done mode

By default, one `/handoff` session does one Next item, and the loop stops when that session ends cleanly. With `-UntilDone`, the loop drives a roadmap instead. Each session still does one item, and the loop keeps starting sessions until nothing is left.

The loop appends a steer to the prompt (`-UntilDoneSteer`; pass it blank to send `/handoff` unchanged). The steer tells the agent to:

- do exactly one roadmap item;
- park owner questions on the handoff's Owner line and take the next unblocked item;
- write `Safe to proceed: no` when nothing is unblocked;
- write the entry with `-NextLabel DONE` once the roadmap is complete.

The loop reads the handoff's top entry after every session and decides:

| Outcome | What it means | Loop does |
| --- | --- | --- |
| `finished` | Item done under the limit, handoff updated | Starts the next session |
| `rotated` | The guard rotated the session (boundary, soft or hard limit) | Starts the next session |
| `done` | Top entry says DONE | Stops |
| `blocked` | `Safe to proceed: no`; Owner not "nothing" with `-StopOnOwnerItems`; or `-StopOnTestFailures` reached | Stops for the owner |
| `stalled` | `-StallSessions` item ends in a row with no progress | Stops |
| `failed` | Non-zero exit or no result | Retries; stops after `-MaxConsecutiveFailures` in a row |
| `rate-limited` | Usage-limit or overload result | Sleeps `-RateLimitWait` minutes and retries, or stops |

Progress means the top entry changed and either its `(label next)` moved or a new commit landed. An agent that keeps re-auditing the same item without committing trips the stall check. A boundary rotation also counts as an item end for the stall and blocked checks. The cost and token caps are checked before every new session. On a subscription they work as budget proxies, because the CLI's cost figure is an estimate at API prices.

## Between sessions

### Session brief

Before each session, the loop writes `runs/<stamp>-s<n>-brief.md` and passes it with `--append-system-prompt-file`. The brief holds:

- the branch and HEAD;
- the commits since the previous session started;
- the first lines of `git status --porcelain`;
- the handoff's top entry;
- the previous test result, when there is one;
- the Architect review of the previous session, with `-ArchitectReview`;
- the roadmap item named by the entry's label.

It is capped at `-BriefMaxChars`. The `session` log line records its length, SHA-256 and path.

### Handoff lint

`Test-HandoffEntry` checks the handoff's top entry with regexes:

- Next must name a file, a command or a roadmap item ID, or start with DONE.
- Verified must contain a command.
- Safe to proceed must start with yes or no.

Inside a loop run, the `Stop` hook blocks once with the list of problems. The loop logs the result as `session.handoffLint`. A handoff with no dated entry (the session-hygiene shape) is not linted.

### Handoff repair

If a session leaves no new entry, or an entry that fails the lint, the loop resumes it once: `claude -p --resume <sessionId> --max-turns 5 --model <RepairModel>` with a fixed prompt that lists the problems. The repair log records the requested `model` and `modelUsed` when the CLI reports it. A model switch can affect cache reuse; the repair cost still counts toward the run totals. It never runs after a usage limit or a DONE entry. `-NoRepair` turns it off.

### Test command

Repository commands are ignored by default. If you previously relied on automatic tests, specify `-TestCommand` or review the project and pass `-AllowRepoTestCommand` on each trusted run. The latter prints the project and full command as a JSON pair before execution. Neither choice isolates project code. Commands run with your account permissions and are logged, so keep secrets out of them. Timeout and failure-count settings still apply independently. A skipped command provides no test verification.

With `-TestCommand`, the loop runs the command after each session and its repair, before it makes a decision. The command runs through `pwsh -NoProfile -NonInteractive -Command` in the repo, under the `-TestTimeoutSec` limit. Output goes to `runs/<stamp>-s<n>-tests.log`. The `session` line's `tests` field records the exit code, pass or fail, any timeout, the duration and up to 40 failure lines. The next session's brief carries the result and, on a failure, the first 10 failure lines with an instruction to fix them first.

### Architect review

With `-ArchitectReview`, the loop runs `Invoke-ArchitectReview.ps1` after each session's tests. It skips sessions that failed or hit a usage limit. The review compares what the session was asked to do (the handoff as it found it), what it changed (`git diff` from its start commit), and what the record says now (the new entry and `ROADMAP.md`).

It works in two layers:

- **Nine deterministic checks**, run in PowerShell first: one active release, the Next label exists and is open, IDs kept, checked items stamped, roadmap moved with the code, commit claims, Verified against the loop's test result, and Verified has evidence.
- **One read-only `claude -p --json-schema` call** on `-ReviewModel`. It gets Read and Grep only, runs with hooks off, loads no MCP servers and saves no session. It judges what regexes can't: whether the session did its item, scope, docs lag, crossed owner gates, and a vague handoff.

The review writes a `review` line to the log and a summary of it on `session.review`. It appends each finding to `.claude/state/architect-ledger.jsonl`, and also to `$env:AGENT_LOOP_GLOBAL_LEDGER` when that is set. The next brief gets a section of at most 900 characters. The review is advisory: it never stops the run. If the model call fails, the deterministic findings are still logged. The output contract is `architect-review.schema.json`, whose findings also validate as `review_findings.v1`. Design notes and the guesses behind the defaults are in [docs/architect-reviewer.md](docs/architect-reviewer.md).

## Context guard

`context-guard.ps1` is registered at user level, so it runs in every Claude Code session:

- **PostToolUse** adds up the last main-chain assistant turn's token usage from the transcript tail. It reads the last 2 MB of the file directly (the whole file only if that holds no usage line) and skips lines over 256 KB. Before 2026-12-15 it used `Get-Content -Tail 200`, which is roughly quadratic in line length: a tool result over 1 MB in the tail cost every later tool call minutes, not seconds.
  - Inside a loop run, below the soft limit: if the handoff was written this session and context is at or above `-BoundaryLimit`, it writes `rotate.flag` with reason `boundary` and blocks once, telling the agent to commit, check Next and stop.
  - At `-SoftLimit` it writes `rotate.flag` (`soft-limit`) and blocks with a "finish the step, write the handoff, stop" message.
  - Past `-HardLimit` it rewrites the flag (`hard-limit`) and blocks on every tool call.
  - The flag is JSON, `{reason, sessionId, tokens, ts}`. The loop logs it as `rotateReason` and `rotateTokens`.
- **Stop** acts only inside a loop run, when `AGENT_LOOP_RUN_ID` is set. It blocks once if the handoff wasn't written this session, and once more if the new entry fails the lint. Interactive sessions are never blocked on Stop.

The loop passes its limits to the guard through `AGENT_LOOP_SOFT_TOKENS`, `AGENT_LOOP_HARD_TOKENS` and `AGENT_LOOP_BOUNDARY_TOKENS`. The guard always exits 0 and reports its own errors on stderr, so a fault in the guard never breaks the agent. The installer registers both hook entries with `timeout: 30`, so a slow guard costs seconds, not minutes.

## Startup overhead

Each fresh session pays a fixed context cost before it does any work: the system prompt, the tool definitions, the MCP servers and whatever the hooks inject. The loop keeps that cost down:

- **No MCP servers by default.** Sessions run with `--strict-mcp-config` and an empty server list. Pass `-McpConfig <file>` for the servers a repo really needs, or `-KeepMcp` for the usual set.
- **One handoff, not two.** The loop sets the session-hygiene hook's variables so the hook points at the repo handoff, skips its own SessionStart injection, and uses the loop's token limits. `-KeepHygieneInjection` restores the hook's own behavior.
- **A brief instead of discovery.** Git state and the handoff come in through the brief, not through the agent's own tool calls.

Measured on MyFinancialLedger:

| Run | MCP servers | First-call context | First edit at call | Context at first edit |
| --- | --- | --- | --- | --- |
| Before the change (16 sessions, approximate) | 36 | ~50k | ~21 | ~75k |
| 2026-11-11, with brief (item C.5) | 0 | 47,976 | 20 | 84,905 |
| 2026-11-11, without brief (item C.6a) | 0 | 47,900 | 30 | 94,176 |

The two 2026-11-11 runs worked on different items and are single runs, so treat the brief's effect as a signal, not a measurement. First-call context fell by only about 2k when the 36 MCP servers were dropped, so most of the fixed cost lies elsewhere: the system prompt, the built-in tools and the instruction files. That split hasn't been measured.

Each session's startup comes from its raw stream log, counting the main chain only. The `session` log line carries it as `startup`:

| Field | Meaning |
| --- | --- |
| `firstCallCtx` | Context tokens at the first assistant turn: the fixed overhead. |
| `firstCallCacheRead`, `firstCallCacheCreation` | How much of that first call came from the prompt cache, and how much was written to it. |
| `firstEditCall`, `ctxAtFirstEdit` | Which tool call made the first edit, and the context at that point. |
| `resultCharsBeforeEdit` | Characters of tool output read before that edit. |
| `toolCalls`, `repeatedReads` | Main-chain tool calls, and repeat reads of the same file range. |
| `tools`, `mcpServers` | Counts from the init event. |

The loop restores every environment variable it sets, and the console encoding, when it ends, including on Ctrl+C.

## Logs and report

Everything is written under `<repo>/.claude/state/`:

| Path | Contents |
| --- | --- |
| `agent-loop.log.jsonl` | One JSON object per line: `loop-start`, `message`, `session`, `repair`, `summary`, `loop-end`. |
| `runs/<stamp>-s<n>.jsonl` | Raw stream-json output of each session, next to a snapshot of its handoff. |
| `runs/<stamp>-s<n>-brief.md`, `-repair.jsonl`, `-tests.log` | The brief, repair stream and test output for each session. |
| `runs/<runId>-summary-digest.md` | The digest the end-of-run summary is built from. |
| `runs/<stamp>-s<n>-handoff-before.md`, `runs/<runId>-s<n>-review-digest.md`, `-review-brief.md` | With `-ArchitectReview`: the handoff as the session found it, what the reviewer read, and what the next brief got. |
| `architect-ledger.jsonl` | With `-ArchitectReview`: one line per review finding, across runs. |
| `agent-loop-report.html` | Standalone report, rebuilt at the end of every loop. |
| `<session_id>.json`, `rotate.flag` | Guard state. |
| `mcp-none.json`, `hygiene-map.json` | The empty MCP config and the hygiene-hook map passed to each session. |

At the end of a run, `Invoke-LoopSummary.ps1` makes one read-only `claude -p` call (Sonnet by default, no hooks, no MCP). It returns a structured summary with open issues, which the report shows as a panel. `-NoSummary` skips it.

The report shows each session's outcome, rotation reason, turns, cost, duration, startup cost, lint, repair, tests, permission denials and the handoff entries it wrote. With Architect review enabled, session details show the verdict and findings, and the run summary counts findings by code. An interrupted run shows as incomplete. To rebuild it by hand:

```powershell
pwsh -File ~/.claude/agent-loop/New-AgentLoopReport.ps1 -LogPath .\.claude\state\agent-loop.log.jsonl
```

`AgentLoopReport.html` also works on its own: open it in a browser and drop in an `agent-loop.log.jsonl` or a `handoff-log.json`.

## Files

| File | Role |
| --- | --- |
| `Install-AgentLoop.ps1` | Installs the runtime files, the hooks and the `Start-Agent` alias. `-FilesOnly` is the sync. |
| `Start-Agent.ps1` | What `Start-Agent` runs: syncs from source, then starts the loop against the repo. |
| `Start-AgentLoop.ps1` | The outer loop: sessions, brief, repair, tests, decisions, log. |
| `context-guard.ps1` | `PostToolUse` and `Stop` hook. |
| `Resolve-HandoffFile.ps1` | Handoff path resolution and `Test-HandoffEntry`, shared by the loop and the guard. |
| `Invoke-LoopSummary.ps1`, `LoopSummaryPrompt.md`, `loop-summary.schema.json` | End-of-run summary: digest builder, prompt and output schema. |
| `Invoke-ArchitectReview.ps1`, `ArchitectReviewPrompt.md`, `architect-review.schema.json` | Between-session Architect review: checks and digest builder, prompt and output schema. |
| `New-AgentLoopReport.ps1`, `AgentLoopReport.html` | Report builder and template, which is also a standalone viewer. |
| `Settings.hooks` | Reference per-project hook config. The installer doesn't use it. |
| `tests/Test-AgentLoop.ps1`, `tests/Fake-Claude.ps1` | Stand-in scenarios and the fake CLI they run against. |
| `tests/Test-ArchitectReview.ps1`, `tests/Fake-Reviewer.ps1` | Reviewer scenarios and the fake schema-bound CLI they run against. Fake-Claude hands `--json-schema` calls to it. |
| `ROADMAP.md`, `current-handoff.md`, `handoff-log.json`, `docs/ROADMAP-PROGRESS.md` | This repo's plan, run handoff, handoff history and generated progress view. |
| `review.md` | Spec for the planned handoff-snapshot work (roadmap item D1). |

## Testing

```powershell
pwsh -NoProfile -File tests\Test-AgentLoop.ps1   # exit code = number of failed scenarios
pwsh -NoProfile -File tests\Test-ArchitectReview.ps1   # the Architect reviewer on its own
```

Each scenario builds a throwaway git repo under `%TEMP%\agent-loop-tests` and runs the loop against `tests/Fake-Claude.ps1`. The fake CLI prints stream-json, writes `rotate.flag` and handoff entries, and records each call's arguments and environment. The suite also runs the guard, the lint and the auto-update directly. A parse check of every `.ps1` and the live-run steps are in [CLAUDE.md](CLAUDE.md).

## Known limitations

- Most features since 2026-11-11 have been verified only against the stand-in CLI; see [Status](#status).
- The `PostToolUse` guard is not gated to loop runs. An interactive session past 170k gets the rotation message and writes a `rotate.flag` that nothing reads.
- The lint checks the shape of a handoff entry, not whether it is true. Only `-TestCommand` checks claims, and only claims the tests cover.
- The 100k `-BoundaryLimit` default is a guess that live numbers haven't tuned yet.
- A usage-limit wait counts as a session against `-Max`. The reset time in the CLI's message is not parsed; the wait is the fixed `-RateLimitWait`.
- The Tests column shows a positive failure streak next to the result. Session details show the recorded streak, including zero after a pass. Older logs without `testFailStreak` leave it blank.

## Disposable laboratory rehearsal

See [WF5A rehearsal](tests/workforce/laboratory.md) for the local, no-dispatch exercise. Run `node --test tests/workforce/approved-plan.test.mjs` with disposable fixtures. Keep the experiment outside the installed runtime. Separate directories alone do not provide worker containment.

## Hyper-V worker direction

Start with the [read-only host assessment](tests/workforce/hyperv.md). Windows Sandbox and Containers are not prerequisites. The current command estimates capacity only. Keep dispatch disabled until live isolation and recovery tests pass.

## Local Execution Worker

The [offline pilot](tests/workforce/local-worker.md) accepts one local directory-listing operation through an explicit preview and run. Keep the request separate from operator-selected paths. No background service or remote queue is installed. Test with `node --test tests/workforce/local-worker.test.mjs`.
