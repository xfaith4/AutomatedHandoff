#requires -Version 7.0
[CmdletBinding()]
param(
    [ValidatePattern('^[A-Za-z]$')][string]$DriveLetter = $env:SystemDrive.TrimEnd(':'),
    [ValidateRange(1,32)][int]$Workers = 3,
    [ValidateRange(2,128)][int]$WorkerMemoryGiB = 4,
    [ValidateRange(1,32)][int]$WorkerCpu = 2,
    [ValidateRange(1,1024)][int]$ChildGiB = 32,
    [ValidateRange(0,2048)][int]$BaseGiB = 64,
    [ValidateRange(2,256)][int]$ReserveMemoryGiB = 8,
    [ValidateRange(1,64)][int]$ReserveCpu = 2,
    [ValidateRange(10,2048)][int]$ReserveDiskGiB = 40
)
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'Run on the Windows Hyper-V host.' }
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$system = Get-CimInstance Win32_ComputerSystem
$os = Get-CimInstance Win32_OperatingSystem
$disk = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='$($DriveLetter):'"
if (-not $disk -or $disk.DriveType -ne 3) { throw 'Choose a local fixed drive letter.' }
$service = Get-Service -Name vmms -ErrorAction SilentlyContinue
$issues = @()
if (-not $system.HypervisorPresent) { $issues += 'hypervisor-unavailable' }
if (-not $service -or $service.Status -ne 'Running') { $issues += 'vmms-unavailable' }
$usedCpu = 0
if (-not $issues.Count) {
    try {
        Import-Module Hyper-V -ErrorAction Stop
        $null = Get-VMHost -ErrorAction Stop
        $active = @(Get-VM -ErrorAction Stop | Where-Object { $_.State -notin 'Off','Saved' })
        foreach ($vm in $active) { $usedCpu += [int]$vm.ProcessorCount }
    } catch {
        $issues += 'hyperv-inventory-failed'
        Write-Warning 'Check the Hyper-V PowerShell module and local Hyper-V management permissions.'
    }
}
$inventory = @{
    issues = $issues
    drive = $DriveLetter.ToUpperInvariant()
    freeMemoryGiB = [math]::Floor($os.FreePhysicalMemory * 1KB / 1GB)
    freeDiskGiB = [math]::Floor($disk.FreeSpace / 1GB)
    logicalCpu = [int]$system.NumberOfLogicalProcessors
    assignedCpu = $usedCpu
    requested = $Workers
    memory = $WorkerMemoryGiB
    cpu = $WorkerCpu
    child = $ChildGiB
    base = $BaseGiB
    reserveMemory = $ReserveMemoryGiB
    reserveCpu = $ReserveCpu
    reserveDisk = $ReserveDiskGiB
}
$inventory | ConvertTo-Json -Compress | & $node (Join-Path $PSScriptRoot 'hyperv-capacity.mjs')
if ($LASTEXITCODE -ne 0) { throw 'Capacity calculation failed.' }
