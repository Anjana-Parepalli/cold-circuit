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

---

## X1. First tuning screen: pacing, economy, siege, turtling, fleet cap (E01, E03, E04, E05)

Status: pre-registered 2026-12-25 before any run of `experiments/run.ts`. Twelve casual matches were looked at first while debugging the AI; they ended in rounds 7 to 9, with no factories and little research, and they motivated the questions.

**Question:** which baseline numbers give matches that last long enough to use production and technology, are decided by both combat and scarcity, and still punish sitting at home?

**What a good configuration looks like** (fixed before the run):

| Id | Criterion |
|---|---|
| T1 | Median match length of 9 to 12 rounds (45 to 60 human actions) |
| T2 | At most 10% of matches lose their first faction before round 4 |
| T3 | HQ destruction causes 40% to 75% of eliminations |
| T4 | At most 10% stalemates |
| T5 | A turtle wins less than its fair share (25%); four turtles all fail before the round limit |
| T6 | Every seat and every turn-order position wins 17% to 33% of decided matches |
| T7 | Contested deposits supply at least 30% of extracted resources |

**Hypotheses:**
- H1: the baseline is too harsh on fuel: it misses T1 on the short side, and richer fuel lengthens matches more than a tougher HQ does.
- H2: 60 HP is not the limit on sieges; raising it mainly shifts eliminations from HQ destruction to starvation.
- H3: larger maps delay the first attack but barely lengthen matches, because fuel decides the length.
- H4: the robot cap of 8 rarely binds, since upkeep limits fleets first.
- H5: turtles starve under the baseline and still do when fuel is made richer.

**Method:** `node experiments/run.ts <plan>`. Tuning seeds 1000 to 1999, maps cycled evenly. Mixed matches use Warlord, Tycoon, Engineer and a second Engineer, with policies rotated over all four seats for each seed (paired). Every cell uses the same seeds. Evaluation seeds 5000 and up stay unused until a configuration is chosen. All matches are AI against AI, so results describe these policies and not human balance.

**Runs** (2026-12-25, 07:13Z, 2,240 matches in 29 s, revision `ec21b63` plus uncommitted work): `benchmarks/results/x1-economy-20261225T071311Z.json`, `x1-siege-20261225T071318Z.json`, `x1-map-20261225T071322Z.json`, `x1-cap-20261225T071327Z.json`, `x1-turtle-20261225T071330Z.json`.

**Results** (96 matches per cell, 16 for four-turtle cells):

| Cell | Median rounds | First out before round 4 | HQ share of eliminations | Stalemates |
|---|---:|---:|---:|---:|
| Baseline | 8 | 2.1% | 17.3% | 7.3% |
| Home fuel 100 | 9 | 2.1% | 25.9% | 5.2% |
| Passive fuel 4 / 5 | 9 / 10 | 2.1% / 2.1% | 24.4% / 22.8% | 3.1% / 6.3% |
| No escalation | 10 | 2.1% | 28.4% | 1.0% |
| HQ 30 / 45 / 80 | 8 / 8 / 8 | 53.1% / 16.7% / 0% | 44.9% / 24.7% / 9.6% | 4.2% / 7.3% / 3.1% |
| Size 13 / 17 / 19 | 8 / 8 / 8 | 5.2% / 3.1% / 4.2% | 24.9% / 26.9% / 14.5% | 5.2% / 2.1% / 2.1% |
| Cap 4 / 6 / 12 | 9 / 8 / 8 | 8.3% / 2.1% / 2.1% | 52.6% / 17.7% / 17.3% | 1.0% / 6.3% / 7.3% |

- **The baseline fails T1, T3 and T5.** It meets T2, T4, T6 and T7 (contested deposits supply 47%).
- **T5 fails clearly:** one turtle among three active rivals won 43.8% of decided matches (par 25%), and 40.4% with passive fuel 5. Four turtles reached the round limit or starved together in 25% to 31% of matches.
- **Starvation is a one-way street:** 14.6 unpaid cycles per match but only 0.26 recoveries, and richer fuel does not change that. A starving faction owes more than it earns and has no way to shrink its fleet.
- **H1 supported:** fuel changes added 1 to 2 rounds; HQ health did not change the median. **H2 supported.** **H3 supported** for length; the first attack stayed in round 1 or 2 at every size. **H4:** the cap never bound at 8, but the AI styles aim for at most 7 robots, so this says nothing about human fleets. **H5 partly refuted:** turtles do starve, but later than everyone else, and that wins matches.

**Limitations:** one AI family, whose own weaknesses shape every number. With about 90 decided matches per cell, a 25% win rate carries roughly ±9 points of sampling error, so seat and order rates here are only a coarse check.

---

## X2. A way out of starvation: recycling robots (E03)

Status: pre-registered 2026-12-25 after X1.

**Question:** CLAUDE.md §3 requires "a meaningful opportunity to recover". Does letting a faction take apart its own robot (one action, half its scrap price back, upkeep down by 1) provide one?

**Hypothesis:** recoveries rise at least fivefold from 0.26 per match, and match length grows by at most 1 round.

**Method:** plan `x2-recycle`, 96 matches per cell, same seeds as X1, with and without the rule at passive fuel 3 and 5.

**Run** (2026-12-25, 07:15Z, 384 matches): `benchmarks/results/x2-recycle-20261225T071519Z.json`.

**Results:** recoveries per match went from 0.26 to 0.57 at passive fuel 3, and from 0.22 to 0.46 at passive fuel 5. Median length did not change.

