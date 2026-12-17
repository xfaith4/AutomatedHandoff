#Requires -Version 7
# Runs Invoke-ArchitectReview.ps1 against a stand-in CLI (Fake-Reviewer.ps1) for each scenario. Each scenario
# gets a throwaway git repo with a seeded ROADMAP.md and handoff, commits that as the session's start, applies
# the scenario's "session" changes, then reviews them and checks the `review` log line, the ledger and the args.
# Usage: pwsh -NoProfile -File tests/Test-ArchitectReview.ps1 [-Only <name>] [-Show]   (exit code = failures)
param([string]$Only = '', [switch]$Show, [string]$WorkDir = (Join-Path ([IO.Path]::GetTempPath()) 'architect-review-tests'))
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$reviewer = Join-Path (Split-Path $here -Parent) 'Invoke-ArchitectReview.ps1'
$schemaPath = Join-Path (Split-Path $here -Parent) 'architect-review.schema.json'
$fake = Join-Path $here 'Fake-Reviewer.ps1'
foreach ($k in 'AGENT_LOOP_RUN_ID', 'AGENT_LOOP_SESSION', 'AGENT_LOOP_GLOBAL_LEDGER', 'FAKE_REVIEW_MODE', 'FAKE_REVIEW_OUTPUT', 'FAKE_REVIEW_RECORD') {
    [Environment]::SetEnvironmentVariable($k, $null)
}
$env:GIT_AUTHOR_NAME = 'test'; $env:GIT_AUTHOR_EMAIL = 'test@example.invalid'
$env:GIT_COMMITTER_NAME = 'test'; $env:GIT_COMMITTER_EMAIL = 'test@example.invalid'

$roadmap = @'
# Test — Roadmap

<!--
Authoring example, not a milestone:
     - [ ] [[M3]] Implement retry backoff
-->

## Release 0.1 — First

> Status: active

- [ ] [[A1]] Build the widget.
      `check: pwsh -File tests/x.ps1`
- [ ] [[A2]] Wire the widget in. (depends: A1)
      `check: pwsh -File tests/x.ps1`

## Release 0.2 — Later

> Status: planned

- [ ] [[B1]] Later work.
'@
$handoffSeed = @'
# Test — Current Handoff

## 2026-12-15 — Seed entry (A1 next)

- **Did:** Seeded the repo.
- **Verified:** nothing to verify: 0 files changed
- **Safe to proceed:** yes
- **Next:** A1: build the widget in src/widget.ps1
- **Owner:** nothing
'@
function New-Entry([string]$Label, [string]$Did, [string]$Verified, [string]$Safe = 'yes') {
    "## 2026-12-16 — Session work ($Label next)`n`n- **Did:** $Did`n- **Verified:** $Verified`n- **Safe to proceed:** $Safe`n- **Next:** ${Label}: the next item`n- **Owner:** nothing`n"
}
function Add-Entry([string]$Dir, [string]$Entry) {
    $p = Join-Path $Dir 'current-handoff.md'
    $t = Get-Content $p -Raw
    $i = $t.IndexOf("`n## ")
    Set-Content $p ($t.Substring(0, $i + 1) + "`n" + $Entry + $t.Substring($i + 1)) -NoNewline
}
function Set-Roadmap([string]$Dir, [scriptblock]$Edit) {
    $p = Join-Path $Dir 'ROADMAP.md'; Set-Content $p (& $Edit (Get-Content $p -Raw)) -NoNewline
}
$okReview = [ordered]@{
    verdict = 'aligned'; headline = 'Session built A1 as asked and recorded it.'; itemWorked = 'A1'
    nextItemCheck = [ordered]@{ handoffNext = 'A2'; roadmapNext = 'A2'; agrees = $true; note = '' }
    findings = @(); roadmapSuggestions = @(); briefNote = ''
}
function Merge-Review([hashtable]$Over) { $r = [ordered]@{}; foreach ($k in $okReview.Keys) { $r[$k] = $okReview[$k] }; foreach ($k in $Over.Keys) { $r[$k] = $Over[$k] }; $r }
$modelFinding = [ordered]@{ severity = 'warning'; file = 'current-handoff.md'; message = 'Next names no file to start from.'
    evidence = 'Next: "A2: the next item"'; code = 'AR-HANDOFF-VAGUE'; claim = 'A2: the next item'; recommendation = 'Name src/main.ps1 in Next.' }

