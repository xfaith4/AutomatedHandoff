# Inspect a committed project before drafting a blueprint

From AutomatedHandoff with Node 22+ and Git 2.56 (tested with Node 24 on Linux):

```powershell
$scan = node tests/workforce/discover.mjs . | ConvertFrom-Json
$scan.base
$scan.components | Where-Object shared | Select-Object file, consumers
$scan.findings
node tests/workforce/discover.mjs . $scan.base
node --test tests/workforce/discover.test.mjs tests/workforce/plan.test.mjs tests/workforce/review.test.mjs
```

Replace the dot with a trusted local repository path. HEAD is resolved once. Git tree and blob reads ignore working edits and untracked files. No checkout, package install, script execution or agent launch. The report contains paths and locations, so review before sharing.

## Architect review

1. Carry the base SHA into the [blueprint](planning.md). Compare it again before accepting a plan.
2. Inspect consumers at the reported line numbers. Multiple distinct callers mark a file shared. Reserve shared wiring for integration or combine ownership.
3. Resolve relevant findings manually and put remaining decisions in holds. Use script names as verification leads only. Approve commands separately.
4. Define behavior, criteria and fixture contracts from the roadmap. A file is only a candidate component. No observed callers does not establish isolation.

This experiment recognizes simple single-line relative JS/TS imports, some require calls and literal PowerShell PSScriptRoot dot sources or Import-Module references. It can miss dynamic references, multiple imports per line, aliases, case differences, generated code and runtime coupling. Comments may cause false positives. It skips links, submodules, selected generated and sensitive paths and blobs over 256 KiB. Filename filtering is not a secret scanner. The skipped count excludes ordinary non-source files. One Git blob read per selected file may be slow on large trees. No automatic blueprint generation, policy enforcement or dispatch.