**Interpretation:** the hypothesis is **not supported**; the gain is about twofold, not fivefold. The rule is kept anyway for two reasons: it is the only lever a starving player holds that lowers the bill, and it did not distort any other measure. Late escalation and empty deposits remain the main cause of collapse. *This is an addition to the owner's action list, flagged in DEVELOPMENT.md; `recycleRefund: null` removes it.*

**Limitations:** a "recovery" here means the starvation counter returned to zero, which takes as many paid cycles as were missed. The AI only recycles when its reserve lasts 3 cycles or less.

---

## X3. Where the fuel lies (E03, E04)

Status: pre-registered 2026-12-25 after X2. Between X2 and X3 the AI changed: it values scrap less when it already holds plenty, and defends its HQ harder as the HQ loses health. X1 and X2 numbers are therefore not directly comparable with X3.

**Question:** which mix of home fuel, contested fuel, passive fuel and HQ health meets T1 to T5 together?

**Hypotheses:**
- H1: moving fuel from home to contested deposits lowers the turtle's win rate to 25% or less.
- H2: HQ health of 40 to 50 with longer matches brings the HQ share of eliminations above 40%.

**Method:** plan `x3-grid`, 36 combinations, each played by the mixed table and by a table with one turtle; 48 matches per cell (seeds 1100 to 1111, four rotations). With 48 matches a cell is only a screen: the best one or two go to a larger confirmation on evaluation seeds.

**Run** (2026-12-25, 07:17Z, 3,456 matches in 38 s): `benchmarks/results/x3-grid-20261225T071740Z.json`.

**Results** (48 matches per cell; T6 is not judged at this size). Selected combinations:

| Field / home / passive / HQ | Median rounds | First out before round 4 | HQ share | Stalemates | Turtle wins | Criteria met of 6 |
|---|---:|---:|---:|---:|---:|---:|
| **160 / 40 / 3 / 50** | 11 | 6.3% | 28.1% | 4.2% | 21.7% | 5 |
| 160 / 40 / 4 / 50 | 12 | 4.2% | 25.9% | 6.3% | 21.7% | 5 |
| 160 / 60 / 4 / 50 | 11 | 8.3% | 29.4% | 2.1% | 23.9% | 5 |
| 160 / 60 / 5 / 40 | 12 | 18.8% | 39.4% | 4.2% | 15.4% | 4 |
| 80 / 60 / 3 / 50 | 9 | 12.5% | 20.0% | 12.5% | 42.9% | 2 |

Turtle win rate over all 12 combinations at each contested-fuel level:

| Contested fuel per deposit | Lowest | Mean | Highest |
|---:|---:|---:|---:|
| 80 | 37.5% | 46.4% | 51.1% |
| 120 | 19.1% | 31.1% | 40.0% |
| 160 | 13.0% | 21.1% | 34.9% |

- **H1 supported on average, not in every cell.** Contested fuel is the strongest lever found against turtling.
- **H2 not supported.** The best HQ share was 39.7%, at HQ 40, where 15% to 31% of matches lost a faction before round 4. At HQ 50 the share was 16% to 30%.

**Decision:** candidate rules `cc-2` = the approved baseline with contested fuel 160 (was 80), home fuel 40 (was 60) and HQ health 50 (was 60). `BASELINE` stays unchanged in `engine/config.ts`.

---

## X4. Confirmation of `cc-2` on unused seeds (E02, E04)

**Method:** plan `x4-confirm`, seeds 5000 and up, never used for tuning. 1,160 matches in 14 s. File: `benchmarks/results/x4-confirm-20261225T071812Z.json`.

| Table | Matches | Median rounds (p10 to p90) | First out before round 4 | HQ share | Stalemates | Wins by seat, % | Wins by turn order, % |
|---|---:|---:|---:|---:|---:|---|---|
| Mixed | 400 | 10 (7 to 12) | 5.0% | 23.4% | 3.0% | 23.2 / 20.6 / 25.0 / 31.2 | 21.6 / 27.1 / 25.8 / 25.5 |
| One turtle | 400 | 11 (7 to 12) | 4.8% | 21.4% | 1.8% | 23.9 / 22.6 / 24.4 / 29.0 | 22.4 / 23.9 / 28.2 / 25.4 |
| Four turtles | 60 | 12 (7 to 14) | 0% | 0% | 10.0% | not judged | not judged |
| Identical Engineers | 300 | 10 (7 to 12) | 1.3% | 16.7% | 2.7% | 23.3 / 23.6 / 27.4 / 25.7 | 23.3 / 27.1 / 25.3 / 24.3 |

- **T1, T2, T4, T6 and T7 hold.** Contested deposits supplied 64% of extraction. With identical policies, no seat or turn-order position strays more than 2.4 points from 25%.
- **T5 is borderline.** One turtle won 25.2% of decided matches: par, not below it (sampling error about ±4 points). The baseline gave 43.8%. Four turtles always failed before the round limit; every stalemate was a simultaneous starvation.
- **T3 fails.** HQ destruction causes 17% to 23% of eliminations. Starvation ends most factions.
- **Maps** (mixed table, 100 matches each) have the same median length of 10 rounds and HQ shares of 21% to 25%. Early exits differ: 11% on Basin, 1% on Caldera, 3% on Crossing, 5% on Shards. On single maps, seat rates ranged from 14% to 37%, too few matches to call bias.
- **Policies** per seat, mixed table: Engineer 30.3%, Tycoon 21.9%, Warlord 17.5% (par 25%). Attacking hard does not pay for the AI.
- **Unused content:** 0.02 factories and 0.04 Bulwarks were built per match. The AI finds no use for them, so nothing here tests their value (E06, E07).
- **Recovery** is still rare: 0.8 recoveries against 14.9 unpaid cycles per match.