# Each scenario: session = scriptblock run in the repo after the start commit; args = extra reviewer args;
# mode/output = the stand-in's answer; expect = scriptblock over ($line, $ctx) returning problem strings.
$scenarios = [ordered]@{
    'clean-aligned' = @{
        session = { param($d)
            Set-Content (Join-Path $d 'src/widget.ps1') 'function Get-Widget { 1 }'
            Set-Roadmap $d { param($t) $t.Replace('- [ ] [[A1]] Build the widget.', '- [x] [[A1]] Build the widget. *(completed: 2026-12-16)*') }
            Add-Entry $d (New-Entry 'A2' 'Added Get-Widget in src/widget.ps1; committed.' 'pwsh -File tests/x.ps1: 3 passed, 0 failed')
            git -C $d add -A; git -C $d commit -qm 'A1: widget' }
        args = @{ SessionOutcome = 'finished'; Tests = @{ pass = $true; exitCode = 0 } }
        output = $okReview
        expect = { param($l, $c)
            if ($l.verdict -ne 'aligned' -or $l.verdictSource -ne 'model') { "verdict $($l.verdict)/$($l.verdictSource)" }
            $bad = @($l.checks | Where-Object result -eq 'fail'); if ($bad.Count) { "failed checks: $($bad.id -join ', ')" }
            foreach ($id in 'active-release', 'next-label-resolves', 'next-label-open', 'ids-kept', 'checked-items-stamped', 'roadmap-moved', 'commit-claim', 'tests-vs-claim', 'verified-has-evidence') {
                if (-not ($l.checks | Where-Object id -eq $id)) { "check $id missing" } }
            if (Test-Path $c.ledger) { 'ledger written for a clean session' }
            if ($l.costUsd -ne 0.04) { "costUsd $($l.costUsd)" }
            if ($l.contract -ne 'architect_review.v1') { "contract $($l.contract)" }
            $d = Get-Content (Join-Path $c.dir '.claude/state/runs/run-1-s2-review-digest.md') -Raw
            if ($d -match 'M3') { 'an item inside the authoring comment was parsed as a milestone' } }
    }
    'drift-deterministic' = @{
        session = { param($d)
            Set-Content (Join-Path $d 'src/widget.ps1') 'function Get-Widget { 2 }'
            Set-Roadmap $d { param($t) $t.Replace("- [ ] [[A2]] Wire the widget in. (depends: A1)`n      ``check: pwsh -File tests/x.ps1```n", '').Replace('> Status: planned', '> Status: active') }
            Add-Entry $d (New-Entry 'Z9' 'Built the widget and committed it.' 'tests green') }
        args = @{ SessionOutcome = 'finished'; Tests = '{"pass":false,"exitCode":1,"timedOut":false}' }
        output = $okReview
        expect = { param($l, $c)
            $failed = @($l.checks | Where-Object result -eq 'fail').id
            foreach ($id in 'active-release', 'next-label-resolves', 'ids-kept', 'commit-claim', 'tests-vs-claim', 'verified-has-evidence') { if ($failed -notcontains $id) { "check $id did not fail" } }
            $codes = @($l.findings | Where-Object source -eq 'deterministic').code
            foreach ($code in 'AR-ACTIVE-RELEASE', 'AR-NEXT-MISMATCH', 'AR-ID-CHANGED', 'AR-CLAIM-CONTRADICTED', 'AR-CLAIM-UNBACKED') { if ($codes -notcontains $code) { "no $code finding" } }
            if ($l.counts.error -lt 4) { "errors $($l.counts.error)" }
            $led = @(Get-Content $c.ledger | ForEach-Object { $_ | ConvertFrom-Json })
            if ($led.Count -ne $l.findings.Count) { "ledger has $($led.Count) lines for $($l.findings.Count) findings" }
            if (@($led | Where-Object { $_.runId -ne 'run-1' -or $_.session -ne 2 -or $_.item -ne 'A1' }).Count) { 'ledger run/session/item wrong' }
            if ($c.result.brief -notmatch 'error AR-') { 'brief lacks error findings' } }
    }
    'roadmap-unmoved' = @{
        session = { param($d)
            Set-Content (Join-Path $d 'src/widget.ps1') 'function Get-Widget { 3 }'
            Add-Entry $d (New-Entry 'A2' 'Added Get-Widget. Uncommitted.' 'x.ps1: 1 passed') }
        args = @{ SessionOutcome = 'finished' }
        output = $okReview
        expect = { param($l, $c)
            $chk = $l.checks | Where-Object id -eq 'roadmap-moved'
            if ($chk.result -ne 'fail') { "roadmap-moved $($chk.result)" }
            if (($l.checks | Where-Object id -eq 'commit-claim').result -ne 'pass') { 'commit-claim misread "Uncommitted"' }
            if (($l.checks | Where-Object id -eq 'tests-vs-claim').result -ne 'skip') { 'tests-vs-claim not skipped without tests' }
            # A2 depends on A1, which is still open
            if (($l.checks | Where-Object id -eq 'next-label-open').result -ne 'fail') { 'next-label-open did not catch the open dependency' } }
    }
    'rotated-mid-item' = @{
        session = { param($d) Set-Content (Join-Path $d 'src/widget.ps1') 'function Get-Widget { 4 }' }
        args = @{ SessionOutcome = 'rotated'; RotateReason = 'soft-limit' }
        output = $okReview
        expect = { param($l, $c)
            if (($l.checks | Where-Object id -eq 'roadmap-moved').result -ne 'skip') { 'roadmap-moved not skipped on a soft-limit rotation' } }
    }
    'model-findings-merged' = @{
        session = { param($d)
            Set-Content (Join-Path $d 'src/widget.ps1') 'function Get-Widget { 5 }'
            Set-Roadmap $d { param($t) $t.Replace('- [ ] [[A1]] Build the widget.', '- [x] [[A1]] Build the widget.') }
            Add-Entry $d (New-Entry 'A2' 'Added Get-Widget.' 'x.ps1: 2 passed') }
        args = @{ GlobalLedgerPath = '<global>' }
        output = (Merge-Review @{ verdict = 'minor-drift'; findings = @($modelFinding); briefNote = 'Name the start file in Next.' })
        expect = { param($l, $c)
            if ($l.verdict -ne 'minor-drift') { "verdict $($l.verdict)" }
            if (($l.checks | Where-Object id -eq 'checked-items-stamped').result -ne 'fail') { 'unstamped [x] not caught' }
            $m = @($l.findings | Where-Object source -eq 'model')
            if ($m.Count -ne 1 -or $m[0].code -ne 'AR-HANDOFF-VAGUE') { "model findings: $($m.code -join ',')" }
            if (-not (Test-Path $c.global)) { 'global ledger not written' }
            elseif (@(Get-Content $c.global).Count -ne $l.findings.Count) { 'global ledger line count' }
            if ($c.result.brief -notmatch 'Name the start file') { 'briefNote missing from brief' } }
    }
    'text-fallback' = @{
        session = { param($d) Add-Entry $d (New-Entry 'A1' 'Docs only.' 'none: 0 files') }
        mode = 'text'; output = $okReview
        expect = { param($l, $c) if ($l.verdictSource -ne 'model' -or $l.error) { "fallback not used: $($l.error)" } }
    }
    'model-error' = @{
        session = { param($d) Add-Entry $d (New-Entry 'Z9' 'Nothing.' '') }
        mode = 'error'; output = $okReview
        expect = { param($l, $c)
            if ($l.error -notmatch 'error_max_budget_usd') { "error: $($l.error)" }
            if ($l.verdictSource -ne 'checks' -or $l.verdict -ne 'drift') { "verdict $($l.verdict)/$($l.verdictSource)" }
            if (-not @($l.findings).Count) { 'deterministic findings lost on a model error' } }
    }
    'model-crash' = @{
        session = { param($d) Add-Entry $d (New-Entry 'A1' 'Nothing.' 'x: 1 passed') }
        mode = 'crash'; output = $okReview
        expect = { param($l, $c) if ($l.error -notmatch 'no result event') { "error: $($l.error)" } }
    }
    'digest-only' = @{
        session = { param($d) Add-Entry $d (New-Entry 'A1' 'Nothing.' 'x: 1 passed') }
        args = @{ DigestOnly = $true }; output = $okReview
        expect = { param($l, $c)
            if (Test-Path $c.record) { 'model was called with -DigestOnly' }
            if ($l.error -ne 'skipped (-DigestOnly)' -or $l.model) { "error/model: $($l.error)/$($l.model)" } }
    }
    'read-only-call' = @{
        session = { param($d) Add-Entry $d (New-Entry 'A1' 'Nothing.' 'x: 1 passed') }
        output = $okReview
        expect = { param($l, $c)
            $r = Get-Content $c.record -Raw | ConvertFrom-Json
            $a = @($r.args)
            $at = { param($k) $i = [array]::IndexOf($a, $k); if ($i -ge 0 -and $i + 1 -lt $a.Count) { $a[$i + 1] } }
            if ((& $at '--tools') -ne 'Read,Grep') { "--tools $(& $at '--tools')" }
            if ((& $at '--allowedTools') -ne 'Read,Grep') { "--allowedTools $(& $at '--allowedTools')" }
            if ((& $at '--model') -ne 'sonnet') { "--model $(& $at '--model')" }
            if ((& $at '--settings') -notmatch '"disableAllHooks":\s*true') { 'hooks not disabled' }
            foreach ($f in '-p', '--strict-mcp-config', '--no-session-persistence', '--json-schema') { if ($a -notcontains $f) { "$f missing" } }
            if ($a -match '^--(dangerously|permission-mode|add-dir|mcp-config)') { 'a permission-widening flag was passed' }
            if (@($a | Where-Object { $_ -match '^(Edit|Write|Bash|NotebookEdit|MultiEdit)\b' }).Count) { 'a write-capable tool was named' }
            if ($r.prompt -notmatch 'Digest file: \.claude/state/runs/run-1-s2-review-digest\.md') { 'digest path not in prompt' }
            if ($r.tk -ne '1') { 'TK_DISABLE not set for the call' }
            if ($r.cwd -ne $c.dir) { "cwd $($r.cwd)" }
            if ($env:TK_DISABLE) { 'TK_DISABLE leaked into the caller' }
            $d = Get-Content (Join-Path $c.dir '.claude/state/runs/run-1-s2-review-digest.md') -Raw
            foreach ($s in '## Deterministic checks', '## What the session was asked to do (git show', '### Item A1', '### git diff') { if (-not $d.Contains($s)) { "digest lacks '$s'" } } }
    }
}

