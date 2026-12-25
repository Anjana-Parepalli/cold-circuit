# Cold Circuit — Development Record

Implementation handoff and decision record. Rules and goals live in `CLAUDE.md`; experiment detail lives in `EXPERIMENTS.md`.

## Status (2026-12-25)

- **M0 done:** requirements review, workload estimate (W0), architecture and system design below. Approved by the owner in `CLAUDE.md` §10, with corrections to maps and occupancy that are folded in here.
- **In progress:** M1 headless engine.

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

## System architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React UI] --> Engine1[Rules engine]
    UI --> AI1[AI policies]
    AI1 --> Engine1
  end
  subgraph AWS["AWS, ap-south-1"]
    CF[CloudFront] -->|static files| S3[(S3, private)]
    CF -->|/api/*| GW[API Gateway HTTP API]
    GW --> L[Lambda: replay and verify]
    L --> E2[Same engine and AI]
    L --> DB[(DynamoDB: records, leaderboard, statistics)]
  end
  Node[Node experiments and tests] --> E3[Same engine and AI]
  Browser -->|HTTPS| CF
```

The game needs only the static files. If the API is down, play continues and only the record is lost.

| Module | Contents | May import |
|---|---|---|
| `engine/` | Config, seeded RNG, maps, state, validation, transitions | nothing outside `engine/` |
| `ai/` | Policies: a pure function of public state, seat and a private RNG | `engine/` |
| `match/` | Match driver, replay format, verification | `engine/`, `ai/` |
| `web/` | React UI | all of the above |
| `cloud/` | Lambda handler, DynamoDB access, templates, deploy script | `match/`, `engine/` |
| `experiments/` | Headless runners | `match/`, `ai/`, `engine/` |
| `tests/` | `node --test` suites | everything |

Node 24 runs the TypeScript files directly, so tests and experiments need no build step.

## System design

**State.** `GameState` is plain JSON: static map, remaining deposits, factions, robots, sites (HQ and factories), order, turn pointers, round, cycle, event, RNG word, result. `apply(state, action)` returns a new state and a list of events for the log and animations. It never changes its input. An invalid action throws before anything is copied.

**Public view.** `observe(state)` removes the RNG word. Policies and the UI receive only this view.

**Actions.** `move`, `attack`, `boost`, `build`, `construct`, `dismantle`, `research`, `pass`. One function, `validate`, decides legality; `legalActions` lists what it accepts. Movement range, AI routing and UI highlights all come from the same `reachable` function.

**Randomness.** The match seed is split into independent streams: map, faction order, events, and one per AI decision (seed, turn number, seat). An AI can therefore change without shifting the weather.

```mermaid
flowchart TD
  T[Active faction acts] --> K{HQ destroyed?}
  K -->|yes| X[Loot, remove entities] --> V1{One faction left?}
  V1 -->|yes| WIN[Victory]
  V1 -->|no| N
  K -->|no| N{Survivor still to act this cycle?}
  N -->|yes| T
  N -->|no| C1[1 Passive income and extraction]
  C1 --> C2[2 Upkeep and starvation counters]
  C2 --> C3[3 Production and spawning]
  C3 --> C4[4 Starvation eliminations]
  C4 --> V2{Survivors?}
  V2 -->|one| WIN
  V2 -->|none| ST[Stalemate]
  V2 -->|more| R{Fifth cycle?}
  R -->|no| T
  R -->|yes| M{Round limit reached?}
  M -->|yes| ST
  M -->|no| D[Next round: flip day and night, draw event] --> T
```

**Replay format.** `{v, seed, map, seat, rivals, actions}`: rules version, match seed, map name, human seat, the three rival policy names and the human's actions only. The server builds the configuration from `v`, regenerates the map, recomputes every AI turn and rejects the record on the first illegal action. The replay ends when the match does, or when the human is eliminated. Limits: 16 KB body, at most 5 × 15 human actions.

**API** (same origin, `/api/*`):

| Route | Purpose |
|---|---|
| `POST /api/matches` | Verify a replay and store it. Idempotent: the record id is a hash of the replay. |
| `GET /api/records` | Leaderboard and totals. |

**DynamoDB** (one table, on demand): `MATCH#<id>` for the record, `BOARD#<v>` with a sortable score key for the leaderboard, `STATS#<v>` for counters. One transaction writes all three, conditional on the match being new. Players pick a generated callsign from a fixed word list, so the site stores no free text and no personal data.

## Approaches

| | A. One TypeScript engine, runs in the browser | B. Python engine on Lambda |
|---|---|---|
| Shape | S3 and CloudFront serve the game. Rules and AI run in the page. When a match ends, the browser sends the seed and action list to Lambda, which replays them with the same engine and records the verified result in DynamoDB for a public leaderboard. | React page; every action goes through API Gateway to Lambda, with the match stored in DynamoDB. |
| Strengths | One rules implementation for browser, experiments and Lambda. No wait per action. The game stays playable if the API fails. | Familiar from the previous project. Server is authoritative from day one, which suits multiplayer. |
| Costs | Less AWS surface to write about. Multiplayer later needs the engine hosted on a server, which the replay function already demonstrates. | Two languages, a state codec, session storage and concurrency control before the first playable match. Highest deadline risk. |

**Decision: A, approved by the owner on 2026-12-25.** Deterministic replay is already a requirement (CLAUDE.md §4), so verification adds little work and gives AWS a real job.

## Proposed answers to the open decisions (CLAUDE.md §6)

Approved as the experimental baseline, with the owner's corrections applied. Every number lives in `engine/config.ts`. Rows marked † were my call because neither document settled them.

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

**Map validity.** A generated map is accepted only if: all HQs share one connected component even though HQs themselves block; every HQ has at least 3 passable neighbours; HQs stay mutually reachable when every deposit is occupied; each faction has one home fuel and one home scrap deposit within 4 steps; and nearest-rival distance and deposit access are balanced within set limits. Otherwise the generator tries the next candidate from the same seed.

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
- The owner's Challenge 1 and 2 status is unknown to this record; it may affect eligibility.
- The browser knows the match seed, so a determined player could predict weather or retry seeds. Verification proves a match is legal and reproducible, not that a human played it unaided.
