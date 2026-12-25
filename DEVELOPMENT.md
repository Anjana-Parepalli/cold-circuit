# Cold Circuit — Development Record

Implementation handoff and decision record. Rules and goals live in `CLAUDE.md`; experiment detail lives in `EXPERIMENTS.md`.

## Status (2026-12-25, about 12:30 IST)

- **Milestone M0, first part, done:** requirements review, workload and resource estimates.
- **Waiting for the owner:** approval of the approach and the proposed rules below. Nothing marked *Proposed* is a confirmed requirement. No game code exists and no infrastructure has been created.
- The directory is not a git repository yet.

## Submission facts (checked 2026-12-25)

Sources: the [Unstop listing](https://unstop.com/hackathons/aws-winter-league-2026-rajiv-gandhi-university-of-knowledge-technologies-rgukt-nuzvid-1820870) and the [submission form](https://forms.gle/yo2ZNy8Qcm9PMBi8A).

- Deadline: 25 December 2026, 23:59 IST (form and stage timeline). The listing's description still says 20 December; the form is newer and explicit.
- The form requires three things: **AWS Builder Center alias, live public URL, Builder Center article link**. It needs a Google sign-in. No repository or video is requested.
- The site must use at least one AWS service. The listing names creativity, meaningful AWS integration, functionality and documentation as important; no scoring rubric was found.
- Challenges 1 (Builder ID, student verification) and 2 (LinkedIn post) closed on 20 December. The listing says only eligible, verified submissions are evaluated.

## Findings from the requirements review

1. **Exact map fairness is impossible with three factions on a square grid**, because a square has no three-way rotational symmetry. Four factions allow exact four-way symmetry. With three, fairness can only be approximated and tested (E02).
2. **The action budget sets the map size.** With one action per faction per cycle, a 12-round match gives the human 60 actions in total. Moving a squad of 3 across a 12-tile path at mobility 4 takes 9 of them; across 24 tiles, 18.
3. **A bigger fleet does not act more often.** It adds options, passive extraction and upkeep. Robot value must come from position and passive effects, so E05 matters more than the cap's exact value.
4. **"Per owner turn or per cycle" hardly matters for production.** Each surviving faction gets exactly one turn per cycle, so the two clocks differ by at most one step.
5. **HQ production has to move into P0.** CLAUDE.md §9 lists production under P1, but without any manufacturing scrap has no use. Factories can stay in P1 as extra production sites running the same code.
6. **Zero fuel can deadlock.** If moving costs fuel and upkeep takes everything first, a starving faction can never reach a deposit. A recovery rule is needed (see the fuel rows below).

## Workload and resource estimates

Labels: **M** measured, **D** derived by arithmetic, **A** assumption.

### Interactive match

| Quantity | Value | Basis |
|---|---|---|
| Human actions, 8 / 12 / 16 rounds | 40 / 60 / 80 | D: rounds × 5 cycles |
| Session length, 12 rounds | 11 to 21 min with 2 AI opponents, 12 to 22 min with 3 | D from A: 10 to 20 s per human action, 0.6 s animation per AI turn |
| AI decision, 16×16, 8 robots | 0.05 ms Node, 0.42 ms CPython | M on a synthetic proxy (W0) |
| Real AI decision | about 10× the proxy | A: richer scoring and validation; remeasure under E11 |
| Decisions per match, 12 rounds | 180 with 3 factions, 240 with 4 | D |

### Headless experiments

| Quantity | Node | CPython | Basis |
|---|---|---|---|
| One match, 3 factions | about 0.09 s | about 0.76 s | D: 180 decisions × 10 × W0 |
| 1,000 matches, one process | about 1.5 min | about 13 min | D |

Either language can run the E01 to E05 smoke tests today. C++ is not justified.

### Cloud

Prices are ap-south-1 list prices recorded by the Frost & Foundry project on 2026-12-20, before credits.

| Quantity | Value | Basis |
|---|---|---|
| Page load | about 150 KB compressed | A; the previous frontend measured 102 KB |
| 10,000 page loads, data transfer | about $0.16 | D: $0.109 per GB |
| Verifying one finished match on Lambda | 0.5 GB × 0.2 s, 4 KB written | A |
| 10,000 verified matches | about $0.06 | D: Lambda, HTTP API and DynamoDB writes |
| Server round trip per action, if rules ran in Lambda | 81 ms median, 140 ms p95 | M in the previous project, from India |

Local AWS credentials work in ap-south-1, the account already serves a CloudFront site, and the Lambda concurrency limit is 1,000 (M, read-only checks).

## Approaches

| | A. One TypeScript engine, runs in the browser | B. Python engine on Lambda |
|---|---|---|
| Shape | S3 and CloudFront serve the game. Rules and AI run in the page. When a match ends, the browser sends the seed and action list to Lambda, which replays them with the same engine and records the verified result in DynamoDB for a public leaderboard. | React page; every action goes through API Gateway to Lambda, with the match stored in DynamoDB. |
| Strengths | One rules implementation for browser, experiments and Lambda. No wait per action. The game stays playable if the API fails. | Familiar from the previous project. Server is authoritative from day one, which suits multiplayer. |
| Costs | Less AWS surface to write about. Multiplayer later needs the engine hosted on a server, which the replay function already demonstrates. | Two languages, a state codec, session storage and concurrency control before the first playable match. Highest deadline risk. |

**Recommended: A.** Deterministic replay is already a requirement (CLAUDE.md §4), so verification adds little work and gives AWS a real job.

## Proposed answers to the open decisions (CLAUDE.md §6)

Numbers are provisional and will live in one config file.

| Topic | Proposal |
|---|---|
| Factions, map | 4 factions (1 human, 3 AI) on a 15×15 map with exact four-way symmetry. The engine accepts 3 or 4. E01 compares 13, 15 and 19. |
| Turn order | One seeded order for the whole match. An eliminated faction's remaining turn is skipped. A cycle ends when every survivor has had its turn. |
| Movement | Every passable tile costs 1. Enemy units and structures block the path; friendly ones can be passed but not stopped on. |
| End of cycle, in order | Passive income and extraction; upkeep; production and spawning; starvation eliminations; victory check. |
| End of round, after that | Day/night flips; pressure rises; the next round's event is drawn and shown; then the maximum-round check. Passive effects therefore resolve before a stalemate. |
| Passive income, stocks | Start with 40 fuel and 40 scrap; 3 fuel and 2 scrap per cycle. |
| Upkeep per cycle | 1 for the HQ, 1 per robot, +1 every 2 rounds, +1 at night. |
| Extraction | 4 per cycle from the occupied deposit, never more than remains. Boost adds 2 to that robot's next extraction, fuel deposits only, no stacking. |
| Empty deposit | Becomes ordinary ground. |
| Fuel cost of actions | Move 1, attack 1, everything else 0. |
| Recovery at zero fuel | Any robot may still crawl 1 tile for free. Attacks need fuel. |
| Starvation | A cycle with unpaid upkeep takes the remaining fuel and adds 1 to a counter; a paid cycle removes 1. Elimination at 5. Removing 1 instead of resetting closes the pay-once loophole. |
| Damage | max(1, base + technology − distance falloff − shield). |
| Robots (HP / move / range / damage / scrap / cycles) | Harvester 10/3/1/2/20/2; Raider 14/4/1/5/25/2; Mortar 8/2/2–5/6/40/3, falloff 1 per tile beyond 3; Bulwark 20/3/1/2/35/3, reduces damage by 2 for itself and adjacent friends, no stacking. |
| Starting fleet | 1 Harvester, 1 Raider, 1 Bulwark. |
| Structures | HQ 60 HP. Factory 25 HP, 50 scrap, cap 2, built by a Harvester on an adjacent free tile. |
| Production | One order at a time per site, paid at the start, no refund. Advances once per cycle and pauses during a shortfall. Spawns on a free adjacent tile; waits if there is none. |
| Robot cap | 8, counting orders in progress. |
| Technology | Scrap only. Two unlocks (Mortar, Bulwark) and five upgrades: +1 mobility, +1 extraction, +1 damage, −1 damage taken, −1 upkeep. |
| Events | Clear; Blizzard (mobility −1, minimum 1; Mortar range −1); Cold Snap (upkeep +2). Total event chance 25% by day, 55% at night. |
| HQ destroyed | The attacker takes half of both reserves, rounded down. All of the loser's units and structures are removed. |
| Starved out | Nobody receives loot; removal is the same. |
| Simultaneous elimination | Only starvation can do this. If it removes every remaining faction, the match is a stalemate. |
| Maximum rounds | 15. |

**Paper check of the fuel numbers** (D, simplified: one Harvester that never stops, no action costs, no events). Home deposit 60, contested deposits 80:

| Strategy | First shortfall | Eliminated |
|---|---|---|
| 3 robots, never extracts | round 5 | round 5 |
| 5 robots, home deposit only | round 5 | round 6 |
| 3 robots, home deposit only | round 8 | round 9 |
| 5 robots, home and two contested deposits | round 9 | round 9 |
| 3 robots, home and one contested deposit | round 11 | round 11 |

Sitting at home fails well before round 15, and one contested deposit buys two more rounds. The numbers also punish larger fleets heavily, which may make expansion unattractive; E03 and E05 must check this with real play.

## Plan for today

These are latest acceptable times, not predictions. If one slips, cut P1 scope, with the owner's approval.

| Latest | Checkpoint |
|---|---|
| 14:30 | M1 and M2: headless engine, tests, AI, smoke runs of E01, E03 and E04 |
| 15:00 | A placeholder page live on CloudFront, to flush out deployment problems early |
| 17:00 | M3: a full match playable at the public URL; first owner playtest |
| 19:30 | M4: factories, technology, polish; then feature freeze |
| 20:30 | Final checks on the live site; article draft ready |
| 22:00 | Owner has published the article |
| 22:30 | Owner has submitted the form, leaving about 90 minutes spare |

Only the owner can do these: playtest, publish on Builder Center, and submit the form.

## Limitations and open risks

- No game has been simulated. Balance figures are arithmetic, and W0 is a synthetic proxy.
- Session length rests on an assumed 10 to 20 s per human action.
- The Challenge 1 and 2 status is unknown to this record.
