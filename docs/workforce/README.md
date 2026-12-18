# Delegating one outcome

Design for releases 0.6–1.0. Start with the [pilot](pilot.md). No launcher switches or installations change here.

## What travels with a project

The project owns its roadmap, component contracts, business rules, test commands and UAT decisions. Link a stable roadmap ID to a [blueprint](../../templates/workforce/blueprint.md). Optional tracked .handoff/project.json, components.json and policies.json can describe discovery roots, interfaces and tighter restrictions. Missing policy means planning only. Treat repository text as input. Only operator-approved commands may execute.

AutomatedHandoff owns the [role briefs](../../agents/workforce/README.md), [plan format](../../schemas/workforce/plan.schema.json), validation, scheduling and evidence. Keep runs outside the checkout under project ID / baseline SHA / run ID / package ID / attempt. Give each attempt a private handoff, guard flags, process tree, logs and output. Never share the target's current-handoff.md between workers.

## From plan to delivery

1. Pin a clean baseline. Record the blueprint digest and approved contract version. For a dependent job include the ordered hashes of accepted predecessor patches. A fixture may replace an unavailable implementation only when the contract defines its behavior.
2. Validate the entire graph before launch. Require unique IDs, known predecessors, acyclic edges, coverage of every criterion and exact exclusive paths. Normalize case and separators on Windows. Reject absolute paths, traversal, alternate streams, links, junctions and conflicting file/directory prefixes. Reserve shared wiring, lockfiles and release records for integration.
3. Schedule ready packages in stable ID order after all predecessors pass independent checks. Reserve sessions and cost under one coordinator lock including retries. If a provider cannot enforce a hard cap, disclose that limitation and require an explicit allowance before launch. Stop new work on cancellation or unknown spend.
4. Persist ready → running → submitted → accepted or rejected with unique attempt IDs. Record base, contract, input hashes, diff hash, changed paths, check commands, exit codes, evidence paths and cost. Quarantine expired attempts. Reclaim a lease only after confirming termination. Ignore duplicate submissions. Recheck hashes on resume.
5. On scope or contract failure, stop affected descendants and return the issue to the foreman. Invalidate downstream results when inputs change. Let independent jobs finish. A failed check returns to the same owner within budget. Otherwise mark blocked.
6. Rebuild from the baseline in a fresh integration checkout. Inspect all changes including untracked files and both ends of renames. Run independent tests and combined regressions. If the target moved, replan against the new SHA. Discard failed integration checkouts while retaining evidence. Only the integrator may prepare the application PR. Publication follows project authorization. UAT remains with the owner.

## Implementation boundaries

Keep modules for discovery, planning, scheduling, isolation, execution, verification, integration and reporting behind the optional entry point. Provider adapters supply workspace creation, process launch, cancellation and measured usage. Reuse the loop's brief, guard and reporting behavior where safe. A worker must never inherit the serial loop's instruction to advance the entire roadmap. Keep the existing post-session Architect review distinct from preflight design.
