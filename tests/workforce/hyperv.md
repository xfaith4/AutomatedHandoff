# Hyper-V worker laboratory

Hyper-V is the selected Windows worker provider. The earlier Windows Sandbox probe is retired. No Sandbox, Containers, additional switch, or launcher reinstall is required.

## HV1 · Read-only assessment

From the updated repository in PowerShell 7 with Node on PATH and permission to query local Hyper-V:

```powershell
$report = .\tests\workforce\Get-HyperVReadiness.ps1 | ConvertFrom-Json
$report | ConvertTo-Json -Depth 5
```

The default volume is the system drive. To assess a different fixed volume, pass its letter, for example `-DriveLetter F`. Select the intended storage volume explicitly before provisioning. Check SSD placement, guest licensing and actual free space independently. No VM, switch, disk or feature is created or modified. The collector emits counts and limits, omitting VM names, addresses and identifiers. A blocked report or failed command requires investigation. Verify the Hyper-V PowerShell module and local management permissions.

The starting scenario requests three workers with two vCPUs, 4 GiB RAM and a 32 GiB child disk growth allowance each. It reserves two logical processors, 8 GiB of currently free memory and 40 GiB of free space for the host, plus 64 GiB for a new base image. Adjust with Workers, WorkerCpu, WorkerMemoryGiB, ChildGiB, ReserveCpu, ReserveMemoryGiB, ReserveDiskGiB and BaseGiB. Set BaseGiB to zero only when its storage is already accounted for. Each resource limit rounds down. CPU subtracts assigned vCPUs for VMs other than Off or Saved. Free memory already reflects running guests. A disk allowance is not a quota. Measure actual base size, growth, paging, VM state overhead and load before scaling. No estimate authorizes execution.

Test arithmetic without Hyper-V using `node --test tests/workforce/hyperv-capacity.test.mjs`.

## Planned workflow · no live worker commands yet

1. Prepare a licensed, patched Generation 2 Windows guest with approved offline tools and a nonprivileged task identity. Shut down, remove credentials, verify the parent image hash and protect the parent against changes. Keep AI authentication on the host.
2. Create a uniquely identified VM and differencing child VHDX per assignment. Record the VM ID and child location before boot. Require zero virtual network adapters, no shared host drives or clipboard, no repository remote and no inherited host secrets.
3. Use [PowerShell Direct](https://learn.microsoft.com/en-us/windows-server/virtualization/hyper-v/powershell-direct) from the host for fixed operations with separate guest management credentials. Copy only approved inputs. Never evaluate model-generated commands on the host. Treat returned files as untrusted and validate path, type, size and hash before review.
4. Rehearse one synthetic job, then two concurrent guests. Prove sibling and host canaries remain unchanged, external access and deployment are denied, and interruption recovery removes only owned resources. Require fresh integrity and capacity checks before each run.

Reference: [New-VHD differencing disks](https://learn.microsoft.com/en-us/powershell/module/hyper-v/new-vhd). Guest isolation, credential handling and recovery require live verification before WF5B can close.
