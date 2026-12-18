# Foreman simulation cases

Use hg0.json with the [pilot criteria](../../docs/workforce/pilot.md). The schema covers structure only. Implement semantic tests in Release-0.9.Tests.ps1. The zero SHA is valid only for planning.

| Mutation | Expected result |
| --- | --- |
| None | First wave dates and evidence, then resolver |
| Reverse package order | Same waves |
| Add resolver as a dependency of dates | Reject cycle |
| Rename dates without updating references | Reject missing dependency |
| Duplicate evidence ID | Reject duplicate |
| Add SRC/history/DATES.ts to evidence | Reject overlapping Windows ownership |
| Replace a path with ../outside | Reject escape |
| Drop A2 coverage | Block plan |
| Change contract after submission | Invalidate affected results |
| Request execution with placeholder baseline | Refuse launch |
