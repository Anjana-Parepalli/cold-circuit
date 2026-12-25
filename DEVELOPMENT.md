# Cold Circuit — Development Record

Implementation handoff and decision record.

| Document | Content |
|---|---|
| [CLAUDE.md](CLAUDE.md) | Specification and approved direction |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | What runs where, trust, deployment, why the game runs in the browser |
| [docs/SYSTEM_DESIGN.md](docs/SYSTEM_DESIGN.md) | Engine, data model, turn flow, maps, AI formulas, experiments, proposed M3 frontend |
| [EXPERIMENTS.md](EXPERIMENTS.md) | Hypotheses and measured results |
| [README.md](README.md) | Overview and instructions |

## Status (2026-12-25, 14:00 IST)

| Milestone | State |
|---|---|
| M0 requirements, estimates, architecture, design | Done |
| M1 headless rules engine | Done |
| M2 economy, environment, AI, experiments | Done, **awaiting owner review** |
| M3 browser vertical slice | Not started. **Design proposed, awaiting approval** |
| M4 factories, technology, polish | Rules exist in the engine; no UI |
| M5 deployment, validation, article | Backend deployed early and checked; site, final validation and article to come |

**Process:** the owner reviews this file and `EXPERIMENTS.md` after every milestone, and the next one starts only after that. Said on 2026-12-25; it replaces "do not wait for routine approval between milestones" in `CLAUDE.md` §2.

**Current gate:** a design review by the owner and ChatGPT. No implementation, deployment or merge happens before explicit approval.

### Decisions needed

**Before M3 can start**

| # | Question | Recommendation |
|---|---|---|
| D1 | Accept the rule numbers `cc-2`? Contested fuel 160 (was 80), home fuel 40 (was 60), HQ health 50 (was 60). | Yes. With the old fuel amounts, staying home won about 43% of matches. With these it wins 25%, a fair share (X3, X4). |
| D2 | Keep the added **recycle** action (take apart your own robot for half its price, upkeep falls by 1)? | Yes. The gain was modest (recoveries 0.26 to 0.57 per match), but it is a starving player's only direct way to lower upkeep. |
| D3 | Accept that the browser knows the match seed, so a determined player could predict future weather? | Yes for this release. The fix is server-run matches, which is future work. |
| D4 | Fix the duplicate-record defect (R1 below) and redeploy the backend? | Yes, first thing in M3. It changes a few lines in `parseReplay`. |
| D5 | Include research and recycling in the M3 interface, and leave factories for M4? | Yes. Otherwise the human has fewer options than the AI, which researches regularly (about 6 technologies per four-AI match) but almost never builds factories. |
| D6 | Approve the proposed M3 design below? | Yes |

**Can wait until after the first human playtest**

| # | Question | Recommendation |
|---|---|---|
| D7 | HQ destruction causes only 17% to 23% of eliminations, against a target of 40%. Tune further? | Play first. The AI sees only one step ahead and may just be poor at sieges. |
| D8 | Keep the scoring formula and the public leaderboard? Both are my additions. | Keep both, and look at the formula again after playing. |
| D9 | Should technologies have prerequisites? They have none today. | Not for this release |
| D10 | Update `CLAUDE.md` §2 and §10, which still say not to wait for approval between milestones? | Yes. It contradicts the review gate. Only the owner edits that file. |

### Discrepancies found in the design review

Found by reading every source file against the specification and the earlier documents, then testing each suspicion. Nothing was changed in the code.

