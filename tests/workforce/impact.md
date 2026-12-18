# Roadmap impact review

From AutomatedHandoff with Node 22+ and Git 2.56:

```powershell
node tests/workforce/impact.mjs . C3
node --test tests/workforce/impact.test.mjs
```

Replace the dot with a trusted local repo and C3 with its case-sensitive milestone ID. An optional final full SHA pins a historical review. Both discovery and root ROADMAP.md use the same commit. Nothing runs from the target.

For C3 at the PR #6 baseline the dependency is B5. The check references tests/Test-AgentLoop.ps1. The implementation is unspecified, so trace the repair flow before drafting a [blueprint](planning.md). Never grant write ownership from a mention alone.

Supported subset: top-level tagged checkboxes like `- [ ] [[A]] Edit src/app.ts (depends: B)` under Release level-two headings with a Status blockquote. Indented continuation lines supply evidence. Completed historical entries can satisfy prerequisites. Unknown dependencies, cycles, duplicate IDs and missing tags across the whole document fail parsing. Individual untagged items are ignored. Owner markers [owner], [owner-hold], [blocked] and (owner run) produce holds.

Inspect references for roadmap line numbers, exact paths or unique basenames. Check commands, test directories and test suffixes are verification hints. Candidate files include direct imports and consumers from [discovery](discovery.md). Only findings on those candidates are reported. Missing or ambiguous paths, shared consumers and incomplete prerequisites need review. A hold is a successful diagnostic, not a process failure.

This is a heuristic for simple source paths without spaces. It cannot infer intent from prose, resolve arbitrary Markdown, guarantee complete dependency coverage or authorize dispatch. Review all evidence and carry unresolved decisions into blueprint holds.
