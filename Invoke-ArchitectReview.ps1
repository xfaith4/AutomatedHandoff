#Requires -Version 7
<#
.SYNOPSIS
  Reviews one agent-loop session between sessions: checks what the session changed (git diff from its start
  commit) against what its handoff claims and what ROADMAP.md says, then logs a `review` line, appends each
  finding to a ledger, and returns a short brief for the next session. Read-only: it never edits the repo.

.DESCRIPTION
  Two layers, deterministic before model:
  1. PowerShell checks (active release count, next label resolves and is open, IDs kept, checked items
     stamped, roadmap moved with the code, commit claims, test-vs-claim, Verified has evidence). These are
     logged as `checks` and their failures become findings with source = deterministic. They need no model.
  2. One `claude -p --json-schema` call with ArchitectReviewPrompt.md, on -Model (default sonnet), with only
     Read and Grep, all hooks disabled, no MCP servers and no saved session (same pattern as
     Invoke-LoopSummary.ps1). Its findings get source = model.
  A failed or skipped model call still logs the deterministic checks, with `error` set.

  Output contract: architect-review.schema.json ($id architect_review.v1). Each finding carries severity
  (info|warning|error), file, message and evidence, so the findings array also validates as review_findings.v1.

  The loop does not call this yet. See docs/architect-reviewer.md for the proposed Start-AgentLoop.ps1 wiring.

.EXAMPLE
  ./Invoke-ArchitectReview.ps1 -ProjectDir F:\Development\MyRepo -HeadBefore 1a2b3c4            # review work since 1a2b3c4
.EXAMPLE
  ./Invoke-ArchitectReview.ps1 -ProjectDir F:\Development\MyRepo -HeadBefore HEAD~1 -DigestOnly  # checks + digest, no model call
