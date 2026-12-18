# Local Execution Worker · offline pilot

The foreman proposes an operation. The local operator chooses the directory, reviews the request and decides whether to run it. The worker performs one fixed operation. No service, queue, remote access, model, repository script execution or Hyper-V guest is involved. Keep the existing launcher installed as-is.

## TheShire smoke test

Run in a trusted updated AutomatedHandoff checkout with PowerShell 7 and Node 22+. Use a normal local user and a trusted, stable directory. Verify the hostname shown is the intended machine. No audit directory is created during preview.

```powershell
$worker = '.\tests\workforce\Invoke-LocalWorker.ps1'
$root = 'F:\Development\20_Staging'
$request = & $worker -Action Request -Scope staging
$local = @{ Scope = 'staging'; RequestJson = $request; Root = $root }
$preview = & $worker -Action Preview @local | ConvertFrom-Json
$preview.request | Format-List
$preview.root
```

Only after checking the operation, scope, host and resolved root, run the following in the same session. The target is read-only. The audit directory is a separate local write. Keep it private, persistent and outside the target.

```powershell
$audit = Join-Path $env:LOCALAPPDATA 'AutomatedHandoff\LocalAudit'
New-Item -ItemType Directory -Force -Path $audit | Out-Null
$result = & $worker -Action Run @local -AuditDirectory $audit -ApprovedDigest $preview.digest | ConvertFrom-Json
$result.names
$result | Select-Object worker, id, count, evidenceHash, status
```

## Protocol v1 and limits

Request fields are version, UUID v4 id, worker hostname, operation list-immediate-directories, logical scope, issuedAt and expiresAt in UTC epoch milliseconds. Maximum lifetime is 15 minutes. The request accepts no script, path, URL or command. Use the original JSON for both steps. The digest binds that text to the local path. It is a change detector, not authentication. Never accept a digest supplied by a remote sender.

The local result includes sorted names. Keep these private. The exclusive claim and result files record metadata and hashes only. A repeated ID in the same audit directory fails even after interruption. Inspect the claim before making a fresh request. Changing or deleting the directory defeats this local replay check. Limits are 4 KiB input, 10,000 entries and 500 returned names. A failed scan returns no partial listing.

Use only locally generated requests on trusted paths. This is not a sandbox or a durable authorization service. The PowerShell entry checks fixed drives and directory reparse points. Directory substitution during inspection is outside the pilot threat model. No background polling or automatic publication. Before remote use require independent local scope policy, authenticated issuers, trusted code, durable replay controls and explicit evidence release rules.

Offline tests: `node --test tests/workforce/local-worker.test.mjs`. The PowerShell adapter requires a separate Windows smoke test.
