#requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('Request','Preview','Run')][string]$Action,
    [Parameter(Mandatory)][ValidatePattern('^[A-Za-z0-9_-]{1,64}$')][string]$Scope,
    [string]$RequestJson,
    [string]$Root,
    [string]$AuditDirectory,
    [string]$ApprovedDigest
)
$ErrorActionPreference = 'Stop'
# Normalize nonzero exits even when the caller enables native command exceptions.
$PSNativeCommandUseErrorActionPreference = $false
if (-not $IsWindows) { throw 'Use a local Windows host.' }
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$scriptPath = Join-Path $PSScriptRoot 'local-worker.mjs'
function Assert-LocalWorkerDirectory([string]$Path) {
    if ($Path -notmatch '^[a-zA-Z]:\\' -or $Path -match '[:].*[:]' -or $Path -match '(^|[\\/])\.\.([\\/]|$)') {
        throw 'Specify an absolute local drive path.'
    }
    $drive = [System.IO.DriveInfo]::new($Path.Substring(0,1))
    if ($drive.DriveType -ne 'Fixed') { throw 'Only fixed drives are supported.' }
    $dir = [System.IO.DirectoryInfo]::new($Path)
    while ($null -ne $dir) {
        if (-not $dir.Exists -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'Missing directory or reparse point.'
        }
        $dir = $dir.Parent
    }
}
if ($Action -eq 'Request') {
    $raw = & $node $scriptPath request $Scope
} else {
    Assert-LocalWorkerDirectory $Root
    if (-not $RequestJson) { throw 'Supply the original request JSON.' }
    if ($Action -eq 'Preview') {
        $raw = $RequestJson | & $node $scriptPath preview $Scope $Root
    } else {
        Assert-LocalWorkerDirectory $AuditDirectory
        if ($ApprovedDigest -notmatch '^[0-9a-f]{64}$') { throw 'Review the preview before approving.' }
        $raw = $RequestJson | & $node $scriptPath run $Scope $Root $AuditDirectory $ApprovedDigest
    }
}
if ($LASTEXITCODE -ne 0) { throw 'Local worker rejected or failed the operation.' }
$raw