#>
[CmdletBinding()]
param(
    [string]$ProjectDir = (Get-Location).Path,
    [string]$RunId = '',                 # blank = $env:AGENT_LOOP_RUN_ID, else manual-<timestamp>
    [int]$Session = 0,                   # 0 = $env:AGENT_LOOP_SESSION, else 0
    [string]$HeadBefore = '',            # the commit the session started from; blank = HEAD (uncommitted changes only)
    [string]$SessionOutcome = '',        # the loop's outcome for the session (finished, rotated, done...); '' = unknown
    [string]$RotateReason = '',          # soft-limit | hard-limit | boundary, when the session rotated
    [string]$HandoffPath = '',           # blank = current-handoff.md, then CURRENT-HANDOFF.md, in -ProjectDir
    [string]$PreviousHandoffPath = '',   # the handoff as the session found it; blank = git show <HeadBefore>:<handoff>, else the 2nd entry
    [string]$RoadmapPath = 'ROADMAP.md',
    [object]$Tests = $null,              # the loop's session.tests object (or its JSON); null = no test result
    [string]$LogPath = '',               # blank = <ProjectDir>/.claude/state/agent-loop.log.jsonl
    [string]$LedgerPath = '',            # blank = <ProjectDir>/.claude/state/architect-ledger.jsonl
    [string]$GlobalLedgerPath = $env:AGENT_LOOP_GLOBAL_LEDGER,   # optional cross-project ledger; blank = none
    [string]$ClaudePath = $env:CLAUDE_EXE,
    [string]$Model = 'sonnet',
    [double]$MaxBudgetUsd = 0.5,
    [ValidateRange(2000, 400000)][int]$MaxDiffChars = 60000,
    [ValidateRange(300, 4000)][int]$BriefMaxChars = 900,
    [string]$PromptPath = (Join-Path $PSScriptRoot 'ArchitectReviewPrompt.md'),
    [string]$SchemaPath = (Join-Path $PSScriptRoot 'architect-review.schema.json'),
    [switch]$DigestOnly                  # run the checks, write the digest, log and ledger them; no model call
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$ProjectDir = (Resolve-Path -LiteralPath $ProjectDir).Path
if (-not $RunId) { $RunId = if ($env:AGENT_LOOP_RUN_ID) { $env:AGENT_LOOP_RUN_ID } else { 'manual-' + (Get-Date -Format 'yyyyMMdd-HHmmss') } }
if (-not $Session -and $env:AGENT_LOOP_SESSION) { $Session = [int]$env:AGENT_LOOP_SESSION }
$stateDir = Join-Path $ProjectDir '.claude/state'
if (-not $LogPath) { $LogPath = Join-Path $stateDir 'agent-loop.log.jsonl' }
if (-not $LedgerPath) { $LedgerPath = Join-Path $stateDir 'architect-ledger.jsonl' }
$runDir = Join-Path (Split-Path $LogPath -Parent) 'runs'
New-Item -ItemType Directory -Force -Path $runDir | Out-Null
if (-not $HandoffPath) {
    $HandoffPath = @('current-handoff.md', 'CURRENT-HANDOFF.md') | ForEach-Object { Join-Path $ProjectDir $_ } |
        Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    if (-not $HandoffPath) { $HandoffPath = Join-Path $ProjectDir 'current-handoff.md' }
}
elseif (-not [IO.Path]::IsPathRooted($HandoffPath)) { $HandoffPath = Join-Path $ProjectDir $HandoffPath }
if (-not [IO.Path]::IsPathRooted($RoadmapPath)) { $RoadmapPath = Join-Path $ProjectDir $RoadmapPath }
if ($Tests -is [string]) { $Tests = if ($Tests.Trim()) { $Tests | ConvertFrom-Json } else { $null } }
elseif ($Tests -is [Collections.IDictionary]) { $Tests = [pscustomobject]$Tests }   # the loop's session.tests is an ordered dictionary

$prop = { param($o, $n) if ($null -ne $o -and $o.PSObject.Properties[$n]) { $o.$n } }
$rel = { param($p) if ($p) { [IO.Path]::GetRelativePath($ProjectDir, $p) -replace '\\', '/' } }
function Limit-Text([string]$Text, [int]$Max) {
    if (-not $Text -or $Text.Length -le $Max) { return $Text }
    $Text.Substring(0, $Max) + " … [$($Text.Length - $Max) more chars]"
}
function Join-Ids($Items) { (@($Items) | Where-Object { $_ } | ForEach-Object { $_.id }) -join ', ' }
function Get-Git([string[]]$GitArgs) {
    $out = & git -C $ProjectDir @GitArgs 2>$null
    if ($LASTEXITCODE -ne 0) { return $null }
    @($out) -join "`n"
}

# --- Parsers --------------------------------------------------------------------------------------
# Handoff entries in the Add-RunHandoffEntry.ps1 shape: "## YYYY-MM-DD — summary (LABEL next)" + "- **Key:** value".
# Mirrors Get-HandoffBrief in Start-AgentLoop.ps1 (top entry only there); kept separate so this file stands alone.
function Get-HandoffEntries([string[]]$Lines) {
    $rx = '^##\s+(?<date>\d{4}-\d{2}-\d{2})\s+\S+\s+(?<summary>.*?)(?:\s+\((?<label>[^()]+?)\s+next\))?\s*$'
    $entries = [Collections.Generic.List[object]]::new()
    $cur = $null
    foreach ($l in $Lines) {
        if ($l -match '^##\s') {
            $cur = $null
            if ($l -match $rx) {
                $cur = [ordered]@{ heading = $l.Substring(3).Trim(); label = "$($Matches['label'])".Trim()
                    did = ''; verified = ''; safe = ''; next = ''; owner = '' }
                $entries.Add($cur)
            }
            continue
        }
        if ($cur -and $l -match '^\s*-\s+\*\*(?<k>[^*]+?):\*\*\s*(?<v>.*)$') {
            $v = $Matches['v'].Trim()
            switch ($Matches['k'].Trim().ToLower()) {
                'did' { $cur.did = $v } 'verified' { $cur.verified = $v } 'safe to proceed' { $cur.safe = $v }
                'next' { $cur.next = $v } 'owner' { $cur.owner = $v }
            }
        }
    }
    , $entries
}
function Get-RoadmapModel([string[]]$Lines) {
    # Milestone items ("- [ ] [[ID]] text"), their release heading, dependencies and completion stamp; active releases
    $items = [ordered]@{}
    $release = ''; $active = [Collections.Generic.List[string]]::new()
    $inComment = $false
    for ($i = 0; $i -lt $Lines.Count; $i++) {
        $l = $Lines[$i]
        # Skip HTML comments: the authoring-rules comment holds example items ([[M3]]...) that are not milestones
        if ($inComment) { if ($l -match '-->') { $inComment = $false }; continue }
        if ($l -match '<!--' -and $l -notmatch '<!--.*-->') { $inComment = $true; continue }
        if ($l -match '^##\s+(.+?)\s*$') { $release = $Matches[1] }
        if ($l -match '^\s*>\s*Status:\s*active\b') { $active.Add($release) }
        if ($l -match '^\s*-\s+\[(?<x>[ xX])\]\s+\[\[(?<id>[A-Za-z0-9._-]+)\]\]\s*(?<text>.*)$') {
            $id = $Matches['id']; $text = $Matches['text']; $done = $Matches['x'] -ne ' '
            $deps = @(if ($text -match '\(depends:\s*([^)]+)\)') { $Matches[1] -split '\s*,\s*' | Where-Object { $_ } })
            $block = [Collections.Generic.List[string]]::new(); $block.Add($l)
            for ($j = $i + 1; $j -lt $Lines.Count -and $Lines[$j] -match '^\s+\S' -and $Lines[$j] -notmatch '^\s*-\s+\['; $j++) { $block.Add($Lines[$j]) }
            $items[$id] = [pscustomobject]@{ id = $id; done = $done; deps = $deps; release = $release
                stamped = [bool]($text -match '\*\(completed:\s*\d{4}-\d{2}-\d{2}'); lines = @($block) }
        }
    }
    [pscustomobject]@{ items = $items; active = @($active) }
}
function Test-CommitClaim([string]$Text) {
    # "committed" as a claim, not "uncommitted", "not committed" or "commit later"
    [bool]($Text -match '(?<![A-Za-z])committed\b' -and $Text -notmatch '\b(not|never|un)\s*committed\b' -and
        ([regex]::Matches($Text, '(?<![A-Za-z])committed\b').Count -gt [regex]::Matches($Text, '(?i)uncommitted').Count))
}

# --- Gather -------------------------------------------------------------------------------------
$isGit = $null -ne (Get-Git @('rev-parse', '--is-inside-work-tree'))
$headNow = if ($isGit) { Get-Git @('rev-parse', '--short', 'HEAD') }
if ($isGit -and -not $HeadBefore) { $HeadBefore = 'HEAD' }
$baseOk = $isGit -and $null -ne (Get-Git @('rev-parse', '--verify', '--quiet', "$HeadBefore^{commit}"))
$baseShort = if ($baseOk) { Get-Git @('rev-parse', '--short', $HeadBefore) }

$handoffLines = if (Test-Path -LiteralPath $HandoffPath) { @([IO.File]::ReadAllLines($HandoffPath)) } else { @() }
$entries = Get-HandoffEntries $handoffLines
$top = if ($entries.Count) { $entries[0] } else { $null }
# What the session was asked to do: the top entry of the handoff as it found it
$prevLines = $null; $prevSource = ''
if ($PreviousHandoffPath -and (Test-Path -LiteralPath $PreviousHandoffPath)) { $prevLines = @([IO.File]::ReadAllLines($PreviousHandoffPath)); $prevSource = & $rel $PreviousHandoffPath }
elseif ($baseOk -and (Test-Path -LiteralPath $HandoffPath)) {
    $t = Get-Git @('show', "${HeadBefore}:./$(& $rel $HandoffPath)")
    if ($null -ne $t) { $prevLines = @($t -split "`n"); $prevSource = "git show ${baseShort}:$(& $rel $HandoffPath)" }
}
$prev = $null
if ($null -ne $prevLines) { $pe = Get-HandoffEntries $prevLines; if ($pe.Count) { $prev = $pe[0] } }
elseif ($entries.Count -ge 2) { $prev = $entries[1]; $prevSource = 'second entry of the current handoff' }
$newEntry = $top -and (-not $prev -or $top.heading -ne $prev.heading -or $top.did -ne $prev.did)

$roadmapLines = if (Test-Path -LiteralPath $RoadmapPath) { @([IO.File]::ReadAllLines($RoadmapPath)) } else { @() }
$rm = Get-RoadmapModel $roadmapLines
$rmBefore = $null
if ($baseOk -and $roadmapLines.Count) {
    $t = Get-Git @('show', "${HeadBefore}:./$(& $rel $RoadmapPath)")
    if ($null -ne $t) { $rmBefore = Get-RoadmapModel @($t -split "`n") }
}

$changed = @(); $untracked = @(); $diffStat = ''; $diff = ''
if ($baseOk) {
    $changed = @((Get-Git @('diff', '--name-only', $HeadBefore)) -split "`n" | Where-Object { $_ })
    $untracked = @((Get-Git @('ls-files', '--others', '--exclude-standard')) -split "`n" | Where-Object { $_ })
    $diffStat = Get-Git @('diff', '--stat', $HeadBefore)
    $diff = Get-Git @('-c', 'core.quotepath=off', 'diff', '--no-color', '--no-ext-diff', $HeadBefore)
}
$commits = if ($baseOk -and $baseShort -ne $headNow) { Get-Git @('log', '--format=%h %s', "$HeadBefore..HEAD") } else { '' }
$roadmapRel = & $rel $RoadmapPath; $handoffRel = & $rel $HandoffPath
$codeFiles = @(@($changed) + @($untracked) | Where-Object { $_ -ne $roadmapRel -and $_ -ne $handoffRel -and $_ -notmatch '^\.claude/' } | Sort-Object -Unique)
$roadmapChanged = $changed -contains $roadmapRel

# --- Deterministic checks -------------------------------------------------------------------------
$checks = [Collections.Generic.List[object]]::new()
$findings = [Collections.Generic.List[object]]::new()
function Add-Check([string]$Id, [string]$Result, [string]$Detail, [hashtable]$Finding = $null) {
    $checks.Add([ordered]@{ id = $Id; result = $Result; detail = $Detail })
    if ($Result -eq 'fail' -and $Finding) {
        $f = [ordered]@{ severity = $Finding['severity']; file = "$($Finding['file'])"; message = $Finding['message']; evidence = $Detail
            code = $Finding['code']; claim = "$($Finding['claim'])"; recommendation = $Finding['recommendation']; source = 'deterministic'; check = $Id }
        $findings.Add($f)
    }
}

if (-not $roadmapLines.Count) { Add-Check 'roadmap-present' 'skip' "No roadmap at $roadmapRel; roadmap checks skipped." }
else {
    $n = $rm.active.Count
    Add-Check 'active-release' $(if ($n -eq 1) { 'pass' } else { 'fail' }) "$n release(s) carry '> Status: active'$(if ($n) { ': ' + ($rm.active -join '; ') })." @{
        severity = 'error'; file = $roadmapRel; code = 'AR-ACTIVE-RELEASE'; message = "The roadmap has $n active releases; exactly one is allowed."
        recommendation = 'Re-status the releases so exactly one carries > Status: active.' }

    $label = if ($top) { $top.label } else { '' }
    if (-not $top) { Add-Check 'next-label-resolves' 'skip' 'No handoff entry in the Add-RunHandoffEntry shape.' }
    elseif (-not $label) {
        Add-Check 'next-label-resolves' 'fail' "Top entry '$(Limit-Text $top.heading 120)' has no '(LABEL next)' suffix." @{
            severity = 'warning'; file = $handoffRel; code = 'AR-HANDOFF-VAGUE'; claim = $top.heading
            message = 'The handoff does not name the roadmap item the next session should take.'
            recommendation = 'Rewrite the entry with -NextLabel set to a roadmap ID.' }
    }
    elseif ($label -cmatch '^(DONE|COMPLETE)$') {
        $open = @($rm.items.Values | Where-Object { -not $_.done })
        Add-Check 'next-label-resolves' $(if ($open.Count) { 'fail' } else { 'pass' }) "Handoff says $label; $($open.Count) roadmap item(s) still open$(if ($open.Count) { ': ' + (Join-Ids ($open | Select-Object -First 8)) })." @{
            severity = 'error'; file = $handoffRel; code = 'AR-NEXT-MISMATCH'; claim = $top.next
            message = 'The handoff says the roadmap is done while items are still open.'
            recommendation = 'Point Next at the first open item, or mark the open items blocked or moved with a reason.' }
    }
    elseif (-not $rm.items.Contains($label)) {
        Add-Check 'next-label-resolves' 'fail' "Next label '$label' is not a [[ID]] in $roadmapRel." @{
            severity = 'error'; file = $handoffRel; code = 'AR-NEXT-MISMATCH'; claim = $top.next
            message = "The handoff points the next session at '$label', which no roadmap item declares."
            recommendation = 'Use the [[ID]] of an open roadmap item as -NextLabel.' }
    }
    else {
        Add-Check 'next-label-resolves' 'pass' "Next label '$label' is a roadmap item ($($rm.items[$label].release))."
        $it = $rm.items[$label]
        $unmet = @($it.deps | Where-Object { -not ($rm.items.Contains($_) -and $rm.items[$_].done) })
        if ($it.done) {
            Add-Check 'next-label-open' 'fail' "Item $label is already checked [x]." @{
                severity = 'error'; file = $handoffRel; code = 'AR-NEXT-MISMATCH'; claim = $top.next
                message = "The handoff points the next session at $label, which the roadmap records as done."
                recommendation = 'Point Next at the first open, unblocked item, or reopen the item with a reason.' }
        }
        elseif ($unmet.Count) {
            Add-Check 'next-label-open' 'fail' "Item $label depends on open item(s): $($unmet -join ', ')." @{
                severity = 'warning'; file = $handoffRel; code = 'AR-NEXT-MISMATCH'; claim = $top.next
                message = "The handoff points the next session at $label before its dependencies are done."
                recommendation = "Do $($unmet -join ', ') first, or record why $label can go ahead." }
        }
        else { Add-Check 'next-label-open' 'pass' "Item $label is open and its dependencies are done." }
    }

    if (-not $rmBefore) { Add-Check 'ids-kept' 'skip' 'No roadmap at the start commit to compare with.' }
    else {
        $gone = @($rmBefore.items.Keys | Where-Object { -not $rm.items.Contains($_) })
        Add-Check 'ids-kept' $(if ($gone.Count) { 'fail' } else { 'pass' }) $(if ($gone.Count) { "IDs in the roadmap at $baseShort but not now: $($gone -join ', ')." } else { "All $($rmBefore.items.Count) IDs at $baseShort still present." }) @{
            severity = 'error'; file = $roadmapRel; code = 'AR-ID-CHANGED'; message = 'Milestone IDs were removed or renamed; IDs are permanent.'
            recommendation = "Restore $($gone -join ', ') (move them to another release or mark them archived instead of deleting)." }

        $nowChecked = @($rm.items.Values | Where-Object { $_.done -and $rmBefore.items.Contains($_.id) -and -not $rmBefore.items[$_.id].done })
        $unstamped = @($nowChecked | Where-Object { -not $_.stamped })
        $detail = if ($nowChecked.Count) { "Checked this session: $(Join-Ids $nowChecked)$(if ($unstamped.Count) { "; without a *(completed: YYYY-MM-DD)* stamp: $(Join-Ids $unstamped)" })." } else { 'No item was checked this session.' }
        Add-Check 'checked-items-stamped' $(if ($unstamped.Count) { 'fail' } else { 'pass' }) $detail @{
            severity = 'warning'; file = $roadmapRel; code = 'AR-ROADMAP-UNMOVED'; message = 'Items were checked without a completion date.'
            recommendation = "Add *(completed: YYYY-MM-DD)* to $(Join-Ids $unstamped)." }
    }

    $midItem = $SessionOutcome -eq 'rotated' -and $RotateReason -in 'soft-limit', 'hard-limit'
    if (-not $baseOk) { Add-Check 'roadmap-moved' 'skip' 'No git base to diff against.' }
    elseif ($midItem) { Add-Check 'roadmap-moved' 'skip' "Session rotated mid-item ($RotateReason); the roadmap may lag until the item ends." }
    elseif (-not $codeFiles.Count) { Add-Check 'roadmap-moved' 'pass' 'No code or doc change outside the roadmap and handoff.' }
    else {
        Add-Check 'roadmap-moved' $(if ($roadmapChanged) { 'pass' } else { 'fail' }) "$($codeFiles.Count) file(s) changed outside the roadmap and handoff ($((($codeFiles | Select-Object -First 6) -join ', ')))$(if ($roadmapChanged) { '; ROADMAP changed too.' } else { "; $roadmapRel unchanged." })" @{
            severity = 'warning'; file = $roadmapRel; code = 'AR-ROADMAP-UNMOVED'; claim = $(if ($top) { $top.did })
            message = 'Work landed but the roadmap was not updated in the same change set.'
            recommendation = 'Check the item the work belongs to, or advance its status, or say in the handoff why it is not done.' }
    }
}

if (-not $top) { Add-Check 'commit-claim' 'skip' 'No handoff entry.' }
elseif (-not $baseOk) { Add-Check 'commit-claim' 'skip' 'Not a git repository or no start commit.' }
else {
    $claims = Test-CommitClaim "$($top.did) $($top.safe)"
    $made = $baseShort -ne $headNow
    Add-Check 'commit-claim' $(if ($claims -and -not $made) { 'fail' } else { 'pass' }) "HEAD $baseShort -> $headNow ($(if ($made) { 'commits made' } else { 'no commit' })); handoff $(if ($claims) { 'claims a commit' } else { 'claims no commit' })." @{
        severity = 'error'; file = $handoffRel; code = 'AR-CLAIM-CONTRADICTED'; claim = (Limit-Text "$($top.did)" 300)
        message = 'The handoff says the work was committed, but HEAD did not move.'
        recommendation = 'Commit the work, or correct the handoff to say it is uncommitted.' }
}

if (-not $top) { }
elseif ($null -eq $Tests) { Add-Check 'tests-vs-claim' 'skip' 'No loop test result for this session.' }
else {
    $tPass = [bool](& $prop $Tests 'pass')
    $claimsGreen = $top.verified -match '(?i)\b0 failed\b|\ball (tests )?pass|\btests? (are )?green\b|\bgreen\b'
    $what = if ($tPass) { 'pass' } else { "FAIL (exit $(& $prop $Tests 'exitCode')$(if (& $prop $Tests 'timedOut') { ', timed out' }))" }
    Add-Check 'tests-vs-claim' $(if (-not $tPass -and $claimsGreen) { 'fail' } else { 'pass' }) "Loop test run: $what; Verified $(if ($claimsGreen) { 'claims green' } else { 'makes no green claim' })." @{
        severity = 'error'; file = $handoffRel; code = 'AR-CLAIM-CONTRADICTED'; claim = (Limit-Text $top.verified 300)
        message = "The handoff reports passing tests, but the loop's own test run after the session failed."
        recommendation = "Fix the failing tests named in the loop's test log, or correct Verified." }
}

if ($top) {
    $hasEvidence = $top.verified -match '\d' -or $top.verified -match '(?i)\bexit\s+0\b'
    Add-Check 'verified-has-evidence' $(if ($top.verified -and $hasEvidence) { 'pass' } else { 'fail' }) $(if (-not $top.verified) { 'The top entry has no Verified line.' } else { "Verified: $(Limit-Text $top.verified 200)" }) @{
        severity = 'warning'; file = $handoffRel; code = 'AR-CLAIM-UNBACKED'; claim = (Limit-Text $top.verified 300)
        message = 'Verified gives no concrete result (counts, exit codes or output).'
        recommendation = 'Record the command and its result, such as "tests/Test-AgentLoop.ps1: 83 scenarios, 0 failed".' }
}

# --- Digest -------------------------------------------------------------------------------------
$sb = [Text.StringBuilder]::new()
$w = { param($s = '') [void]$sb.AppendLine($s) }
& $w "# Architect review digest: run $RunId, session $Session"
& $w
& $w "- Repository: $ProjectDir"
& $w "- Start commit: $(if ($baseOk) { "$baseShort ($HeadBefore)" } elseif ($isGit) { "'$HeadBefore' not found" } else { 'not a git repository' }) · HEAD now: $(if ($headNow) { $headNow } else { 'n/a' })"
& $w "- Session outcome: $(if ($SessionOutcome) { $SessionOutcome } else { 'unknown' })$(if ($RotateReason) { " ($RotateReason)" })"
& $w "- Handoff: $handoffRel · roadmap: $roadmapRel"
& $w
& $w '## Deterministic checks (already logged; do not repeat a failure as a finding)'
& $w
& $w '| Check | Result | Detail |'
& $w '| --- | --- | --- |'
foreach ($c in $checks) { & $w "| $($c.id) | $($c.result) | $(($c.detail -replace '\|', '\|') -replace '\r?\n', ' ') |" }
& $w
& $w "## What the session was asked to do ($(if ($prevSource) { $prevSource } else { 'unknown' }))"
& $w
if ($prev) { & $w "- **Entry:** $($prev.heading)"; & $w "- **Next:** $($prev.next)"; & $w "- **Owner:** $($prev.owner)" }
else { & $w '(no previous entry found)' }
& $w
& $w "## Handoff top entry now$(if (-not $newEntry) { ' (UNCHANGED by this session)' })"
& $w
if ($top) { foreach ($k in 'heading', 'did', 'verified', 'safe', 'next', 'owner') { & $w "- **${k}:** $($top[$k])" } }
else { & $w '(none)' }
& $w
& $w "## Roadmap"
& $w
& $w "- Active release(s): $(if ($rm.active.Count) { $rm.active -join '; ' } else { 'none' })"
$open = @($rm.items.Values | Where-Object { -not $_.done })
& $w "- Open items, in file order: $(if ($open.Count) { ($open | ForEach-Object { if ($_.deps.Count) { "$($_.id) (depends: $($_.deps -join ', '))" } else { $_.id } }) -join ', ' } else { 'none' })"
foreach ($lbl in @(@($prev ? $prev.label : $null) + @($top ? $top.label : $null) | Where-Object { $_ -and $rm.items.Contains($_) } | Select-Object -Unique)) {
    & $w
    & $w "### Item $lbl ($($rm.items[$lbl].release))"
    & $w
    & $w '```markdown'; $rm.items[$lbl].lines | ForEach-Object { & $w $_ }; & $w '```'
}
& $w
& $w '## Loop test result after the session'
& $w
if ($null -eq $Tests) { & $w '(none: no test command, or not passed in)' }
else { & $w '```json'; & $w ($Tests | ConvertTo-Json -Depth 5); & $w '```' }
& $w
& $w "## Git"
& $w
if (-not $baseOk) { & $w 'No diff: not a git repository or the start commit was not found.' }
else {
    & $w '### Commits since the start commit'; & $w; & $w '```text'; & $w ($commits ? $commits : '(none)'); & $w '```'; & $w
    & $w '### Untracked files'; & $w; & $w '```text'; & $w ($untracked.Count ? ($untracked -join "`n") : '(none)'); & $w '```'; & $w
    & $w "### git diff --stat $HeadBefore"; & $w; & $w '```text'; & $w ($diffStat ? $diffStat : '(none)'); & $w '```'; & $w
    & $w 'Uncommitted changes in this diff may predate the session. Credit a change to it only when the handoff describes it.'
    & $w
    $cut = $diff.Length -gt $MaxDiffChars
    & $w "### git diff $HeadBefore$(if ($cut) { " (cut to $MaxDiffChars of $($diff.Length) chars; Read the files for the rest)" })"
    & $w; & $w '```diff'; & $w ($(if ($cut) { $diff.Substring(0, $MaxDiffChars) } else { $diff })); & $w '```'
}
$digestPath = Join-Path $runDir "$RunId-s$Session-review-digest.md"
[IO.File]::WriteAllText($digestPath, $sb.ToString(), [Text.UTF8Encoding]::new($false))
Write-Host "Review digest: $digestPath ($([math]::Round($sb.Length / 1KB)) KB, $(@($checks | Where-Object result -eq 'fail').Count) failed checks)" -ForegroundColor DarkGray

# --- Model call -----------------------------------------------------------------------------------
$review = $null; $callError = $null; $result = $null; $duration = $null
if ($DigestOnly) { $callError = 'skipped (-DigestOnly)' }
else {
    if (-not $ClaudePath) {
        $found = Get-Command claude -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($found) { $ClaudePath = $found.Source }
    }
    if (-not $ClaudePath) {
        $ClaudePath = @("$HOME\.local\bin\claude.exe", "$env:APPDATA\npm\claude.cmd", "$env:LOCALAPPDATA\Programs\claude\claude.exe") |
            Where-Object { Test-Path $_ } | Select-Object -First 1
    }
    if (-not $ClaudePath) { $callError = 'Claude Code CLI not found. Pass -ClaudePath or set $env:CLAUDE_EXE.' }
    else {
        $schema = (Get-Content -LiteralPath $SchemaPath -Raw | ConvertFrom-Json | ConvertTo-Json -Compress -Depth 20)
        $prompt = (Get-Content -LiteralPath $PromptPath -Raw) +
        "`n`n## This session`n`nRun id: $RunId`nSession: $Session`nDigest file: $(& $rel $digestPath)`n`nRead the digest, check what you need, then return the review."
        $cliArgs = @(
            '-p', '--output-format', 'json', '--json-schema', $schema
            '--model', $Model, '--max-budget-usd', "$MaxBudgetUsd"
            '--tools', 'Read,Grep', '--allowedTools', 'Read,Grep'
            '--settings', '{"disableAllHooks":true}', '--strict-mcp-config', '--no-session-persistence'
        )
        $started = Get-Date
        $prevOut = [Console]::OutputEncoding; $prevLoc = Get-Location; $prevTk = $env:TK_DISABLE
        try {
            [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
            Set-Location -LiteralPath $ProjectDir
            $env:TK_DISABLE = '1'
            $global:LASTEXITCODE = 0
            $out = @($prompt | & $ClaudePath @cliArgs 2>&1 | ForEach-Object { "$_" })
            $exit = $LASTEXITCODE
        }
        finally { [Console]::OutputEncoding = $prevOut; Set-Location $prevLoc; $env:TK_DISABLE = $prevTk }
        $duration = [math]::Round(((Get-Date) - $started).TotalSeconds, 1)
        foreach ($line in $out) { try { $o = $line | ConvertFrom-Json -ErrorAction Stop; if ((& $prop $o 'type') -eq 'result') { $result = $o } } catch { } }
        $review = & $prop $result 'structured_output'
        if (-not $review -and $result -and (& $prop $result 'result')) {
            $txt = ($result.result -replace '(?s)^\s*```(?:json)?\s*|\s*```\s*$', '')
            try { $review = $txt | ConvertFrom-Json -ErrorAction Stop } catch { }
        }
        if ($exit -ne 0 -or -not $review -or -not (& $prop $review 'verdict')) {
            $callError = if (-not $result) { "no result event (exit $exit): $(Limit-Text (($out | Select-Object -Last 5) -join ' | ') 400)" }
            elseif (& $prop $result 'is_error') { "result error ($($result.subtype)): $(Limit-Text "$(& $prop $result 'result')" 400)" }
            else { "no structured output (exit $exit, subtype $($result.subtype))" }
            $review = $null
        }
    }
}

foreach ($f in @(if ($review) { & $prop $review 'findings' })) {
    if (-not $f) { continue }
    $findings.Add([ordered]@{ severity = "$(& $prop $f 'severity')"; file = "$(& $prop $f 'file')"; message = "$(& $prop $f 'message')"
            evidence = "$(& $prop $f 'evidence')"; code = "$(& $prop $f 'code')"; claim = "$(& $prop $f 'claim')"
            recommendation = "$(& $prop $f 'recommendation')"; source = 'model'; check = $null })
}
# With no model verdict, derive one from the deterministic findings alone (marked so the report can tell)
$verdict = if ($review) { $review.verdict }
elseif (@($findings | Where-Object severity -eq 'error').Count) { 'drift' }
elseif ($findings.Count) { 'minor-drift' } else { 'aligned' }
$counts = [ordered]@{
    error = @($findings | Where-Object severity -eq 'error').Count
    warning = @($findings | Where-Object severity -eq 'warning').Count
    info = @($findings | Where-Object severity -eq 'info').Count
}

# --- Brief for the next session (deterministic formatting of the review) -----------------------------
$nl = "`n"
$bb = [Text.StringBuilder]::new()
[void]$bb.Append("## Architect review of session $Session$nl$nl")
[void]$bb.Append("- **Verdict:** $verdict$(if ($review) { " - $(Limit-Text $review.headline 200)" } else { ' (from the loop''s own checks; no model review)' })$nl")
$ranked = @($findings | Where-Object { $_.severity -ne 'info' } | Sort-Object @{ e = { if ($_.severity -eq 'error') { 0 } else { 1 } } })
foreach ($f in ($ranked | Select-Object -First 5)) {
    [void]$bb.Append("- **$($f.severity) $($f.code):** $(Limit-Text $f.message 160) Fix: $(Limit-Text $f.recommendation 160)$nl")
}
if ($ranked.Count -gt 5) { [void]$bb.Append("- ... $($ranked.Count - 5) more in the review log$nl") }
if ($review -and $review.briefNote) { [void]$bb.Append("- **Note:** $(Limit-Text $review.briefNote 600)$nl") }
$briefText = $bb.ToString()
if ($briefText.Length -gt $BriefMaxChars) { $briefText = $briefText.Substring(0, $BriefMaxChars - 24) + "$nl[review brief truncated]$nl" }
$briefPath = Join-Path $runDir "$RunId-s$Session-review-brief.md"
[IO.File]::WriteAllText($briefPath, $briefText, [Text.UTF8Encoding]::new($false))

# --- Log line and ledger --------------------------------------------------------------------------
$entry = [ordered]@{
    ts = (Get-Date).ToString('o'); type = 'review'; runId = $RunId; session = $Session
    contract = 'architect_review.v1'; model = $(if ($DigestOnly) { $null } else { $Model })
    costUsd = & $prop $result 'total_cost_usd'; durationSec = $duration
    headBefore = $baseShort; headAfter = $headNow
    verdict = $verdict; verdictSource = $(if ($review) { 'model' } else { 'checks' })
    headline = & $prop $review 'headline'; itemWorked = & $prop $review 'itemWorked'
    nextItemCheck = & $prop $review 'nextItemCheck'
    counts = $counts; checks = @($checks); findings = @($findings)
    roadmapSuggestions = @(& $prop $review 'roadmapSuggestions')
    briefNote = & $prop $review 'briefNote'; brief = $briefPath; digest = $digestPath
    error = $callError
}
New-Item -ItemType Directory -Force -Path (Split-Path $LogPath -Parent) | Out-Null
Add-Content -LiteralPath $LogPath -Value ($entry | ConvertTo-Json -Compress -Depth 10) -Encoding utf8

$project = Split-Path $ProjectDir -Leaf
$ledgerLines = @(foreach ($f in $findings) {
        [ordered]@{ ts = $entry.ts; project = $project; projectDir = $ProjectDir; runId = $RunId; session = $Session
            code = $f.code; severity = $f.severity; source = $f.source; check = $f.check
            item = $(if ($entry.itemWorked) { $entry.itemWorked } elseif ($prev) { $prev.label } else { '' })
            message = $f.message; file = $f.file } | ConvertTo-Json -Compress -Depth 4
    })
foreach ($lp in @($LedgerPath, $GlobalLedgerPath) | Where-Object { $_ }) {
    if (-not $ledgerLines.Count) { continue }
    New-Item -ItemType Directory -Force -Path (Split-Path $lp -Parent) | Out-Null
    Add-Content -LiteralPath $lp -Value $ledgerLines -Encoding utf8
}

$tone = switch ($verdict) { 'aligned' { 'Green' } 'minor-drift' { 'Yellow' } default { 'Red' } }
Write-Host ("Architect review s{0} [{1}] {2} error, {3} warning, {4} info{5}" -f $Session, $verdict, $counts.error, $counts.warning, $counts.info,
    $(if ($callError) { " - model: $callError" } else { '' })) -ForegroundColor $tone
[pscustomobject]@{ verdict = $verdict; verdictSource = $entry.verdictSource; counts = $counts; findings = @($findings)
    brief = $briefText; briefPath = $briefPath; digest = $digestPath; error = $callError; costUsd = $entry.costUsd }