| # | Finding | Kind | Proposed action |
|---|---|---|---|
| R1 | **One match can be recorded several times.** The record id is a hash of the actions exactly as sent, so reordering or adding fields inside an action gives a new id. A test without AWS stored one match three times. | Defect, on the live backend | Rebuild each action from its known fields in `parseReplay`, add a test, redeploy (D4) |
| R2 | Through the same gap, arbitrary text inside an action is stored in DynamoDB. This record used to claim that no free text is stored. It is never displayed. | Defect | Same fix |
| R3 | `BASELINE` is described as exactly the approved numbers, but `recycleRefund: 0.5` was added to it after X1. | Code and documents disagree | Correct the comment, or set it to `null` if D2 is no |
| R4 | The comparison "43.8% before, 25.2% after" for stay-at-home play mixes two versions of the AI. The like-for-like figures are in X3: 42.9% to 21.7%, both at HQ 50. The conclusion still holds. | Overstated evidence | Corrected here and in the README |
| R5 | X1 and X2 cannot be rerun exactly, because the AI version they used was never committed. X3 and X4 reproduce exactly (290 of 290 sampled matches). | Reproducibility | In future, commit before running |
| R6 | `EXPERIMENTS.md` gives revision `ec21b63` for X1. The result files say `02a0ba6` with uncommitted changes, and they are right. | Record error | Left as it is, since the file is to be preserved. Add a correction if the owner agrees. |
| R7 | X4 says the AI "finds no use" for Bulwarks and factories. In fact its weights almost rule them out. | Misread evidence | Treat their value as unknown |
| R8 | `CLAUDE.md` §3 says future random outcomes are not revealed, and §5 says not to expose random state to clients. A game that runs in the browser cannot fully keep this. | Requirement against approved design | D3 |
| R9 | §10 asks for free movement at zero fuel to be tested for exploits. Tests cover that it is legal and that recovery works, but not whether staying at zero is a good strategy. | Gap in testing | Watch for it in the playtest |
| R10 | Earlier documents left out the `recycle` action and three map rules: HQs at least 5 steps apart, every deposit reachable, and at least 38% land. | Documentation | Corrected in the new documents |
| R11 | `experiments/cloud-smoke.ts` imports from `tests/`, against the stated module rules. | Structure | Move the recorder into `match/` during M3 |
| R12 | The Caldera map text says "frozen-over lake", though the lake cannot be crossed. Two code comments and one unused parameter are also misleading (`depositAccess`, `replayId`, `danger`). | Wording | Fix during M3 |

**Checked and found sound:** Chrome's and Safari's JavaScript engines produced identical results for 600 maps and 60 full matches. Firefox is untested.

### AWS deployment: backend live

- **URL:** https://dk8lykm3b87vq.cloudfront.net (stack `cold-circuit`, ap-south-1). It shows a placeholder page until M3; the match-record API behind it works (E12a).
- The live backend runs the candidate rules `cc-2` and has defect R1. Its address is not advertised in any game yet, and the leaderboard is empty.
- It was deployed before the owner paused deployments. Nothing has been deployed since.
- **Resolved fault:** the first three attempts failed with "S3 error: Access Denied" and "The security token included in the request is invalid". The cause was a stale `aws login` session: direct CLI calls still worked, but CloudFormation could not act with it. After the owner logged in again, the same read succeeded. If it returns, run `aws login` first.
- An organization policy denies CloudFormation in us-east-1. The design does not use that region.

## Submission facts (checked 2026-12-25)

