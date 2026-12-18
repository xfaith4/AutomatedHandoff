# Foreman simulation

From repository root with Node 22 or newer, no package install required:

```powershell
node --test tests/workforce/review.test.mjs
node tests/workforce/review.mjs tests/workforce/hg0.json A1,A2,A3 3
```

Supply the expected criteria independently from the blueprint. Last argument limits concurrent jobs. Compare with 1 to force serial scheduling. HG0 should group dates and evidence before resolver. Remove evidence from resolver's dependencies in a scratch copy to see rejection even though both workers could finish together.

This experiment reviews hand-authored packages and returns JSON or a nonzero exit. It never launches jobs. Waves are conservative barriers. Paths are restricted to a portable ASCII subset and compared lexically. No filesystem isolation, contract freshness, budget validation, semantic review or automatic decomposition is implied. Keep the PowerShell release gates open.
