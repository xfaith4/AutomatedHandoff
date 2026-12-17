#Requires -Version 7
# Stand-in for claude.exe in the Architect reviewer's -p call. Records its arguments and stdin prompt to
# $env:FAKE_REVIEW_RECORD, then answers by $env:FAKE_REVIEW_MODE:
#   ok (default) -> a success result whose structured_output is the JSON in the file $env:FAKE_REVIEW_OUTPUT
#   text         -> the same JSON, but only as fenced text in `result` (the fallback path)
#   error        -> an error result (is_error, subtype error_max_budget_usd)
#   crash        -> no output, exit 1
$ErrorActionPreference = 'Stop'
$stdin = @($input) -join "`n"
if ($env:FAKE_REVIEW_RECORD) {
    @{ args = @($args); prompt = $stdin; cwd = (Get-Location).Path; tk = $env:TK_DISABLE } |
        ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $env:FAKE_REVIEW_RECORD -Encoding utf8
}
$mode = if ($env:FAKE_REVIEW_MODE) { $env:FAKE_REVIEW_MODE } else { 'ok' }
if ($mode -eq 'crash') { exit 1 }
$so = if ($env:FAKE_REVIEW_OUTPUT) { Get-Content -LiteralPath $env:FAKE_REVIEW_OUTPUT -Raw | ConvertFrom-Json } else { $null }
$r = [ordered]@{ type = 'result'; subtype = 'success'; is_error = $false; num_turns = 3; total_cost_usd = 0.04; result = '' }
switch ($mode) {
    'ok' { $r.structured_output = $so; $r.result = 'done' }
    'text' { $r.result = "``````json`n$($so | ConvertTo-Json -Depth 10)`n``````" }
    'error' { $r.subtype = 'error_max_budget_usd'; $r.is_error = $true; $r.result = 'budget exceeded' }
}
$r | ConvertTo-Json -Compress -Depth 12