Sources: the [Unstop listing](https://unstop.com/hackathons/aws-winter-league-2026-rajiv-gandhi-university-of-knowledge-technologies-rgukt-nuzvid-1820870) and the [submission form](https://forms.gle/yo2ZNy8Qcm9PMBi8A).

- Deadline: 25 December 2026, 23:59 IST (form and stage timeline). The listing's description still says 20 December; the form is newer and explicit.
- The form requires three things: **AWS Builder Center alias, live public URL, Builder Center article link**. It needs a Google sign-in. No repository or video is requested.
- The site must use at least one AWS service. The listing names creativity, meaningful AWS integration, functionality and documentation as important; no scoring rubric was found.
- Challenges 1 (Builder ID, student verification) and 2 (LinkedIn post) closed on 20 December. The listing says only eligible, verified submissions are evaluated.

## Findings from the requirements review

1. **Fairness is measured, not assumed.** The first draft argued for exact four-way symmetry on a square. The owner corrected this: footprints are irregular, and fairness is judged by path distances, deposit access and measured seat and turn-order bias (E02).
2. **The action budget sets the map size.** With one action per faction per cycle, a 12-round match gives the human 60 actions in total. Moving a squad of 3 across a 12-tile path at mobility 4 takes 9 of them; across 24 tiles, 18.
3. **A bigger fleet does not act more often.** It adds options, passive extraction and upkeep. Robot value must come from position and passive effects, so E05 matters more than the cap's exact value.
4. **"Per owner turn or per cycle" hardly matters for production.** Each surviving faction gets exactly one turn per cycle, so the two clocks differ by at most one step.
5. **HQ production belongs in P0** (adopted in CLAUDE.md §9). Factories are extra production sites running the same code.
6. **Zero fuel can deadlock.** If moving costs fuel and upkeep takes everything first, a starving faction can never reach a deposit. A recovery rule is needed (see the fuel rows below).

## Workload and resource estimates

Labels: **M** measured, **D** derived by arithmetic, **A** assumption.

### Interactive match

| Quantity | Value | Basis |
|---|---|---|
| Human actions, 8 / 12 / 16 rounds | 40 / 60 / 80 | D: rounds × 5 cycles |
| Session length, 12 rounds | 11 to 21 min with 2 AI opponents, 12 to 22 min with 3 | D from A: 10 to 20 s per human action, 0.6 s animation per AI turn |
| AI decision, 16×16, 8 robots | 0.05 ms Node, 0.42 ms CPython | M on a synthetic proxy (W0) |
| Real AI decision | 0.31 to 0.37 ms median, 7.9 ms worst | M (E11) |
| Decisions per match, 12 rounds | 180 with 3 factions, 240 with 4 | D |

### Headless experiments

| Quantity | Node | CPython | Basis |
|---|---|---|---|
| One match, 4 factions | 58 ms median | not built | M (E11) |
| 1,160 matches, 8 workers | 14 s | not built | M (X4) |

C++ is not justified.

### Cloud

Prices are ap-south-1 list prices recorded by the Frost & Foundry project on 2026-12-20, before credits.

| Quantity | Value | Basis |
|---|---|---|
| Page load | about 150 KB compressed | A; the previous frontend measured 102 KB |
| 10,000 page loads, data transfer | about $0.16 | D: $0.109 per GB |
| Verifying one finished match | 39 ms median, 94 ms worst on the laptop; replay 1.4 KB. On Lambda: 56 ms median, 195 ms worst | M (E11, E12a) |
| 10,000 verified matches | about $0.06 | D: Lambda, HTTP API and DynamoDB writes |
| Server round trip per action, if rules ran in Lambda | 81 ms median, 140 ms p95 | M in the previous project, from India |

Local AWS credentials work in ap-south-1, the account already serves a CloudFront site, and the Lambda concurrency limit is 1,000 (M, read-only checks).

## What has been built

- **`engine/`** (config, RNG, grid, maps, state, rules): the whole rule set, including factories, research and events. It has no dependencies.
- **`ai/policy.ts`**: one utility-based chooser with three rival styles (Warlord, Tycoon, Engineer), plus Turtle, random and passive controls for experiments.
- **`match/`**: match driver, replay format and verification, scoring, callsigns.
- **`cloud/`**: Lambda handler, DynamoDB store, CloudFormation template, deploy script. Checked live by `experiments/cloud-smoke.ts`.
- **`experiments/`**: plans, parallel runner, performance measurement.

### Test results (2026-12-25)

`npm test`: 42 tests, all passing. `npm run typecheck`: clean. They cover every item in `CLAUDE.md` §8, including friendly and enemy blockers, sealed corridors, irregular maps, eliminations mid-cycle, blocked spawning, starvation recovery, simultaneous starvation and altered replays. Map tests generate 20 seeds for each of the four maps.

**Not tested:** anything in a browser, and the backend under load. No human has played a match.

### Decisions made during M1 and M2

- `BASELINE` holds the approved numbers plus the recycling refund (R3). `RELEASE` holds the candidate rules. Replays name a rules version, and the server accepts only released ones.
- The release uses four map types with irregular outlines: Basin, Caldera (a ring around a lake), Crossing (four headlands and a hub) and Shards (broken coast).
- The template is plain CloudFormation instead of SAM. The change was made while chasing the login fault and turned out not to be its cure; it stays because it works and needs no transform.
- Policies act on public state and a private random stream, so the server can recompute every AI turn.

## Architecture and system design

These sections moved to [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/SYSTEM_DESIGN.md](docs/SYSTEM_DESIGN.md) on 2026-12-25, so that each fact is kept in one place.

## Approaches

| | A. One TypeScript engine, runs in the browser | B. Python engine on Lambda |
|---|---|---|
| Shape | S3 and CloudFront serve the game. Rules and AI run in the page. When a match ends, the browser sends the seed and action list to Lambda, which replays them with the same engine and records the verified result in DynamoDB for a public leaderboard. | React page; every action goes through API Gateway to Lambda, with the match stored in DynamoDB. |
| Strengths | One rules implementation for browser, experiments and Lambda. No wait per action. The game stays playable if the API fails. | Familiar from the previous project. Server is authoritative from day one, which suits multiplayer. |
| Costs | Less AWS surface to write about. Multiplayer later needs the engine hosted on a server, which the replay function already demonstrates. | Two languages, a state codec, session storage and concurrency control before the first playable match. Highest deadline risk. |

**Decision: A, approved by the owner on 2026-12-25.** Deterministic replay is already a requirement (CLAUDE.md §4), so verification adds little work and gives AWS a real job.

## Proposed answers to the open decisions (CLAUDE.md §6)

Approved as the experimental baseline, with the owner's corrections applied. Recycling is the exception: it was added later and awaits decision D2. Every number lives in `engine/config.ts`. The table shows the baseline; the candidate rules `cc-2` change HQ health to 50, home fuel to 40 and contested fuel to 160. Rows marked † were my call because neither document settled them.

| Topic | Rule |
|---|---|
| Factions | 4 by default (1 human, 3 AI). The engine accepts 3 or 4. |
| Map | 15×15 backing array with an irregular footprint. Void, mountain and water are impassable. Generated from a seed and a map name, then checked (see "Map validity"). |
| Turn order | One seeded order for the whole match; eliminated factions are skipped. If the last faction to act is eliminated before its turn, the cycle ends after the last survivor acts. |
| Movement | Every passable tile costs 1. **Every robot and structure blocks, friendly or not.** |
| Range modifiers | Base mobility, +1 Treads, −1 Blizzard, never below 1. |
| Passive income, stocks | Start with 40 fuel and 40 scrap; 3 fuel and 2 scrap per cycle. |
| Upkeep per cycle | 1 + robots + floor(completed rounds ÷ 2) + 1 at night + 2 in a Cold Snap − 1 with Burners, never below 1 †. |
| Extraction | 4 per cycle (+1 Drills), never more than remains. Boost adds 2 to that robot's next extraction, live fuel deposits only, no stacking; moving away loses it †. |
| Empty deposit | Becomes ordinary ground. |
| Fuel cost of actions | Move 1, attack 1, everything else 0. |
| Emergency movement | At exactly zero fuel a robot may move 1 tile free. Attacks need fuel. |
| Starvation | Unpaid upkeep takes the remaining fuel, adds 1 to the counter and skips that faction's production step. Paid upkeep removes 1. Elimination at 5. |
| Damage | max(1, base + Rounds − falloff − shield − Plating). |
| Shield and Plating | Reduce damage to robots only, not to structures †. A Bulwark covers itself and its four neighbours; several do not stack. |
| Robots (HP / move / range / damage / scrap / cycles) | Harvester 10/3/1/2/20/2; Raider 14/4/1/5/25/2; Mortar 8/2/2–5/6/40/3, falloff 1 per tile beyond 3, needs research; Bulwark 20/3/1/2/35/3. |
| Starting fleet | Harvester next to the HQ on the side of its home fuel; Raider and Bulwark two steps out, towards the middle †. |
| Structures | HQ 60 HP. Factory 25 HP, 50 scrap, cap 2, built by a Harvester on an adjacent free tile that is not a live deposit †. |
| Recycling (not approved, D2) | One action; removes one of your own robots anywhere, returns half its scrap price rounded down. |
| Dismantling | One action; returns half the factory's scrap †. An HQ cannot be dismantled. |
| Production | One order per site, paid at the start, no refund. The cycle in which it is ordered counts as the first †. |
| Spawning | In the cycle the order finishes, on the first free passable neighbour in the order north, east, south, west †; otherwise it waits and tries again each paid cycle. Sites are processed by faction order, then age †. |
| Robot cap | 8, counting orders in progress. Losing a site frees its slot. |
| Technology | Scrap only, one action, each once: unlock Mortar; Treads +1 mobility; Drills +1 extraction; Rounds +1 damage; Plating −1 damage taken; Burners −1 upkeep. |
| Events | Clear; Blizzard (mobility −1, Mortar range −1); Cold Snap (upkeep +2). Chance 25% by day (15 / 10) and 55% at night (30 / 25) †. Round 1 is always clear †. |
| HQ destroyed | The attacker takes half of each reserve, rounded down. The loser's robots, structures and orders are removed. |
| Starved out | No loot; removal is the same. |
| Simultaneous elimination | Only starvation can do this. If nobody is left, the match is a stalemate. |
| Maximum rounds | 15. Passive effects and victory resolve first; no event is drawn for a round that will not be played. |

**Map validity.** A generated map is accepted only if: all HQs share one connected component even though HQs themselves block; every HQ has at least 3 passable neighbours; HQs stay mutually reachable when every deposit is occupied; each faction has one home fuel and one home scrap deposit within 4 steps; and nearest-rival distance and deposit access are balanced within set limits. The full list, with limits, is in [docs/SYSTEM_DESIGN.md §7](docs/SYSTEM_DESIGN.md#7-map-generation-and-fairness-checks). Otherwise the generator tries the next candidate from the same seed.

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

- All balance evidence is AI against AI. Human playtesting has not happened.
- The AI builds almost no factories (0.02 per match) or Bulwarks (0.04), so their value is untested (E06, E07). The Warlord style is the weakest, at 17.5% against a par of 25%.
- The robot cap of 8 is untested: the AI styles never aim for more than 7 robots.
- E07, E08, E09 and E10 have not been run, and E12 only as a sequential check (E12a). E02 has only a coarse check per map.
- Session length rests on an assumed 10 to 20 s per human action.
- The owner's Challenge 1 and 2 status is unknown to this record; it may affect eligibility.
- The browser knows the match seed, so a determined player could predict weather or retry seeds. Verification proves a match is legal and reproducible, not that a human played it unaided.

## Proposed M3 design (not implemented)

The full design, with diagrams, is in [docs/SYSTEM_DESIGN.md §10](docs/SYSTEM_DESIGN.md#10-proposed-m3-frontend).

- **Shape:** one React page. A match controller is the only owner of the full state. The board, panels and log receive the public view and send back actions.
- **No rules in the interface:** highlights, disabled buttons and the fuel outlook come from the engine's own functions.
- **Rivals** run on the main thread, paced at about 0.6 s per turn, with a skip button.
- **Records:** the finished match is sent to the existing API. If that fails, the game still shows the result and offers a retry.
- **Resume:** the unfinished replay is kept in the browser and replayed on return.
- **Order of work:** (1) fix R1 with a test, (2) controller with tests, (3) board and selection, (4) panels, (5) results and API, (6) a complete match in a real browser, (7) publish after approval.
- **Done when** a person can finish a match against three rivals at the public URL, can see why any action is unavailable, gets a clear result, and the match is recorded.

## Next

Stopped for the design review. Work resumes only when the owner approves D1 to D6 or changes them.
