# Cold Circuit — Experiment Record

Hypotheses are written before the run they belong to. Raw outputs live in `benchmarks/results/` and are never overwritten. Numbers here are measured unless a line says otherwise.

## W0. Workload proxy: decision cost by language (pre-engine)

Status: pre-registered 2026-12-25, before the first run.

**Question:** what does one AI decision cost in CPython and in Node, on the map and fleet sizes under consideration? This feeds the open language and hosting decision (CLAUDE.md §4). It is part of E11 and is run before an engine exists, so it uses a synthetic proxy, not game code.

**Workload (identical in both languages):** a seeded square map with about 18% impassable tiles, 3 factions, R robots each. One "decision" is:
1. for every robot of the acting faction, a bounded four-directional BFS (mobility 4) where other units block;
2. for every reachable tile, a score that loops over all enemy robots (Manhattan distance, threat and target terms) and all deposits;
3. for every robot, an attack-range check against all enemies;
4. a copy of the unit list with the best action applied.

**Variables:** map side 12, 16, 24, 32; robots per faction 4, 8, 12.

**Hypotheses:**
- H1: Node is at least 10 times faster than CPython on this workload.
- H2: CPython still decides in under 50 ms at 16×16 with 8 robots, so either language is fast enough for one interactive match.
- H3: with bounded mobility, cost depends mostly on fleet size and only weakly on map size.

**Method:** 5 map seeds (1–5) per cell; each seed repeats the decision for at least 0.2 s after a warm-up, and the median of the per-seed means is reported. Both programs print a checksum of the chosen actions; the checksums must match, otherwise the two programs are not doing the same work and the comparison is void.

**Run:** 2026-12-25T06:50Z, one run. Intel i9-9880H, 16 GB, macOS (Darwin 25.6), CPython 3.15.2 x86_64, Node 24.24.0 x64. Scripts: `benchmarks/workload/proxy.py`, `benchmarks/workload/proxy.mjs`. Files: `benchmarks/results/workload-w0-python-20261225T065016Z.json`, `benchmarks/results/workload-w0-node-20261225T065016Z.json`.

**Results** (median ms per decision; checksums matched in all 12 cells):

| Map side | Robots per faction | CPython | Node | Ratio |
|---:|---:|---:|---:|---:|
| 12 | 4 / 8 / 12 | 0.133 / 0.286 / 0.455 | 0.022 / 0.037 / 0.052 | 6.2 / 7.7 / 8.8 |
| 16 | 4 / 8 / 12 | 0.180 / 0.424 / 0.717 | 0.024 / 0.050 / 0.085 | 7.6 / 8.4 / 8.4 |
| 24 | 4 / 8 / 12 | 0.210 / 0.546 / 0.937 | 0.031 / 0.071 / 0.110 | 6.8 / 7.7 / 8.5 |
| 32 | 4 / 8 / 12 | 0.262 / 0.659 / 1.108 | 0.038 / 0.081 / 0.136 | 7.0 / 8.1 / 8.1 |

- **H1 not supported.** Node was 6.2 to 8.8 times faster, not 10.
- **H2 supported.** The CPython median at 16×16 with 8 robots was 0.42 ms, far below 50 ms.
- **H3 partly supported.** At 16×16, going from 4 to 12 robots cost 3.6× (Node) and 4.0× (CPython). At 8 robots, going from side 12 to 32 (7.1× the area) cost 2.2× and 2.3×. Fleet size matters more, but map size is not negligible.

**Interpretation:** speed does not decide the language. Both are fast enough for interactive play and for the planned experiments. The choice should rest on architecture and delivery risk (see DEVELOPMENT.md).

**Deviation from the method:** only the Node program had a timed warm-up (50 ms); the CPython program had three untimed calls per seed.

**Limitations:** synthetic proxy, not the game. One laptop, one run, other load not controlled. The real decision cost will be higher and must be measured again under E11.
