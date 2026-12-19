# Local Execution Worker · offline pilot

The foreman proposes an operation. The local operator chooses the directory, reviews the request and decides whether to run it. The worker performs one fixed operation. No service, queue, remote access, model, repository script execution or Hyper-V guest is involved. Keep the existing launcher installed as-is.

## Windows acceptance test first

The required [Windows verification](https://github.com/xfaith4/AutomatedHandoff/actions/runs/50461663369) runs the node suite, including the adapter acceptance fixture. A hosted Windows runner with PowerShell 7, Node 22+ and a temporary volume supporting junctions is sufficient. To run just the adapter fixture on any matching disposable worker:

```powershell
pwsh -NoProfile -NonInteractive -File .\tests\workforce\Test-LocalWorker.ps1
```

Expect JSON with status passed, count 11, cleaned true and remoteIntake false. The script creates a unique synthetic directory tree and audit store under the current temp directory, calls the actual adapter and removes the fixture. It never needs your staging path or permanent audit history. It checks identity, preview, junction rejection, root changes, audit separation, expiry, claim order, listing scope, replay, canary integrity and receipt metadata. An error or skipped test is not Windows acceptance. Passing this fixture does not authorize remote intake or validate a particular deployment host.

The Node suite invokes this script automatically on Windows and skips it elsewhere. Its separate CLI tests race two processes for one claim and exercise an oversized listing. Run from a trusted checkout with a normal local account. No installation or elevated session is required by the test. On a failed cleanup inspect only the reported temporary fixture before removing it.

## Optional operator smoke test (not required for repository acceptance)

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

Offline tests: `node --test tests/workforce/local-worker.test.mjs`. The real staging directory smoke test remains separate.

## LEW3 · Offline authorization rehearsal

Run `node --test tests/workforce/local-authorization.test.mjs` from the checkout root. The test creates short-lived Ed25519 keys in memory. No persistent keys, transport, directory operation or real approval is involved.

The proposed trust policy is host-controlled. It binds one worker, scope and absolute local directory to two distinct trusted public keys. The issuer signs the fixed request tuple. After verifying that signature, the owner reviews the operation and local mapping independently. The second signature covers the issuer signature, request digest, key pair, worker, scope, root and status-only release rule. Expiry and cancellation are checked again. Never accept a policy, trusted keys or cancellation list from the request sender.

A verified result still has dispatch disabled. The projection includes only protocol version, ID and status. The reconciliation helper evaluates supplied records in memory. Missing, conflicting or mismatched evidence requires owner review. No case permits automatic retry. Retain the original audit files.

These functions are separate from the manual adapter. They do not authenticate existing audit files or prove who controls a key. Before remote intake, require protected enrollment, independent key custody and revocation, runtime host and directory checks, binding of the verified envelope to persistent claims and results, crash recovery, and independent release approval. Do not use the projection as proof of execution. LEW2 covers synthetic Windows adapter acceptance only; validate the actual deployment host before remote use.

## LEW3 · Offline enrollment record

Run `node --test tests/workforce/enrollment.test.mjs` first. Disposable tests require no existing keys. The pilot stores one local registration per state directory. It generates a random worker ID, pins two distinct Ed25519 public keys and binds them to the current hostname, scope and normalized absolute directory. No service starts. This is separate from the manual adapter.

Use only trusted local fixed paths, outside repositories, backups shared with other users and synced folders for enrollment state. Prepare an empty owner-only state directory and two independently controlled public keys. Windows users must check NTFS permissions separately. The creation mode is not a Windows ACL. Supply absolute paths to public SPKI PEM files. Never supply a private key. Compare the SHA-256 fingerprints of DER SPKI bytes with each key holder through a trusted channel.

```powershell
$tool = '.\tests\workforce\enrollment.mjs'
$state = Join-Path $env:LOCALAPPDATA 'AutomatedHandoff\Enrollment'
$settings = @($state, 'F:\Development\20_Staging', 'staging',
    "$HOME\Keys\issuer-public.pem", "$HOME\Keys\owner-public.pem")
$preview = node $tool preview @settings | ConvertFrom-Json
if ($LASTEXITCODE) { throw 'Preview failed' }
$preview | Format-List
```

Only after independently checking the paths, key roles, host and fingerprints, save once. Keep the receipt separately in trusted storage.

```powershell
$saved = node $tool save @settings $preview.previewDigest | ConvertFrom-Json
if ($LASTEXITCODE) { throw 'Enrollment failed' }
$saved | Format-List workerId, receipt
node $tool verify $state $saved.receipt
```

Verification uses the saved public keys and original receipt. It does not reread key files, check revocation or prove possession of a private key. A hostname and UUID are labels, not hardware attestation. The local receipt is a change detector. Missing or damaged state requires owner investigation. Never overwrite the existing record or use the preview digest as a signature. The policy remains disabled. The offline signed handoff and policy lifecycle below exercise rotation and runtime binding. Authenticated host identity, independent key custody and remote intake remain outstanding.

## LEW3 · Signed one-request integration rehearsal

Run `node --test tests/workforce/local-handoff.test.mjs` in a trusted checkout. The fixture creates disposable directories, public enrollment records and two temporary in-memory key pairs. It needs no account, service or permanent keys. The only operation is listing immediate directory names in the synthetic target. The test removes its temporary tree afterward.

The local-handoff module has no CLI or transport. For a trusted local caller, previewOnce verifies the independently pinned receipt, host, logical scope and issuer signature. Review the resolved root and request before signing. The local-once approval binds the enrollment receipt, worker UUID, exact request preview and verified issuer context. runOnce repeats verification, requires the distinct owner's one-request signature and uses the enrollment directory for the exclusive claim. Reuse the same protected state. The ordinary rehearsal signature cannot authorize this path.

The local-once path is separate from standing authorization. It allows exactly the individually signed operation while the persisted policy remains disabled for unattended activity. It is not a global revocation mechanism. No real credentials or signing workflow are supplied. An audit digest links the claim and terminal record. Mismatches require review. A digest is not a signed receipt. Protect the audit directory and do not treat local files as independent proof. Only version, request ID and status leave the function on success.

Keep this offline. The existing manual adapter remains separate. Before remote use, address persistent cancellation, rotation, protected signing, Windows path and ACL validation, crash recovery, authenticated evidence and deployment-host acceptance.

## LEW3 · Signed policy lifecycle

Run `node --test tests/workforce/local-handoff.test.mjs` with disposable keys. This is an offline module experiment. No new command, remote receiver, key vault or live signing workflow is installed.

A trusted local caller supplies the protected state directory and the latest receipt retained independently. Inspect the proposed change and use policyBytes to obtain the exact bytes for the current owner to sign. updatePolicy accepts the change and detached hex Ed25519 signature, rechecks the chain under a lock, then writes an exclusive numbered policy file. Preserve its returned receipt separately before proceeding. Each revision invalidates all outstanding local-once approvals, including those for unrelated requests. Fresh approvals remain subject to existing replay claims.

| Action | Fields beyond action | Effect |
| --- | --- | --- |
| cancel | id (request UUID) | Deny future signed handoffs for this ID |
| rotate | role (issuer or owner), publicKey (new SPKI PEM) | Replace one key. The current owner signs. Previously used keys are rejected. |
| revoke | None | Permanently retire this signed enrollment. No further policy changes are accepted. |

Verify possession of replacement keys independently before rotating. Loss or compromise of the owner key requires out-of-band recovery. No automatic recovery or reactivation exists. The local-operation.lock file excludes overlapping signed runs and updates. A busy operation rejects the update. Retry only after checking whether the operation already finished. Cancellation never interrupts an active operation. Interrupted writes or stale locks require manual review. Preserve records and check process identity and the independent receipt before recovery.

Protect the entire state directory and keep the newest receipt outside it. A local attacker able to roll back both the files and trusted receipt can restore earlier state. These controls cover the signed path only. They do not disable the independent manual adapter, remove operating system permissions or authorize remote intake.

## LEW4 preparation · synthetic queue simulation

Run from the repository root with Node 22+. No credentials, installation, approval files or network connection are needed.

```powershell
node --test tests/workforce/queue-simulation.test.mjs
$queue = node tests/workforce/queue-simulation.mjs | ConvertFrom-Json
$queue.counts
$queue.items | Format-Table
```

The fixed example models a single simulated worker. Expect one owner-review, one expired, one completed and one duplicate ignored. The clock is synthetic. Online refers only to the simulated connection. These records are not evidence of live work.

Replay accepts up to 10,000 ordered events and an explicit millisecond clock. Each event has a UUID eventId, at and type. Online and offline events describe the link. Request, claim, cancel and result events add the job UUID id. Requests add expiresAt (up to 15 minutes from at). Results add only status completed or failed. Unknown fields are rejected. Preserve the original event ID and timestamp on redelivery. Reusing an event ID with different content or delivering new events out of order fails the simulation.

Queued jobs survive a disconnect until expiration. Once claimed, a disconnect, timeout or cancellation leaves the outcome uncertain. Route it to owner-review and never automatically repeat it. Late results cannot clear that hold. Conflicting terminal results require review. The summary exposes only synthetic identifiers, timing, counters and statuses.

No GitHub polling, persistent ledger, identity verification, evidence publication, background service or execution occurs here. This is a standalone behavioral test. Keep live transport gated on deployment-host acceptance, protected keys, authenticated delivery, durable replay and owner-approved evidence release.

## LEW4 · Restart rehearsal

Run `node --test tests/workforce/queue-store.test.mjs` for disposable tests. To inspect the three stages yourself, use a trusted local volume supporting hard links, such as NTFS. The following commands use separate Node processes and leave the synthetic journal under your temp folder.

```powershell
$tool = 'tests/workforce/queue-store.mjs'
$dir = Join-Path $env:TEMP ('queue-' + [guid]::NewGuid().ToString('N'))
$a = node $tool start $dir | ConvertFrom-Json
if ($LASTEXITCODE) { throw 'Start failed' }
$a.snapshot.items | Format-Table
$b = node $tool recover $dir $a.receipt | ConvertFrom-Json
if ($LASTEXITCODE) { throw 'Recovery failed' }
$b.snapshot.items | Format-Table
$c = node $tool finish $dir $b.receipt | ConvertFrom-Json
if ($LASTEXITCODE) { throw 'Finish failed' }
node $tool inspect $dir $c.receipt
```

Start creates a new directory and saves the first four events. Recover records the loss of connection and changes the interrupted claim to owner-review. Finish exercises redelivery and reconnect. Expect one duplicate, one expired request, one owner-review and one completed result. Inspect is read-only. It returns the last committed snapshot, not a live connection indicator.

Keep the latest receipt independently if closing PowerShell. Each numbered batch references the preceding digest. A flushed temporary file is published by hard link without overwriting an existing batch. Partial pending files are ignored and left intact. Missing or damaged records, stale receipts and unsupported hard links stop progression. If a process dies after publication but before returning a receipt, preserve the directory for inspection and use a new directory for another rehearsal. Do not promote a pending file. Hashes do not authenticate authors or prevent rollback of both journal and receipt. This fixture does not guarantee power-loss durability.

Only the fixed simulation can be replayed. No transport, GitHub credentials, remote execution, automatic retry or live worker state is involved.

## LEW4 · Public synthetic delivery rehearsal

AutomatedHandoff is public. This repository carries only a fixed synthetic test vector. Never commit worker requests, host identities, receipts, credentials, real results or local paths here. Private transport remains unimplemented.

After reviewing and updating a trusted checkout containing this change, run from its root:

```powershell
node --test tests/workforce/transport.test.mjs
$commit = git rev-parse --verify HEAD
node tests/workforce/transport.mjs . $commit
```

Use the full reviewed commit SHA. The command reads one tracked Git blob from the local object store, with lazy fetching and object replacement disabled. It does not fetch, poll GitHub, listen, publish, execute project commands or read the working copy of the fixture. Run only trusted versions of the script and its simulation dependency. A SHA identifies content but cannot establish trust by itself.

Only the exact built-in synthetic scenario encoded as LF JSON is accepted. The output identifies commit and blob and includes one duplicate, one expired job, one owner-review and one completion. It grants no execution rights. A missing or altered fixture fails without displaying its content.

Before a private pilot, select a separately permissioned private transport location, confirm visibility and access, and resolve outstanding deployment-host acceptance, key custody, replay and evidence-release requirements. Keep synthetic messages disconnected from execution.