**Limitations:** AI against AI. The low HQ share may come from the policies not finishing sieges as much as from the rules; human play has to settle that.

---

## E11. Real engine performance

Status: pre-registered 2026-12-25 before the first run. Replaces the W0 proxy.

**Question:** what do legality, transitions, AI decisions, map generation, serialization and server-side verification cost with the real code?

**Hypotheses:**
- H1: an AI decision has a median under 2 ms and a maximum under 50 ms, so rivals never make the browser stutter noticeably.
- H2: verifying a finished match takes under 200 ms on this laptop, well inside the 10 s Lambda timeout.
- H3: a replay stays under 6 KB, inside the 16 KB request limit.

**Method:** `node experiments/perf.ts`; single process after an 8-match warm-up; `cc-2` rules; seeds 9000 to 9039 over all four maps; one Engineer in the human's place.

**Run** (2026-12-25, 07:19Z): `benchmarks/results/e11-perf-20261225T071944Z.json`. Intel i9-9880H, Node 24.24.0, 40 matches, 5,305 turns.

| Operation | Median | p95 | Max |
|---|---:|---:|---:|
| List legal actions (median 63 per turn, max 219) | 0.032 ms | 0.065 ms | 0.79 ms |
| Apply an action, including cycle end | 0.009 ms | 0.029 ms | 0.27 ms |
| AI decision, by policy | 0.31 to 0.37 ms | 0.54 to 0.67 ms | 7.9 ms |
| Generate a map | 3.7 ms | 26 ms | 37 ms |
| Full match, headless | 58 ms | 80 ms | 100 ms |
| Verify a replay | 39 ms | 64 ms | 94 ms |

| Size | Median | Max |
|---|---:|---:|
| State as JSON | 3.3 KB | 3.8 KB |
| Replay as JSON | 1.4 KB | 2.2 KB |
| Replay, gzipped | 0.30 KB | 0.41 KB |

- **H1, H2 and H3 supported.** Performance needs no further work for the release.
- The W0 estimate assumed 0.5 ms per real decision (10 times the proxy); the measured median is 0.31 to 0.37 ms.

**Limitations:** one laptop, one run. Lambda has not been measured, because nothing is deployed yet.

---

## E12a. First check of the deployed backend

Status: pre-registered 2026-12-25 before the first request to the live stack. A correctness and latency check, not a load test.

**Question:** does the deployed chain (CloudFront, API Gateway, Lambda, DynamoDB) accept legal matches once, refuse everything else, and answer quickly enough to submit at the end of a match?

**Hypotheses:**
- H1: verification takes under 200 ms on a 1,024 MB arm64 Lambda (laptop median 39 ms).
- H2: a warm submission completes in under 1 s end to end from India.

**Method:** `node experiments/cloud-smoke.ts <url>`; 12 recorded matches (seeds 9500 to 9511, all maps and seats) sent one after another, then a repeat, four invalid requests and a read. The test records are deleted afterwards.

**Run** (2026-12-25, 07:39Z): `benchmarks/results/e12a-cloud-smoke-20261225T073930Z.json`. All 18 checks passed.

| Measure | Value |
|---|---:|
| Verification inside Lambda, median / max of 12 | 56 ms / 195 ms |
| First submission, end to end from India | 575 ms |
| Later submissions, median / max of 11 | 150 ms / 253 ms |

- **H1 supported, narrowly:** the slowest verification took 195 ms against a limit of 200 ms. **H2 supported.**
- For all 12 matches the server's summary was identical to the one computed locally on a different processor architecture.
- A repeated match was stored once. An altered replay, an unknown rules version, a free-text name and an oversized body were refused. The API and the bucket both refuse requests that bypass CloudFront.

**Limitations:** one client, one request at a time, no load test. The rest of E12 has not been run.

---

# Additions of 25 December 2026, 16:00 IST (M3a)

Everything above this line is unchanged. This part adds corrections, a second look at stored data, design checks and a plan. **No balance experiment was run and no game number was changed.**

## Corrections to earlier entries

| Id | Entry | Correction |
|---|---|---|
| R6 | X1 names revision `ec21b63` | The result files say `02a0ba6-dirty`, and they are right |
| R13 | X2, X3 and X4 do not mention their revision | All eight X1 to X4 files say `02a0ba6-dirty`: every balance run so far started with uncommitted work. X3 and X4 match the code later committed (290 of 290 sampled matches). X1 and X2 do not, so they are **historical and exploratory**. |
| R4 | X4: "One turtle won 25.2% … The baseline gave 43.8%" | These two numbers come from different versions of the AI. The controlled comparison is inside X3: 42.9% with the old fuel layout, 21.7% with the new one, both at HQ 50. X4's 25.2% is a separate confirmation on fresh seeds. |
| R7 | X4: "The AI finds no use for" factories and Bulwarks | The AI's fixed weights almost rule them out. X4 says nothing about their value. |
| R15 | X4: "T5 is borderline" | The average hides large differences between maps; see below |

## Second look at the stored results

**Method:** the stored rows of X3 and X4 were read again; no match was played. Intervals are 95% bootstrap intervals from 4,000 resamples of whole seeds, because matches that share a seed are not independent. **Exploratory:** these questions were asked after seeing the data. The script is not in the repository; it belongs in the runner changes proposed below.

**Share of decided matches won by the stay-at-home AI** (fair share 25%)

