# From a roadmap milestone to a draft blueprint

From AutomatedHandoff with Node 22+ and Git 2.56, inspect a trusted local repository.

```powershell
$d = node tests/workforce/draft.mjs . C3 | ConvertFrom-Json
$d.candidates | ForEach-Object { $_.file; $_.symbols | Format-Table }
$d.verification
$d.holds
node tests/workforce/draft.mjs . C3 $d.base
node --test tests/workforce/draft.test.mjs
```

The report uses the same commit for the roadmap and source. Explicit file mentions carry roadmap lines in references. Symbol matches give the file, declaration line, matching words and up to ten possible same-file uses. Check-only paths are excluded from implementation candidates. The impact hold about missing explicit implementation evidence remains even if a name matches.

## Worked review for C3

At the PR #7 baseline the compound parameter name RepairModel supplies the word repair. Start-AgentLoop.ps1 declares Invoke-HandoffRepair at line 511 and references it at line 740. Inspect the existing model argument handling around lines 91–97 and 649 before deciding how to forward an override. The check references tests/Test-AgentLoop.ps1. These observations suggest the following boundaries for owner review.

| Proposed owner | Contract question | Independent evidence |
| --- | --- | --- |
| Loop engineer | How does the repair invocation select the default sonnet or explicit override without altering the main session model? | Capture arguments to the stand-in CLI for both sessions. Check that each receives its intended model exactly once. |
| Verification engineer | Which scenarios trigger repair and which must skip it? | Verify default, override, successful handoff and disabled repair. Assert the recorded repair model against captured arguments. |
| Integrator | Which public launcher parameters and report consumers need forwarding or compatibility handling? | Trace wrappers and log consumers. Run the existing suite with and without the option. |

Keep invocation and logging changes in the same file under one owner. Prepare test cases concurrently only after agreeing on the repair record shape. If both assignments need to modify the stand-in, allocate it to one owner first.

## Review boundary

Use [planning](planning.md) to author a separate reviewed blueprint. Carry over the pinned base and objective. Confirm consumers, write independent required criteria, define a versioned contract, list component inputs and outputs, reserve integration paths and resolve every hold. Empty component and contract fields intentionally prevent accidental planning. No agent launches.

This is lexical evidence for simple PowerShell functions and named JS/TS functions and classes. It can match unrelated identifiers, comments and strings, miss aliases or dynamic invocations, and cannot establish cross-file callers or semantic ownership. Review the full roadmap before accepting any scope. Reports contain project identifiers and roadmap text. Keep them local.
