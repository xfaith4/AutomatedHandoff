#requires -Version 7.0
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'Run this adapter test on Windows with PowerShell 7.' }
$adapter = Join-Path $PSScriptRoot 'Invoke-LocalWorker.ps1'
$passed = [System.Collections.Generic.List[string]]::new()

function Assert-WorkerResult([bool]$Condition, [string]$Name) {
    if (-not $Condition) { throw "Failed: $Name" }
    $passed.Add($Name)
}

function Assert-WorkerDenied([string]$Name, [scriptblock]$Operation) {
    $denied = $false
    try {
        $null = & $Operation 2>$null
    } catch {
        if ($_.Exception.Message -notin @(
            'Local worker rejected or failed the operation.',
            'Missing directory or reparse point.'
        )) { throw }
        $denied = $true
    }
    Assert-WorkerResult $denied $Name
}

# No operator-supplied paths or persistent worker state.
$base = Join-Path ([IO.Path]::GetTempPath()) ('lew-' + [guid]::NewGuid().ToString('N'))
$root = Join-Path $base 'target space'
$audit = Join-Path $base 'audit'
$link = Join-Path $root 'linked'
$null = New-Item -ItemType Directory -Path $base
try {
    foreach ($folder in @($root,$audit,(Join-Path $root 'one'),(Join-Path $root 'two'),(Join-Path $root 'one\deep'))) {
        $null = New-Item -ItemType Directory -Path $folder
    }
    $canary = Join-Path $root 'one\deep\canary.txt'
    Set-Content -LiteralPath $canary -Value 'unchanged' -NoNewline
    Set-Content -LiteralPath (Join-Path $root 'ignored.txt') -Value 'file'
    $null = New-Item -ItemType Junction -Path $link -Target $audit
    $request = & $adapter -Action Request -Scope fixture
    $localArgs = @{ Scope='fixture'; RequestJson=$request; Root=$root }
    $preview = & $adapter -Action Preview @localArgs | ConvertFrom-Json
    Assert-WorkerResult ($preview.request.worker -eq [Net.Dns]::GetHostName()) 'local identity'
    Assert-WorkerResult (@(Get-ChildItem -LiteralPath $audit -Force).Count -eq 0) 'preview writes nothing to audit'
    $approved = @{ ApprovedDigest=$preview.digest; AuditDirectory=$audit }

    Assert-WorkerDenied 'junction scope' {
        & $adapter -Action Preview -Scope fixture -RequestJson $request -Root $link
    }
    Assert-WorkerDenied 'changed root' {
        & $adapter -Action Run -Scope fixture -RequestJson $request -Root (Join-Path $root 'one') @approved
    }
    Assert-WorkerDenied 'internal audit' {
        & $adapter -Action Run @localArgs -AuditDirectory $root -ApprovedDigest $preview.digest
    }
    $expired = $request | ConvertFrom-Json
    $expired.issuedAt = 1
    $expired.expiresAt = 2
    Assert-WorkerDenied 'expired request' {
        & $adapter -Action Preview -Scope fixture -RequestJson ($expired | ConvertTo-Json -Compress) -Root $root
    }
    Assert-WorkerResult (@(Get-ChildItem -LiteralPath $audit -Force).Count -eq 0) 'denials precede claim'
    $result = & $adapter -Action Run @localArgs @approved | ConvertFrom-Json
    Assert-WorkerResult (($result.names -join ',') -ceq 'one,two') 'only immediate real directories'
    Assert-WorkerDenied 'replay' { & $adapter -Action Run @localArgs @approved }
    Assert-WorkerResult ((Get-Content -LiteralPath $canary -Raw) -ceq 'unchanged') 'canary intact'
    $receipt = Get-Content -LiteralPath (Join-Path $audit "$($result.id).result.json") -Raw | ConvertFrom-Json
    Assert-WorkerResult ($receipt.evidenceHash -eq $result.evidenceHash -and
        $receipt.PSObject.Properties.Name -notcontains 'names') 'receipt matches and omits names'
} finally {
    # Unlink the junction before recursive cleanup. Never follow it.
    if ([IO.Directory]::Exists($link)) { [IO.Directory]::Delete($link) }
    Remove-Item -LiteralPath $base -Recurse -Force
}
[pscustomobject]@{
    status = 'passed'
    adapter = 'PowerShell'
    checks = $passed.ToArray()
    count = $passed.Count
    cleaned = -not (Test-Path -LiteralPath $base)
    remoteIntake = $false
} | ConvertTo-Json -Depth 3