| Comparison | Result | 95% interval | Seeds |
|---|---:|---:|---:|
| X3, old fuel layout (80 / 60, HQ 50) | 42.9% | 27.5 to 59.0 | 12 |
| X3, new fuel layout (160 / 40, HQ 50) | 21.7% | 6.7 to 39.6 | 12 |
| X3, difference on the same seeds | −21.1 points | −31.7 to −10.1 | 12 |
| X3, difference over all six passive-fuel and HQ settings | −23.4 points | −32.5 to −14.5 | 12 |
| X4, new layout on fresh seeds | 25.2% | 20.3 to 30.2 | 100 |

The improvement is real for these AI players. Its size is uncertain.

**X4 by map**

| Map | Stay-at-home wins | 95% interval | Seeds |
|---|---:|---:|---:|
| Caldera | **36.7%** | 28.3 to 44.4 | 25 |
| Basin | **34.0%** | 23.5 to 44.8 | 25 |
| Shards | 25.3% | 15.2 to 36.0 | 25 |
| Crossing | 5.1% | 1.0 to 9.1 | 25 |

**Staying at home still pays on Caldera and probably on Basin.** Crossing pulls the average down to a fair share. Criterion T5 (a turtle wins less than its share) should be treated as **not met on every map**. Each map used different seeds, so a planned run has to confirm this. No tuning is proposed before a human has played.

## Design checks for the session proposal

**Exploratory, not preregistered.** Scratch scripts, not in the repository, ran the committed engine at `cfb177d` on the same laptop as E11 (Node 24). They informed the architecture and say nothing about balance.

| Question | Method | Result |
|---|---|---|
| Can today's seed be worked out from the public map and turn order? | Try all 32-bit seeds on two test matches, 8 threads | **Yes.** One was recovered in 360 s, and all 14 weather draws were then predicted. The other search stopped at 23 s on a different seed with the same map; it was not continued. |
| Does an isolated 32-bit weather word leak? | Try all 2^32 words against six simulated weather histories | The published odds shift by at most 0.43 points |
| What does one session action cost? | 48 matches, one AI playing the human, in memory | 1.2 ms median, 5.1 ms worst; reply 0.8 KB compressed; stored item 4.2 KB, at most 5.1 KB |
| How far does randomness decide AI moves? | 306 positions, 16 random words each, Engineer style | The same move every time in 79% |

## Methodology remediation plan (proposed)

**Awaiting approval. No runner code has been changed.**

### What the audit of `experiments/run.ts` found

| # | Problem | Effect on stored results (checked) | Proposed fix |
|---|---|---|---|
| 1 | A worker that exits early counts as success, and rows are never counted | None: all 105 cells hold exactly the expected 7,240 rows, with no duplicates | Fail on a non-zero exit. Before writing, require every job exactly once. |
| 2 | Uncommitted code is only labelled | All X1 to X4 runs were affected (R13) | Refuse to start. Record the full commit, lockfile hash, OS, CPU, workers and command. Check at the end that nothing changed. |
| 3 | For even counts, the median takes the upper middle value | 9 of 105 median lengths are 0.5 rounds too high; no X4 value changes | Average the two middle values |
| 4 | "No attack" is stored as round 0 and enters the median | 34 matches, all with four turtles. Two X1 medians should be 3, not 2. | Store "none" and report how many |
| 5 | A share of nothing is reported as 0% | "0% HQ" can mean "no eliminations" | Report "no data" |
| 6 | Win rates count decided matches only | X4 turtle: 25.2% of decided, 24.8% of all | Report both, with both counts |
| 7 | "At the robot cap" averages over matches, ignores robots on order although the cap includes them, and is read after the turn has fully resolved | Always 0% so far, so no conclusion changes | Count faction-cycles at upkeep time, with orders |
| 8 | Fuel by round assumes 15 rounds and averages only matches still running | Late rounds describe survivors only | Use the configured length and show the count |
| 9 | The map is the seed modulo 4 | Each map sees different seeds and a quarter of the sample | Play every seed on every map and always report by map |
| 10 | No uncertainty is reported | Small differences looked firmer than they were | Seed-clustered intervals for every headline number |

**Tests to add:** made-up rows with known answers for every summary, including no rows, no eliminations, no attacks, all stalemates, a missing job, a duplicated job, a crashing worker and uncommitted files.

### Steps for every future run

1. Write the question, hypothesis, variables, controls, sample size, seeds, measures with denominators, stopping rule and pass criteria in this file.
2. Commit that text together with all code. The runner refuses anything uncommitted.
3. Run once. Keep every output, failed runs included.
4. Report effect size, interval and count, by map. Mark the run as exploratory or confirmatory.
5. Tune and confirm on different seeds. Change the rules or the AI, never both.

### Proposed runs

| Run | Question | Design | When |
|---|---|---|---|
| X5 | Does switching factories off (`cc-3`) change anything? | X4's plan and seeds under `cc-2` and `cc-3`, paired | In M3b, after fixes 1 to 6 |
| X6 | Does staying at home pay on some maps? | New seeds, every seed on every map, rotated seats | After the first human playtest |
| X7 | Is living at zero fuel a good strategy? | Needs a new test-only AI | Owner approval first |
| E12b | Session latency and simultaneous players | Against the deployed service | At an approved deployment |

Larger sweeps wait until a person has played.

---

# M3b, 25 December 2026

