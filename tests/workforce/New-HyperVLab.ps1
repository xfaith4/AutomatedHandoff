#requires -Version 7.0
[CmdletBinding(SupportsShouldProcess, ConfirmImpact='High')]
param(
    [Parameter(Mandatory)][string]$ParentPath,
    [Parameter(Mandatory)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$ExpectedSha256,
    [Parameter(Mandatory)][string]$LabRoot,
    [switch]$Create
)
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'Requires a Windows Hyper-V host.' }
Set-StrictMode -Version Latest
Import-Module Hyper-V
$parent = Get-Item -LiteralPath $ParentPath
$root = Get-Item -LiteralPath $LabRoot
if ($parent.PSIsContainer -or $parent.Extension -ne '.vhdx' -or -not $root.PSIsContainer) {
    throw 'Choose an existing VHDX and a separate existing lab directory.'
}
foreach ($item in @($root,$parent,$parent.Directory)) {
    if ($item.FullName -notmatch '^[A-Za-z]:\\' -or $item.FullName -match '[\[\]*?]') {
        throw 'Use local filesystem paths without wildcards.'
    }
    for ($entry = $item; $null -ne $entry; $entry = $entry.Parent) {
        if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'No linked paths.' }
        if ($entry -is [IO.FileInfo]) { break }
    }
}
if ($root.Parent -eq $null -or $parent.FullName.StartsWith($root.FullName.TrimEnd('\') + '\',[StringComparison]::OrdinalIgnoreCase)) {
    throw 'Keep the parent image outside the dedicated lab directory.'
}
$vhd = Get-VHD -Path $parent.FullName
$drive = $root.FullName.Substring(0,1).ToUpperInvariant()
$childGiB = [int][math]::Ceiling($vhd.Size / 1GB)
$hostReport = & "$PSScriptRoot\Get-HyperVReadiness.ps1" -DriveLetter $drive -Workers 1 -BaseGiB 0 -ChildGiB $childGiB | ConvertFrom-Json
$inputData = @{
    inventory = $hostReport.inventory
    drive = $drive
    expectedHash = $ExpectedSha256
    parent = @{
        format = [string]$vhd.VhdFormat
        type = [string]$vhd.VhdType
        attached = $vhd.Attached
        readOnly = $parent.IsReadOnly
        hasParent = [bool]$vhd.ParentPath
        size = $vhd.Size
        hash = (Get-FileHash -LiteralPath $parent.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    }
}
$raw = $inputData | ConvertTo-Json -Depth 5 -Compress | & node.exe "$PSScriptRoot\hyperv-preflight.mjs"
if ($LASTEXITCODE -ne 0) { throw 'Preflight rejected. No VM created.' }
$plan = $raw | ConvertFrom-Json
$name = 'AH-' + [guid]::NewGuid().ToString('N')
$path = Join-Path $root.FullName $name
$child = Join-Path $path 'worker.vhdx'
if (-not $Create -or -not $PSCmdlet.ShouldProcess($path, 'Create one stopped Hyper-V lab VM and child disk')) {
    return [pscustomobject]@{ Mode='Preview'; Root=$root.FullName; Plan=$plan }
}
$null = New-Item -Path $path -ItemType Directory
$journal = Join-Path $path 'lab.jsonl'
$vm = $null
function Write-LabRecord([string]$Phase) {
    $id = if ($null -ne $vm) { $vm.Id }
    $record = [ordered]@{ phase=$Phase; name=$name; vmId=$id; child=$child; plan=$plan; utc=[datetime]::UtcNow }
    $record | ConvertTo-Json -Compress -Depth 5 | Add-Content -LiteralPath $journal -Encoding utf8
}
try {
    Write-LabRecord 'reserved'
    if (-not (Get-Item -LiteralPath $parent.FullName).IsReadOnly -or
        (Get-VHD -Path $parent.FullName).Attached -or
        (Get-FileHash -LiteralPath $parent.FullName -Algorithm SHA256).Hash -ne $ExpectedSha256) {
        throw 'Parent image changed after preview.'
    }
    $vm = New-VM -Name $name -Path $path -Generation 2 -NoVHD -MemoryStartupBytes ($plan.memoryGiB * 1GB)
    Write-LabRecord 'created'
    Set-VM -VM $vm -AutomaticStartAction Nothing -AutomaticCheckpointsEnabled $false -ProcessorCount $plan.cpu
    foreach ($adapter in @(Get-VMNetworkAdapter -VM $vm)) {
        Remove-VMNetworkAdapter -VMNetworkAdapter $adapter -Confirm:$false
    }
    if (@(Get-VMNetworkAdapter -VM $vm).Count) { throw 'Adapter removal failed.' }
    $null = New-VHD -Path $child -ParentPath $parent.FullName -Differencing
    Write-LabRecord 'disk-created'
    Add-VMHardDiskDrive -VM $vm -Path $child
    $current = Get-VM -Id $vm.Id
    $disks = @(Get-VMHardDiskDrive -VM $current)
    if ($current.State -ne 'Off' -or $current.Generation -ne 2 -or $current.AutomaticStartAction -ne 'Nothing' -or
        $current.AutomaticCheckpointsEnabled -or @(Get-VMNetworkAdapter -VM $current).Count -or
        $disks.Count -ne 1 -or $disks[0].Path -ne $child -or (Get-VHD -Path $child).ParentPath -ne $parent.FullName) {
        throw 'Stopped VM verification failed.'
    }
    Write-LabRecord 'verified-off'
    [pscustomobject]@{ Mode='VerifiedOff'; VMId=$vm.Id; Journal=$journal; Plan=$plan }
} catch {
    Write-Warning "Incomplete lab. Inspect $path before retrying. No automatic deletion."
    throw
}
