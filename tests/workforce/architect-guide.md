# Preflight Architect handoff

Run from AutomatedHandoff with Node 22+ and Git 2.56. Use a trusted local repository. This manual provider boundary is independent of the loop's post-session Architect reviewer.

```powershell
$w = 'tests/workforce'
$run = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([guid]::NewGuid().ToString()))
node "$w/architect.mjs" . C3 "$w/c3.criteria.json" > "$run/brief.json"
Get-Content "$run/brief.json" -Raw
```

Review the sample criteria against the roadmap. A2 includes a suggested regression check. For another feature supply a JSON object mapping independent uppercase IDs to expected behavior. Review the brief for private information. Give the JSON to an approved Architect session and ask it to follow the instructions field and return only the response object. Save the raw reply without fences as answer.json in the same temporary directory.

```powershell
node "$w/architect.mjs" . C3 "$w/c3.criteria.json" "$run/answer.json"
node --test "$w/architect.test.mjs"
```

The second call rebuilds the brief from committed HEAD. Changes to the commit, prompt, evidence or criteria invalidate the previous response. The fingerprint detects mismatches, not authorship. An invalid reply exits nonzero. A blocked reply returns questions. A valid proposal exposes only the simulated scheduling summary alongside the held blueprint. Never clear holds based on a passing simulation.

For C3 check the public wrapper before assigning forwarding changes. If absent from evidence, a useful answer is a blocker asking which wrapper owns the parameter. New files and unsupported paths require further investigation. Review the proposed interfaces, proof quality, scope and budget independently. Neither the model nor its commands are launched by these scripts. No automatic approval or execution is provided.