**Method changes since X4** (approved as S4): the runner now refuses uncommitted code, requires every worker to finish and every match to come back exactly once, and records the full commit, lockfile, machine and command. Metrics moved to `experiments/metrics.ts` with tests on made-up rows. All ten problems from the audit are addressed. Randomness in the engine became replaceable; 290 of 290 sampled X3 and X4 matches still come out the same (`experiments/reproduce.ts`).

## X5. What do factories change? (paired ablation)

Status: **preregistered before the run.** The rows below "Results" were added afterwards.

**Question:** with the AI players we have, what difference does it make that factories exist?

**Why it can say only so much:** X4 showed that the AI rarely builds factories, because its fixed weights rarely favour them. X5 measures what factories change *for these AI players*. It cannot show what a factory is worth to a person.

**Hypotheses:**
- H1: factories change few matches. Fewer than 10% of pairs end differently (other winner, length or number of turns).
- H2: median match length differs by less than 1 round.
- H3: no AI style's share of wins changes by a clear amount: every 95% interval of the difference includes 0.

**Arms:** `cc-2` as released, against `cc-2` with a factory limit of 0. The second exists only for this measurement. Nothing else differs: same AI code, seeds, maps, seat rotations, weather and other rules, with the seeded generator used since X1. A match can differ in more than its factories, because the AI spends random numbers on every factory option it weighs.

**Design:** plan `x5-factories`. Seeds 6000 to 6049, never used before. Every seed on every map, with four seat rotations. Two tables: mixed (Warlord, Tycoon, two Engineers) and one Turtle with one of each style. 800 matches per arm and table, 3,200 in all.

**Measures:** match length, causes of elimination, extraction and share from contested deposits, unpaid cycles and recoveries, robots built, factory use, fleet size, wins per style. Win rates are given both as a share of decided matches and of all matches.

**Uncertainty:** 95% percentile bootstrap over the 50 seeds, 1,000 resamples. Differences are paired by seed. Overall and per map.

**Stopping rule:** one run. **Decision rule:** none. The result is descriptive and changes no rule without the owner's approval. With about 20 measures on 5 map groupings and 2 tables, some intervals will miss 0 by chance; single cases are not findings.

### Results of X5 (added after the run)

Run once at commit `ab2c9ee` from a clean tree: 3,200 matches, every one returned exactly once, 35 seconds on 8 workers. Files: `x5-factories-20261225T110804Z.json` and its `-analysis.json`. Square brackets are 95% intervals over 50 seeds.

| All maps | Mixed: on | off | Difference | One turtle: on | off | Difference |
|---|---:|---:|---:|---:|---:|---:|
| Matches that ended differently | | | 16 of 800 (2.0%) | | | 26 of 800 (3.3%) |
| Matches with a factory | 0.9% | 0 | | 2.0% | 0 | |
| Median length, rounds | 10 | 10 | 0 [0, 0] | 11 | 11 | 0 [0, 0] |
| Mean length, rounds | 9.64 | 9.65 | 0.01 [0, 0.02] | 10.31 | 10.31 | 0 [−0.02, 0.02] |
| Eliminations by HQ | 23.0% | 23.1% | 0.1 [−0.1, 0.2] | 21.7% | 21.6% | 0 [−0.3, 0.2] |
| Stalemates | 2.5% | 2.6% | 0.1 [0, 0.4] | 3.1% | 3.1% | 0 [−0.4, 0.4] |
| Units extracted per match | 876.9 | 877.3 | 0.5 [−0.3, 1.5] | 932.0 | 932.1 | 0.1 [−1.4, 1.5] |
| Robots built per match | 15.56 | 15.58 | 0.01 [0, 0.03] | 14.68 | 14.67 | −0.01 [−0.02, 0] |

| Wins per seat played | Of decided matches: on | off | Difference | Of all matches: on | off | Difference |
|---|---:|---:|---:|---:|---:|---:|
| Mixed: Engineer | 29.9% | 30.0% | 0 [−0.2, 0.2] | 29.2% | 29.2% | 0 [−0.2, 0.2] |
| Mixed: Tycoon | 23.5% | 23.5% | 0 [0, 0.1] | 22.9% | 22.9% | 0 [0, 0] |
| Mixed: Warlord | 16.7% | 16.6% | −0.1 [−0.5, 0.3] | 16.3% | 16.1% | −0.1 [−0.5, 0.3] |
| Turtle table: Turtle | 21.3% | 21.3% | 0 [−0.4, 0.4] | 20.6% | 20.6% | 0 [−0.4, 0.4] |
| Turtle table: Engineer | 35.0% | 35.2% | 0.3 [−0.2, 0.8] | 33.9% | 34.1% | 0.3 [−0.1, 0.8] |
| Turtle table: Tycoon | 25.6% | 25.4% | −0.1 [−0.7, 0.4] | 24.8% | 24.6% | −0.1 [−0.8, 0.4] |
| Turtle table: Warlord | 18.2% | 18.1% | −0.1 [−0.5, 0.2] | 17.6% | 17.5% | −0.1 [−0.6, 0.3] |

- **By map:** no difference in wins exceeds 0.9 points, and every interval includes 0. On Basin and Crossing, wins in the mixed table did not change at all.
- **Behaviour:** the mix of actions is the same to within 0.03 points. The AI built 23 factories in 1,600 matches and one was destroyed.
- **All three hypotheses hold.**

**What it means:** with these AI players, the factory rule makes almost no difference, because they almost never use it. This says **nothing about what a factory is worth to a person**, who may use it far more. It gives no reason to remove factories, and none is proposed.

**Also seen in these runs (exploratory):**

