# Archived scripts

One-off checks from 25 December 2026, kept as they were run. They are a record, not maintained tools.

They were written against commit `cfb177d` and **do not run on later code**, because the engine's interface has changed since. To rerun one, check out that commit in a separate folder, copy the script into `benchmarks/scripts/` there, and start it from that folder with `REPO="$PWD" node benchmarks/scripts/<file>`.

| Script | What it answered | Recorded in |
|---|---|---|
| `m3a-seed-recovery.ts` | Can a 32-bit match seed be worked out from the public map? | EXPERIMENTS.md, "Design checks" |
| `m3a-weather-leak.ts` | Does one 32-bit weather word leak through the weather? | same |
| `m3a-session-workload.ts` | What does one session step cost? How much do AI moves depend on chance? | same |
| `m3a-second-look.mjs`, `m3a-second-look-detail.mjs` | Coverage, medians and intervals of the stored X1 to X4 rows | EXPERIMENTS.md, "Second look" |
| `review-reproduce.ts` | Do stored matches come out the same with committed code? Replaced by `experiments/reproduce.ts`. | SYSTEM_DESIGN.md §9 |
| `review-cross-engine.ts` | Do the JavaScript engines of Chrome and Safari agree? | DEVELOPMENT.md |
| `review-duplicate-record.ts` | Defect R1: could one match be recorded several times? | DEVELOPMENT.md |
| `review-ai.ts` | Which AI weights rule out Bulwarks? | DEVELOPMENT.md, R7 |
| `e12a-cloud-smoke.ts` | First check of the deployed backend, through a route that no longer exists | EXPERIMENTS.md, E12a |

**What is changed:** absolute paths of the author's machine became relative ones. **What is missing:** the code that ran X1 and X2 was never committed and cannot be reconstructed. The seed search used random secret seeds that were not saved, so a rerun repeats the method, not the same matches.