# Output-contract checks that do not need a repo
$contract = @(
    $s = Get-Content $schemaPath -Raw | ConvertFrom-Json
    $req = @($s.properties.findings.items.required)
    foreach ($k in 'severity', 'file', 'message', 'evidence') { if ($req -notcontains $k) { "schema: finding does not require $k (review_findings.v1)" } }
    if ((@($s.properties.findings.items.properties.severity.enum) -join ',') -ne 'info,warning,error') { 'schema: severity enum is not review_findings.v1' }
)

if (Test-Path $WorkDir) { Remove-Item $WorkDir -Recurse -Force }
New-Item -ItemType Directory -Path $WorkDir | Out-Null
$failed = 0; $ran = 0
if (-not $Only -or $Only -eq 'contract') {
    $ran++
    if ($contract.Count) { $failed++; Write-Host "FAIL contract: $($contract -join '; ')" -ForegroundColor Red } else { Write-Host 'pass contract' -ForegroundColor Green }
}
foreach ($name in $scenarios.Keys) {
    if ($Only -and $name -ne $Only) { continue }
    $ran++
    $sc = $scenarios[$name]
    $dir = Join-Path $WorkDir $name
    New-Item -ItemType Directory -Path (Join-Path $dir 'src') -Force | Out-Null
    git -C $dir init -q
    Set-Content (Join-Path $dir 'ROADMAP.md') $roadmap -NoNewline
    Set-Content (Join-Path $dir 'current-handoff.md') $handoffSeed -NoNewline
    Set-Content (Join-Path $dir 'src/widget.ps1') '# placeholder'
    Set-Content (Join-Path $dir '.gitignore') '.claude/'
    git -C $dir add -A; git -C $dir commit -qm seed
    $base = (git -C $dir rev-parse --short HEAD).Trim()
    & $sc.session $dir

    $ctx = @{ dir = (Resolve-Path $dir).Path; record = Join-Path $dir 'fake-record.json'; ledger = Join-Path $dir '.claude/state/architect-ledger.jsonl'
        global = Join-Path $WorkDir "$name-global-ledger.jsonl" }
    $outFile = Join-Path $WorkDir "$name-output.json"
    $sc.output | ConvertTo-Json -Depth 10 | Set-Content $outFile
    $env:FAKE_REVIEW_OUTPUT = $outFile; $env:FAKE_REVIEW_RECORD = $ctx.record
    $env:FAKE_REVIEW_MODE = if ($sc.mode) { $sc.mode } else { 'ok' }
    $a = @{ ProjectDir = $dir; RunId = 'run-1'; Session = 2; HeadBefore = $base; ClaudePath = $fake }
    if ($sc.args) { foreach ($k in $sc.args.Keys) { $a[$k] = $sc.args[$k] } }
    if ($a['GlobalLedgerPath'] -eq '<global>') { $a['GlobalLedgerPath'] = $ctx.global }
    $problems = @()
    try {
        $out = if ($Show) { & $reviewer @a } else { & $reviewer @a 6>$null 3>$null }
        $ctx.result = $out
        $logLines = @(Get-Content (Join-Path $dir '.claude/state/agent-loop.log.jsonl') | ForEach-Object { $_ | ConvertFrom-Json })
        $line = @($logLines | Where-Object type -eq 'review')
        if ($line.Count -ne 1) { $problems += "$($line.Count) review lines" }
        else {
            $l = $line[0]
            foreach ($f in @($l.findings)) {
                foreach ($k in 'severity', 'file', 'message', 'evidence') { if ($null -eq $f.$k -or $f.$k -isnot [string]) { $problems += "finding $($f.code) has no string $k" } }
                if ($f.severity -notin 'info', 'warning', 'error') { $problems += "finding severity $($f.severity)" }
            }
            $problems += @(& $sc.expect $l $ctx)
        }
    }
    catch { $problems += "threw: $($_.Exception.Message) at $($_.InvocationInfo.ScriptLineNumber)" }
    if ($problems.Count) { $failed++; Write-Host "FAIL ${name}: $($problems -join '; ')" -ForegroundColor Red }
    else { Write-Host "pass $name" -ForegroundColor Green }
}
foreach ($k in 'FAKE_REVIEW_MODE', 'FAKE_REVIEW_OUTPUT', 'FAKE_REVIEW_RECORD') { [Environment]::SetEnvironmentVariable($k, $null) }
Write-Host "`n$ran scenarios, $failed failed" -ForegroundColor ($failed ? 'Red' : 'Green')
exit $failed
