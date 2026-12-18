# WF5A · Rehearse disposable workspaces

From AutomatedHandoff with Node 22+ and Git 2.56, try the disposable fixture first. It generates synthetic inputs and local approval records without using a live project or provider.

```powershell
node --test tests/workforce/approved-plan.test.mjs
```

For a trusted project with an existing [approved plan](approval.md) and [limits policy](readiness.md), reuse the PowerShell variables from those steps. Pass the checkout root. Use a private temporary directory outside the checkout. Inspect the approved files for sensitive content first.

```powershell
$raw = node "$w/laboratory.mjs" @inputs $trustedHash $policy
if ($LASTEXITCODE) { throw 'Rehearsal failed' }
$lab = $raw | ConvertFrom-Json
$lab | Select-Object mode, base, planId, cleaned, dispatchAllowed
$lab.jobs | Format-Table
```

The CLI rebuilds readiness and the approved plan. A blocked plan or stale receipt stops before workspace creation. Each assignment including integration receives its own numbered directory under a fresh handoff-lab- temporary root. The source directory contains only the approved regular script blobs read by object ID at the pinned commit. The state directory holds job metadata and synthetic sample records. These are generic placeholders, not application data. The rehearsal verifies file bytes and returns a local summary after cleanup. It provisions all assignments for inspection without executing waves.

No checkout metadata, remotes, untracked files, working edits, dependency trees or project scripts are needed in the workspace. Supported files are JS, TS and PowerShell source or tests up to 256 KiB. Links, hidden paths, unsupported formats and selected sensitive filenames fail closed. Source files can still contain secrets. These partial snapshots are unsuitable for building a complete application.

The process removes only its own fresh root on normal return or caught failure. Forced termination, power loss or filesystem errors may leave private files behind. Inspect orphaned directories individually before removal. No automatic stale-lease recovery is implemented. A clean result does not establish OS isolation. The internal test observer runs with host permissions. Do not attach agents or untrusted callbacks. Credential, network and filesystem enforcement remain WF5B. No Firebase, UAT, deployment, model or installer operations occur.