- **Staying at home** wins 32.5% [24.7, 39.9] of decided matches on Caldera, 25.9% on Basin, 22.8% on Shards and 3.7% [1.1, 6.8] on Crossing. The advantage on Caldera points the same way as X4 but is not certain here; the one on Basin did not repeat. Crossing punishes it in both.
- **Seats:** one seat won 31.0% [28.1, 34.5] in the mixed table, but 25.8% on the same maps in the turtle table and 23.3% in K1. No seat is ahead consistently.
- **Turn order:** the first faction to act won 28.0%, 28.7%, 24.9% and 27.3% in the four sets with factories, the last 23.7%, 22.6%, 24.7% and 23.7%. Acting first may help a little. X4 did not show it. Worth a proper test later.

## K1. Does the new secret randomness play the same game?

Status: **preregistered before the run.** Separate from balance: the rules and players are identical, only the source of random numbers changes.

**Question:** online matches draw randomness with HMAC-SHA-256 from a secret key. Do they have the same statistical character as seeded matches?

**Hypotheses:** H1: median length differs by at most 1 round. H2: the intervals of the difference for stalemates, HQ share and wins per style include 0.

**Design:** plan `k1-keyed`. Seeds 7000 to 7049, every seed on every map, four rotations, 800 matches per arm. The arms share labels, not random numbers, so they play *different* maps and matches; pairing gives no extra precision here. **Stopping rule:** one run. That weather keeps its published odds is a unit test (`tests/session.test.ts`).

### Results of K1 (added after the run)

Run once at commit `ab2c9ee`: 1,600 matches in 22 seconds. Files: `k1-keyed-20261225T110826Z.json` and `-analysis.json`.

| | Seeded | Keyed | Difference |
|---|---:|---:|---:|
| Median length, rounds | 10 | 10 | 0 [0, 0] |
| Mean length, rounds | 9.72 | 9.61 | −0.12 [−0.34, 0.10] |
| Stalemates | 3.8% | 2.9% | −0.9 [−2.9, 1.0] |
| Eliminations by HQ | 22.0% | 22.8% | 0.8 [−1.6, 3.1] |
| Engineer, wins of decided | 30.6% | 30.2% | −0.4 [−3.1, 2.2] |
| Tycoon, wins of decided | 22.7% | 21.9% | −0.9 [−4.9, 3.2] |
| Warlord, wins of decided | 16.1% | 17.8% | 1.7 [−3.1, 5.7] |
| Unpaid cycles per match | 15.64 | 15.04 | −0.60 [−1.16, −0.06] |

**Both hypotheses hold.** Of 24 measures, one interval misses 0: unpaid cycles are 4% lower. With this many measures, one miss is expected by chance. There is no sign that online matches play differently.

## Browser tests

Not a balance experiment. `tests/browser/play.ts` plays whole matches through real clicks and keys. An AI chooses from what the page shows, and rare actions are taken as soon as they are possible, so that every control is used.

| Where | Result |
|---|---|
| This laptop, Chrome, Firefox and WebKit (Safari's engine) | 9 complete matches: solo, hot seat with 3 factions, online. All nine kinds of action were used. No page errors. |
| Live site, all three browsers | Keyboard play, double click, input during rival turns, skipping, unreachable server, expired match: all pass |
| Online, with two answers deliberately lost per match | Recovered every time, no action applied twice |
| Reload in the middle of a match | Continues, local and online |

**Not tested:** Safari itself, a phone in the hand, screen readers, and **people**.

## E12b. The deployed session backend

`experiments/live-check.ts` against https://dk8lykm3b87vq.cloudfront.net, from the owner's laptop. Four matches in parallel, 11 actions each, left unfinished so that they do not enter the public records. The closing transaction was tested on the real database under a rules name that no page reads.

| Run | Checks passed | What it showed |
|---|---|---|
| First | Stopped early | DynamoDB reports a conflict when one match is closed five times at once. The script also ran into the API's rate limit. Its partial output was not saved as a file; the finding is recorded here. |
| Second (`…112416Z.json`) | 37 of 38 | Conflict fixed. Bursts of 28 requests got 503, because only 10 function copies could run at once. |
| **Third** (the later file) | **38 of 38** | Limit raised to 40 |

| Request, third run | Count | Median | 95% within | Slowest |
|---|---:|---:|---:|---:|
| Start a match | 4 | 561 ms | 826 ms | 871 ms |
| Action, with all rival turns | 40 | 100 ms | 137 ms | 144 ms |
| Same action again | 16 | 117 ms | 152 ms | 164 ms |
| Resume | 8 | 73 ms | 192 ms | 237 ms |
| Five equal actions at once | 20 | 104 ms | 180 ms | 453 ms |
| Refused request | 34 | 50 ms | 101 ms | 103 ms |

**Read with care:** few samples, one place, one time of day. This is not a load test. "Start" was measured mostly on cold functions.

**In the public records:** one match by the browser test (The Basin, defeat in round 6). *Added later:* deleted on 25 December with the owner's approval.

---

# M4 (partial), 25 December 2026: changes after the first playtest

## X8. What do linked technologies change?

**Preregistered before the run.** The owner chose to link the six existing technologies (rules `cc-3`): Ballistics I → Ballistics II (formerly Heavy Rounds), Deep Drills → Lean Burners, Ice Treads → Plating. Effects and prices are the same as in `cc-2`.

- **Question:** does linking change match length, the way factions fall, or the balance between styles?
- **Hypotheses:** H1: median length changes by at most 1 round. H2: the share of eliminations by HQ changes by less than 5 points. H3: no style's share of decided wins changes by more than 5 points. H4: the Warlord loses most, because it wants Ballistics II first and must now pay for Ballistics I before it.
- **Independent variable:** the rules version. **Fixed:** AI weights and wishes, seeds, maps, seats, weather, all other rules.
- **Unavoidable coupling:** the AI now researches a missing prerequisite first. Under `cc-2` this code has no effect, so the comparison is of `cc-3` *with* a player able to use it.
- **Design:** 50 new seeds (8000 to 8049) × 4 maps × 4 seat rotations × 2 tables (mixed, one turtle) × 2 rules versions = 3,200 matches.
- **Measures:** as in X5, with 95% intervals from resampling whole seeds; wins of decided and of all matches; every result by map.
- **Stopping rule:** one run, no extension. **Kind:** confirmatory for H1 to H4, exploratory for the rest.
- **Use:** a miss is reported to the owner. Nothing is retuned because of this run.

### Results of X8 (added after the run)

Run once at commit `6d0d264`: 3,200 matches in 40 seconds. Files: `x8-techtree-20261225T130315Z.json` and `-analysis.json`. Brackets are 95% intervals over 50 seeds.

| All maps | Mixed: cc-2 | cc-3 | Difference | One turtle: cc-2 | cc-3 | Difference |
|---|---:|---:|---:|---:|---:|---:|
| Median length, rounds | 10 | 10 | 0 [0, 1] | 11 | 11 | 0 [0, 1] |
| Eliminations by HQ | 23.8% | 23.3% | −0.5 [−1.8, 0.9] | 20.7% | 19.4% | −1.3 [−2.7, 0.1] |
| Stalemates | 2.5% | 2.8% | 0.3 [−1.1, 1.6] | 2.4% | 2.3% | −0.1 [−1.8, 1.6] |
| Technologies per match | 6.22 | 6.31 | 0.09 [−0.01, 0.20] | 8.53 | 8.67 | 0.14 [−0.06, 0.33] |
| Units extracted per match | 855 | 882 | 28 [18, 38] | 927 | 944 | 18 [7, 30] |

| Wins of decided matches, per seat | Mixed: cc-2 | cc-3 | Difference | One turtle: cc-2 | cc-3 | Difference |
|---|---:|---:|---:|---:|---:|---:|
| Engineer | 30.4% | 30.7% | 0.3 [−1.3, 1.9] | 37.3% | 37.5% | 0.2 [−3.8, 4.2] |
| Tycoon | 20.4% | 20.1% | −0.3 [−2.6, 2.2] | 26.0% | 26.7% | 0.7 [−2.1, 3.6] |
| Warlord | 18.9% | 18.6% | −0.2 [−2.5, 2.1] | 16.1% | 18.2% | 2.0 [−1.0, 4.9] |
| Turtle | | | | 20.6% | 17.7% | −3.0 [−5.7, −0.4] |

- **H1 and H2 hold.** **H3 holds for the estimates**, but the Turtle's interval reaches −5.7, just past the 5-point limit.
- **H4 is wrong.** The Warlord did not lose. The Turtle did, which now has to buy Deep Drills and Ice Treads on the way to what it wants. Staying at home became slightly weaker, the direction we want.
- Most matches end differently in detail (561 and 753 of 800) because research order changes, yet the averages stay the same.
- These are AI players. Whether the tree makes research more interesting for a person is for the playtest to show.

## X9. What do the second playtest's rule changes do?

**Preregistered before the run.** The owner asked for five changes, now rules `cc-4`: 25 rounds instead of 15; Raiders with 15 health instead of 14 and 1 more damage beside another Raider of their faction; a quarter of a robot's price as scrap for destroying it; five new technologies; and rivals that know about them.

- **Questions:** how do match length, ways of falling and balance between styles change with all of them together, and which change is responsible?
- **Hypotheses:** H1: the median length grows by at most 2 rounds, because rising upkeep ends most matches before round 15 already. H2: the share of eliminations by HQ rises, because Raiders are stronger. H3: the Warlord gains most. H4: fewer than 1% of matches reach round 25. H5: rivals use Ballistics III and Rapid Assembly in at least 10% of matches, but Pack Tactics, Winter Gear and Reinforced Walls in fewer than 10%, because they rarely research more than two technologies.
- **Runs:** `x9-bundle`: `cc-3` against `cc-4` at a mixed table and a table with one Turtle. `x9-single`: each change alone on top of `cc-3`, at the mixed table. Both use the same 50 new seeds (10000 to 10049) × 4 maps × 4 seat rotations: 8 × 800 = 6,400 matches.
- **Fixed:** weather, maps, seats, AI weights. **Not fixed:** the rivals' research wishes, which gained the new technologies at places chosen by judgement. Older rules skip them, so the `cc-3` arm plays as before (the fingerprint test confirms this).
- **Measures:** as in X8, plus robots destroyed per match and how often each technology is researched. Intervals by resampling whole seeds.
- **Looked at before writing this** (exploratory, seeds 1 to 30, a table with one Turtle): rivals never reached the merged technologies with the first order of wishes, so Pack Tactics, Ballistics III, Winter Gear and Reinforced Walls were moved forward once. H1, H4 and H5 are informed by that look; the seeds of the run are untouched. The matches seen there ended by round 14.
- **Limits known in advance:** rivals do not seek places beside other Raiders and do not value the scrap they could salvage, so they use both only by accident. A person can do better.
- **Stopping rule:** one run each, no extension. **Kind:** confirmatory for H1 to H5, exploratory for the rest. **Use:** surprises are reported to the owner; nothing is retuned because of this run.

### Results of X9 (added after the run)

Run once at commit `6011f71`: 6,400 matches in 72 seconds. Files: `x9-bundle-20261225T133904Z.json`, `x9-single-20261225T133941Z.json` and their `-analysis.json`. Brackets are 95% intervals over 50 seeds.

| All maps | Mixed: cc-3 | cc-4 | Difference | One turtle: cc-3 | cc-4 | Difference |
|---|---:|---:|---:|---:|---:|---:|
| Median length, rounds | 10 | 9 | −1 [−1, 0] | 11 | 10 | −1 [−1, 0] |
| Mean length, rounds | 9.5 | 9.2 | −0.3 [−0.5, −0.1] | 10.1 | 9.9 | −0.2 [−0.3, 0.0] |
| Eliminations by HQ | 23.7% | 21.1% | −2.6 [−4.1, −0.8] | 20.9% | 18.8% | −2.1 [−3.8, −0.4] |
| Stalemates | 3.0% | 3.0% | 0 [−1.8, 1.6] | 2.5% | 3.8% | 1.3 [−0.3, 2.8] |
| Robots destroyed per match | 6.8 | 6.4 | −0.4 [−0.5, −0.2] | 6.4 | 6.1 | −0.3 [−0.5, −0.2] |

| Wins of decided matches, per seat | Mixed: cc-3 | cc-4 | Difference | One turtle: cc-3 | cc-4 | Difference |
|---|---:|---:|---:|---:|---:|---:|
| Engineer | 30.4% | 26.8% | −3.5 [−5.7, −1.4] | 32.2% | 27.1% | −5.0 [−8.3, −1.9] |
| Tycoon | 21.3% | 25.8% | 4.5 [0.9, 7.9] | 28.5% | 32.2% | 3.8 [1.0, 6.5] |
| Warlord | 18.0% | 20.6% | 2.6 [−0.8, 5.7] | 18.9% | 18.3% | −0.5 [−3.6, 2.2] |
| Turtle | | | | 20.5% | 22.3% | 1.8 [−0.4, 4.1] |

**Which change does it** (each alone on top of `cc-3`, mixed table, difference from `cc-3`):

| Only this change | Matches that differ | Mean rounds | Eliminations by HQ, points | Engineer wins | Tycoon wins | Technologies per match |
|---|---:|---:|---:|---:|---:|---:|
| 25 rounds | 70 of 800 | 0.0 [0.0, 0.0] | 0.0 [−0.3, 0.3] | −0.3 [−0.9, 0.2] | 0.2 [−0.5, 0.9] | 0.05 [0.02, 0.09] |
| Raider health and pack bonus | 533 | 0.0 [−0.2, 0.1] | −0.2 [−1.3, 1.0] | 0.7 [−1.2, 2.8] | −1.9 [−5.0, 1.2] | −0.11 [−0.28, 0.07] |
| Salvage | 709 | 0.1 [−0.1, 0.3] | −1.2 [−2.6, 0.2] | 0.6 [−1.0, 2.2] | −0.9 [−3.9, 2.1] | 0.73 [0.53, 0.93] |
| New technologies and wishes | 590 | −0.3 [−0.4, −0.2] | −1.3 [−2.7, 0.0] | −3.2 [−4.6, −1.7] | 4.6 [1.8, 7.3] | −0.99 [−1.14, −0.83] |

| Matches in which it was researched | Ballistics III | Rapid Assembly | Winter Gear | Reinforced Walls | Pack Tactics |
|---|---:|---:|---:|---:|---:|
| Mixed table | 42% | 30% | 1.5% | 0.6% | 0.4% |
| One turtle | 32% | 41% | 21% | 37% | 1.1% |

- **H1: the limit holds, the direction was wrong.** Matches became slightly shorter, not longer.
- **H2 and H3 are wrong.** Fewer factions fall with their HQ, and the Tycoon gains instead of the Warlord. The Raider changes alone show no clear effect, which fits the limit stated in advance: rivals do not pair Raiders on purpose.
- **H4 holds, more strongly than expected.** No match in any arm went past round 15. Upkeep rises by 1 every other round and ends matches long before round 25. **The higher limit alone therefore does not make matches longer.** It changes a few matches only because rivals stop researching 12 cycles before the limit, which now comes later.
- **H5 holds at the mixed table and fails with a Turtle**, whose wishes start with defence. Pack Tactics is hardly ever researched, so this run says nothing about its worth.
- **The style shift comes from the new technologies together with the rivals' new wishes.** The run cannot separate the two.
- **To watch:** on The Basin the Turtle rose from 27% to 33% (6.7 [0.8, 12.4]). It is one of many comparisons by map, so it may be chance.
- Nothing was retuned.

## Third round of playtest changes: no new experiment

The tutorial, the turn bar, the layout and the new mode name change no rule, number or AI weight, so nothing was measured. The rules stay `cc-4`, and X9 remains the latest result.

## Later playtest changes and online multiplayer: no new experiment

Tutorial arrows, sound effects, slower rival turns (1.5 seconds instead of 0.7), the low-fuel warning and online multiplayer change no rule, number or AI weight either. The AI that stands in for an absent friend is the existing Engineer. The rules stay `cc-4`, and X9 remains the latest result.

**One exploratory look, not an experiment:** how often the low-fuel warning would show. In 120 matches with an AI in the player's seat (seeds 1 to 60), it was on in 19% of turns: 7% low, 12% out of fuel. It appeared in 94 of the matches, first in round 5.6 on average. The script and its raw output are not in the repository, so this only helped to judge the warning and supports no claim about balance.
