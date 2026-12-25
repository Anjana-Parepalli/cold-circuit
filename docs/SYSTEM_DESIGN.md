# Cold Circuit: High-Level System Design

How each part works inside, as built and live on 25 December 2026: milestone M3b, the changes from the owner's playtest, and online multiplayer. What runs where, and why, is in [ARCHITECTURE.md](ARCHITECTURE.md). The design before M3b is in Git at commit `4857376`.

**Colours:** blue is built and tested, green also runs on AWS.

**Numbers:** values are for `cc-4`, the rules in `RELEASE`, unless a line says otherwise. `cc-4` holds the owner's decisions after the second playtest. It is an experimental configuration, not final balance. All numbers live in [`engine/config.ts`](../engine/config.ts).

| Section | Content |
|---|---|
| [1](#1-module-decomposition-and-dependencies) | Modules and dependencies |
| [2](#2-inside-the-game-engine) | Inside the engine |
| [3](#3-game-state-data-model) | Game-state data model and invariants |
| [4](#4-game-mechanics-and-how-they-interact) | Mechanics and how they interact |
| [5](#5-action-validation-and-state-transition) | Validating and applying an action |
| [6](#6-turns-cycles-and-rounds) | Turns, cycles and rounds |
| [7](#7-map-generation-and-fairness-checks) | Map generation and fairness |
| [8](#8-ai-architecture) | AI: features, formulas, weights, cost |
| [9](#9-headless-experiments) | Headless experiments |
| [10](#10-match-sessions) | Match sessions: functions, types, API, storage, access |
| [11](#11-browser-game) | Browser game |
| [12](#12-sequence-one-online-action-including-a-lost-reply), [13](#13-sequence-start-finish-and-resume) | Sequences: an online action, start, finish, resume |
| [14](#14-replays-and-reports) | Replays and reports |

---

## 1. Module decomposition and dependencies

```mermaid
flowchart BT
  subgraph engine["engine/"]
    config["config.ts<br/>all numbers"]:::live
    rng["rng.ts<br/>where random numbers come from"]:::live
    grid["grid.ts<br/>tiles, distance, BFS"]:::live
    maps["maps.ts<br/>generate and check maps"]:::live
    state["state.ts<br/>state types, new match, forecast"]:::live
    rules["rules.ts<br/>legality and transitions"]:::live
  end
  policy["ai/policy.ts<br/>choose an action"]:::live
  drive["match/match.ts<br/>one AI turn, whole AI matches"]:::live
  session["match/session.ts<br/>open, step, rebuild, audit"]:::live
  small["match/action.ts, report.ts<br/>strict parser, statistics"]:::live
  local["match/local.ts, replay.ts<br/>matches on this device"]:::live
  cloud["cloud/<br/>handler, store, keyed randomness"]:::live
  exp["experiments/<br/>run, metrics, analyse"]:::built
  web["web/<br/>browser game"]:::live

  maps --> grid
  maps --> rng
  state --> maps
  rules --> state
  policy --> rules
  drive --> policy
  session --> drive
  session --> small
  local --> session
  cloud --> session
  exp --> drive
  web --> local
  web -->|"read-only helpers"| rules
  classDef built fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef live fill:#dcfce7,stroke:#15803d,color:#052e16
```

**Arrows** mean "imports from", drawn upwards from the foundation. For readability, only the nearest dependency is drawn. The green files under `engine/`, `ai/` and `match/` run in two places: in Lambda for online matches and in the browser for local ones.

| Module | Responsibility | Main exports |
|---|---|---|
| `config.ts` | Types and values of every tunable number | `Config`, `BASELINE`, `CC2`, `CC3`, `RELEASE` |
| `rng.ts` | The `Chance` interface and its seeded version | `Chance`, `seeded`, `shuffle` |
| `grid.ts` | Tile geometry and breadth-first search (BFS) | `GameMap`, `neighbours`, `manhattan`, `distances`, `pathTo` |
| `maps.ts` | Four kinds of irregular map, plus validity checks | `generateMap`, `checkMap` |
| `state.ts` | What a match is, and questions about it | `GameState`, `Action`, `newMatch`, `upkeepParts`, `forecast` |
| `rules.ts` | What is allowed and what happens | `validate`, `legalActions`, `apply`, `reachable`, `damageTo`, `GameEvent` |
| `policy.ts` | AI play | `POLICIES`, `STYLES`, `RIVALS` |
| `match.ts` | One AI turn, and complete AI matches | `aiAction`, `autoplay` |
| `action.ts` | Turns untrusted input into a clean action | `parseAction`, `sameAction` |
| `session.ts` | A match, with people or only watched | `open`, `step`, `rebuild`, `audit`, `MatchSession` |
| `report.ts` | Outcome and statistics per faction; no score | `report`, `Report` |
| `replay.ts`, `local.ts` | Seed-based record of a local match, and playing one | `parseReplay`, `verify`, `localSession` |
| `keyed.ts` (in `cloud/`) | Secret randomness for online matches | `keyed` |

There are no classes for robots or factions, no event bus and no plug-in system. The engine is plain data plus functions.

---

## 2. Inside the game engine

```mermaid
flowchart TB
  IN["Action, GameState, Config"]:::io --> V
  subgraph R["apply, in rules.ts"]
    V["validate<br/>legal, or a reason"]:::built
    CP["copy<br/>never edit the input"]:::built
    EF["Action's effect<br/>move, strike, build, research"]:::built
    CV["checkVictory"]:::built
    AD["advance<br/>find the next faction"]:::built
    EC["endCycle<br/>income, upkeep, production, starvation"]:::built
    CV2["checkVictory again"]:::built
    DE["drawEvent<br/>weather for the new round"]:::built
    V -->|legal| CP --> EF --> CV
    CV -->|"no winner"| AD
    AD -->|"everyone has acted"| EC --> CV2
    CV2 -->|"fifth cycle, not the last round"| DE
  end
  Q["Shared questions<br/>reachable, inRange, damageTo,<br/>upkeep, extractionFor"]:::built
  V -.-> Q
  EF -.-> Q
  EC -.-> Q
  CV -->|winner| OUT
  AD -->|"someone still to act"| OUT
  CV2 -->|otherwise| OUT
  DE --> OUT["New GameState and GameEvent list"]:::io
  classDef built fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef io fill:#f3f4f6,stroke:#374151,color:#111827
```

**Solid arrows** show the order of work inside one call to `apply`. **Dashed arrows** mean "asks". Grey boxes are data going in or out.

**Design rules the code follows**

- **One authority for each question.** `validate` alone decides legality, and `reachable` alone decides where a robot can go. The AI uses the same functions, and so does the interface.
- **The input is never changed.** `apply` validates first, then copies the changing parts. The static map is shared, not copied.
- **Two outputs.** The new state is the truth. The event list says what happened, for the log and animations, and is never needed to rebuild state.
- **Config is always passed in.** The state does not contain the rules version or the match seed, so whoever stores a match must store both beside it. `Replay` and `Session` do.

**Randomness.** The engine never makes random numbers itself. It asks a `Chance` object ([`engine/rng.ts`](../engine/rng.ts)) and names what the number is for, so using more of them in one place never shifts another:

| Label | Decides | Drawn |
|---|---|---|
| `map`, name, size, factions, attempt | Terrain, HQs, deposits | Before the match |
| `order` | Turn order | Before the match |
| weather, round | Weather of that round | When the round starts |
| `ai`, turn, seat | Small variation in one AI decision | During that decision |

| Source | Used for | Property |
|---|---|---|
| `seeded(seed)` | Local matches, tests, experiments | Repeatable from a 32-bit seed. **Keeps no secrets**: the seed can be worked out from the public map. Weather reproduces the old single stream exactly, so stored experiments still match. |
| `keyed(key)`, in [`cloud/keyed.ts`](../cloud/keyed.ts) | Online matches | HMAC-SHA-256 with a 256-bit key per match. Labels are encoded as JSON, so two different labels can never look alike. Each round's weather is a separate draw. |

The state holds no random number at all, so a view of it cannot leak one.

---

## 3. Game-state data model

```mermaid
erDiagram
  GameState ||--|| GameMap : "played on"
  GameState ||--|{ Faction : "has 3 or 4"
  GameState ||--o{ Robot : "contains"
  GameState ||--|{ Site : "contains"
  GameState ||--o| Result : "ends with"
  GameMap ||--|{ Deposit : "places"
  Faction ||--o{ Robot : "owns up to 8"
  Faction ||--o{ Site : "owns 1 HQ, up to 2 factories"
  Site ||--o| Order : "is building"

  GameState {
    int_list remaining "units left per deposit"
    int_list order "seats in turn order"
    int slot "position in order"
    int round "from 1"
    int cycle "0 to 4"
    int turn "actions so far"
    string event "weather this round"
    int nextId "next entity id"
  }
  GameMap {
    string name
    int size "15"
    int_list terrain "void, snow, mountain, water"
    int_list hqs "tile per seat"
  }
  Deposit {
    int pos
    string kind "fuel or scrap"
    int amount "initial amount"
    int home "seat, or null if contested"
  }
  Faction {
    int id "same as seat"
    bool alive
    int fuel
    int scrap
    list techs
    int starvation "0 to 5"
    record out "how and when eliminated"
  }
  Robot {
    int id
    int owner
    string type
    int pos
    int hp
    bool boosted
  }
  Site {
    int id
    int owner
    string kind "hq or factory"
    int pos
    int hp
  }
  Order {
    string type "robot type"
    int left "cycles left"
  }
  Result {
    string kind "victory or stalemate"
  }
```

**Lines** are relationships, and the symbols at each end show how many. Source: [`engine/state.ts`](../engine/state.ts) and [`engine/grid.ts`](../engine/grid.ts).

**Representation.** The whole state is plain JSON of about 3.3 KB. A tile is a single number, `y × size + x`. Robots and sites are flat lists that point to their owner by seat number. Deposits never change; the shrinking amounts are kept separately in `remaining`, so the map can be shared between states.

**Occupancy.** There is no occupancy grid that could fall out of step. A tile is occupied when some robot or site has that `pos` (`occupied`, `robotAt`, `siteAt`). With at most 32 robots on the board (8 for each of 4 factions), scanning the lists is cheap.

**Configuration.** `Config` holds every number, including full tables for robots and technologies. Four sets exist. The three older ones are frozen; technologies and effects that they do not define do not exist in them.

| Set | Meaning | Differences |
|---|---|---|
| `BASELINE` (`cc-1`) | The first approved numbers (now summarized in CLAUDE.md §4), **plus `recycleRefund: 0.5`**, which was added after experiment X1 and approved later (D2) | None |
| `CC2` (`cc-2`) | Experimental configuration D1. Kept for earlier experiments and for matches that began under it | HQ health 50 (was 60), home fuel 40 (was 60), contested fuel 160 (was 80) |
| `CC3` (`cc-3`) | After the first playtest. Kept for matches that began under it | As `cc-2`, with linked technologies |
| `RELEASE` (`cc-4`) | Current experimental configuration, used by the game; not final balance | As `cc-3`, with 25 rounds, Raider health 15 and the pack bonus, salvage, and five more technologies (4) |

**Invariants.** None is asserted while playing. Each holds because of how the code is written, and tests check it.

| Always true | Kept by | Checked in |
|---|---|---|
| At most one robot or structure per tile | `reachable`, `validate` (construct), `produce` | Invariant test* |
| Everything stands on snow | `distances`, `passable` | Invariant test* |
| Fuel and scrap are whole numbers, never negative | Cost checks in `validate`, shortfall branch in `endCycle` | Invariant test* |
| Deposits never go below zero or above their start | `extractionFor` takes at most what remains | Invariant test*, conservation test |
| Robots plus orders never exceed the cap of 8 | `canBuild` counts both | Invariant test*, cap test |
| Eliminated factions own nothing | `eliminate` | Invariant test* |
| One order per site | `validate` (build) | Production tests |
| Illegal actions change nothing | `apply` validates before copying | "invalid actions throw and change nothing" |
| The state carries no source of randomness | Random numbers come from `Chance`, passed to `apply` | "the state carries no source of randomness", leak test |

\* "invariants hold through random and skilled play" in [`tests/match.test.ts`](../tests/match.test.ts) checks after every action, on all four maps, with 3 and 4 factions.

---

## 4. Game mechanics and how they interact

```mermaid
flowchart TB
  DEP["Deposits<br/>finite fuel and scrap"]:::eco
  SCRAP["Scrap reserve"]:::eco
  FUEL["Fuel reserve"]:::eco
  UPK["Upkeep, every cycle"]:::eco
  STARVE["Starvation counter"]:::eco
  SITE["Production<br/>HQ and factories"]:::prod
  FLEET["Robots"]:::prod
  TECH["Technology"]:::tech
  ENV["Environment<br/>night, weather, passing rounds"]:::env
  FIGHT["Combat"]:::war
  OUT["Elimination"]:::war

  DEP -->|"Harvesters extract"| SCRAP
  DEP -->|"Harvesters extract"| FUEL
  SCRAP -->|"pays for robots"| SITE
  SCRAP -->|"pays for research"| TECH
  SITE -->|"builds over cycles"| FLEET
  TECH -->|"improves"| FLEET
  FLEET -->|"each adds 1"| UPK
  FUEL -->|"pays"| UPK
  ENV -->|"raises"| UPK
  ENV -->|"Blizzard slows robots,<br/>shortens Mortars"| FLEET
  FLEET -->|"move and attack,<br/>1 fuel each"| FIGHT
  FIGHT -->|"HQ falls: attacker takes<br/>half the reserves"| OUT
  UPK -->|"unpaid: adds 1,<br/>pauses production"| STARVE
  STARVE -->|"reaches 5"| OUT
  classDef eco fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef prod fill:#ede9fe,stroke:#6d28d9,color:#2e1065
  classDef tech fill:#ccfbf1,stroke:#0f766e,color:#042f2e
  classDef env fill:#f3f4f6,stroke:#374151,color:#111827
  classDef war fill:#fee2e2,stroke:#b91c1c,color:#450a0a
```

**Arrows** mean "affects", with the effect on the label. All of this is built. Colours here mark the area: blue economy, purple production, teal technology, grey environment, red conflict.

**The central tension is fuel.** More robots mean more options but higher upkeep. Home deposits run out, so a faction has to hold contested ones, and that leads to fighting.

| Mechanic | Rule | Function |
|---|---|---|
| Income per cycle | 3 fuel and 2 scrap, plus 4 per Harvester on a live deposit (+1 Drills, +2 if boosted, fuel only) | `endCycle`, `extractionFor` |
| Upkeep per cycle | 1 + robots + ⌊(round − 1) ÷ 2⌋ + 1 at night + 2 in a Cold Snap − 1 with Burners, at least 1. Winter Gear cancels the Cold Snap part. | `upkeep` |
| Action cost | Move 1 fuel, attack 1 fuel, everything else none | `apply`, `strike` |
| Zero fuel | One free step, no attacks. Income continues. | `moveBudget`, `validate` |
| Starvation | Unpaid: +1, fuel drops to 0 and production pauses. Paid: −1. Out at 5. | `endCycle` |
| Damage | max(1, base + Ballistics II 1 + pack − max(0, distance − 3) − shield 2 − Plating 1 or Walls 1). Shield and Plating protect robots only, Reinforced Walls structures only. | `power`, `damageTo` |
| Pack | A Raider beside another Raider of its faction does 1 more damage, 2 more with Pack Tactics. It counts once, however many stand there, and not diagonally. | `packBonus` |
| Salvage | Destroying a robot in an attack pays a quarter of its price, rounded down: Harvester 5, Raider 6, Mortar 10, Bulwark 8. Nothing for robots lost with their faction. | `strike` |
| Shield | Covers a Bulwark and its four neighbours. Several do not stack. | `shielded` |
| Production | Paid at the start, one order per site. Appears on the first free neighbour in the order north, east, south, west, or waits. | `produce` |
| HQ destroyed | Attacker takes half of each reserve, rounded down. The loser's pieces disappear. | `strike`, `eliminate` |
| Recycle | One action; removes your own robot and returns half its price | `apply` |

| Robot | Health | Move | Range | Damage | Scrap | Cycles | Special |
|---|---:|---:|---|---:|---:|---:|---|
| Harvester | 10 | 3 | 1 | 2 | 20 | 2 | Extracts, builds factories |
| Raider | 15 | 4 | 1 | 5 | 25 | 2 | Hits harder in pairs |
| Mortar | 8 | 2 | 2 to 5 | 6 | 40 | 3 | Needs Ballistics I; reaches 6 with Ballistics III |
| Bulwark | 20 | 3 | 1 | 2 | 35 | 3 | Shields neighbours |

Technologies under `cc-4` (`TechDef.needs`, checked by `validate`):

```mermaid
flowchart TB
  B1["Ballistics I, 30 scrap<br/>unlocks the Mortar"]:::live --> B2["Ballistics II, 35 scrap<br/>attacks do 1 more damage"]:::live
  T1["Ice Treads, 30 scrap<br/>robots move 1 tile further"]:::live --> T2["Plating, 35 scrap<br/>robots take 1 less damage"]:::live
  D1["Deep Drills, 30 scrap<br/>Harvesters extract 1 more"]:::live --> D2["Lean Burners, 25 scrap<br/>upkeep costs 1 less fuel"]:::live
  B2 --> P["Pack Tactics, 40 scrap<br/>paired Raiders do 1 more damage"]:::live
  T2 --> P
  T2 --> W["Winter Gear, 40 scrap<br/>weather has no effect on you"]:::live
  D2 --> W
  B2 --> B3["Ballistics III, 45 scrap<br/>Mortars reach 1 tile further"]:::live
  T2 --> R["Reinforced Walls, 35 scrap<br/>structures take 1 less damage"]:::live
  D2 --> A["Rapid Assembly, 45 scrap<br/>orders finish 1 cycle sooner"]:::live
  classDef live fill:#dcfce7,stroke:#15803d,color:#052e16
```

**Arrows** mean "must be known before"; with two arrows, both are needed. `cc-3` has only the upper six. Under `cc-2` those six had no links, and Ballistics II was called Heavy Rounds.

---

## 5. Action validation and state transition

```mermaid
flowchart TD
  A["apply(state, config, action, chance)"]:::built --> M{"Match over?"}:::built
  M -->|yes| X["Throw IllegalAction<br/>nothing changed"]:::bad
  M -->|no| T{"Which action?"}:::built
  T -->|"move, attack,<br/>boost, recycle"| V1["Own robot, fuel,<br/>reach or range"]:::built
  T -->|"build, dismantle"| V2["Own site, scrap,<br/>technology, robot cap"]:::built
  T -->|construct| V3["Harvester, scrap,<br/>free tile, factory cap"]:::built
  T -->|"research, pass"| V4["Scrap,<br/>not known yet"]:::built
  V1 & V2 & V3 & V4 --> OK{"All conditions met?"}:::built
  OK -->|no| X
  OK -->|yes| C["Copy the state"]:::built
  C --> F["Pay the cost, apply the effect,<br/>record events"]:::built
  F --> N["turn + 1"]:::built
  N --> W{"One faction left?"}:::built
  W -->|yes| R["Set the result"]:::built
  W -->|no| AD["advance: next faction,<br/>or end the cycle"]:::built
  classDef built fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef bad fill:#fee2e2,stroke:#b91c1c,color:#450a0a
```

**Arrows** show the order of steps. All of it is in [`engine/rules.ts`](../engine/rules.ts).

**Action contracts** (`Action` in `state.ts`). The active faction is implied, so an action cannot claim to be from someone else.

| Action | Fields | Legal when | Fuel | Scrap |
|---|---|---|---:|---|
| `move` | `unit`, `to` | Own robot, and `reachable` includes the tile | 1, or 0 at zero fuel | |
| `attack` | `unit`, `target` (a tile) | Own robot, a rival on the tile, Manhattan distance within range | 1 | |
| `boost` | `unit` | Harvester on a live fuel deposit, not boosted yet | 0 | |
| `build` | `site`, `robot` | Own site with no order, technology known, below the robot cap | 0 | Robot price |
| `construct` | `unit`, `at` | Harvester beside a free tile without a live deposit, fewer than 2 factories | 0 | 50 |
| `dismantle` | `site` | Own factory | 0 | Returns 25 |
| `recycle` | `unit` | Own robot | 0 | Returns half the price |
| `research` | `tech` | Not researched yet, prerequisite known | 0 | Price |
| `pass` | | Always | 0 | |

**Movement.** `reachable` runs a BFS from the robot, limited by its mobility. Every other robot and structure blocks, friendly or not. It returns the number of steps to each tile, or −1. Moving also cancels a boost.

**`validate` and `legalActions` agree in both directions.** A test compares them during 120 turns of random play.

---

## 6. Turns, cycles and rounds

```mermaid
flowchart TD
  T["Active faction takes one action"]:::built --> K{"Did an HQ fall and<br/>leave one faction?"}:::built
  K -->|yes| WIN["Victory"]:::done
  K -->|no| N{"Another survivor<br/>still to act this cycle?"}:::built
  N -->|"yes, skipping the eliminated"| T
  N -->|no| C1["1. Income and extraction"]:::built
  C1 --> C2["2. Upkeep and starvation counters"]:::built
  C2 --> C3["3. Production, for those who paid"]:::built
  C3 --> C4["4. Starvation eliminations, all together"]:::built
  C4 --> V{"Survivors?"}:::built
  V -->|one| WIN
  V -->|none| ST["Stalemate: all starved"]:::done
  V -->|"two or more"| F{"Fifth cycle of the round?"}:::built
  F -->|no| T
  F -->|yes| L{"Round 25 finished?"}:::built
  L -->|yes| ST2["Stalemate: round limit"]:::done
  L -->|no| D["New round: day or night flips,<br/>weather is drawn"]:::built
  D --> T
  classDef built fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef done fill:#e5e7eb,stroke:#374151,color:#111827
```

**Arrows** show what happens next. Functions: `advance`, `endCycle`, `checkVictory`, `drawEvent`.

- **Turn:** one action by one faction. **Cycle:** one turn for each survivor. **Round:** five cycles.
- **Turn order** is shuffled once before the match and then fixed.
- **Odd rounds are day, even rounds are night.** Round 1 always has clear weather.
- **Weather odds:** Blizzard 15% and Cold Snap 10% by day; 30% and 25% at night.
- **A two-cycle robot ordered this cycle appears at the end of the next one**, because the ordering cycle counts.
- **Fuel arrives before upkeep is due**, so income from this cycle can pay this cycle's bill.
- **No weather is drawn after the match ends**, which keeps replays exact.

---

## 7. Map generation and fairness checks

```mermaid
flowchart TD
  IN["Map name, seed, config"]:::io --> A["Attempt n: own random stream"]:::built
  A --> F["footprint<br/>outline and terrain from smooth noise"]:::built
  F --> LM["largestLandmass<br/>smaller islands become void"]:::built
  LM --> Q1{"Land at least 38%<br/>of the 15 by 15 array?"}:::built
  Q1 -->|yes| H["placeHqs<br/>spread far apart, 6 tries, keep the best"]:::built
  H --> SH["Shuffle which seat gets which HQ"]:::built
  SH --> D["placeDeposits<br/>home first, then contested"]:::built
  D --> CH{"checkMap: all rules hold?"}:::built
  CH -->|yes| OUT["Accepted map"]:::io
  Q1 -->|no| NX["Next attempt, up to 4000"]:::built
  H -->|"no room"| NX
  D -->|"no valid tile"| NX
  CH -->|no| NX
  NX --> A
  classDef built fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef io fill:#f3f4f6,stroke:#374151,color:#111827
```

**Arrows** show the order of steps, and every failure leads to the next attempt. The same name, seed and config always give the same map. Source: [`engine/maps.ts`](../engine/maps.ts).

**The four maps.** The 15 by 15 array is only storage; the playable shape is whatever is snow.

| Map | Shape |
|---|---|
| Basin | Rough disc with scattered mountains and ponds |
| Caldera | Ring around a lake that cannot be crossed |
| Crossing | Four headlands joined by a central hub |
| Shards | Broken coast cut by channels |

**Placing deposits.** Each faction gets one fuel deposit 2 steps from its HQ and one scrap deposit 3 steps away. Then come 4 contested fuel and 3 contested scrap deposits. Each goes where the two nearest factions arrive at similar times, leaning towards the faction with the poorest access so far.

**`checkMap` accepts a map only if:**

| Check | Limit |
|---|---|
| Free tiles beside each HQ | At least 3 |
| Every rival HQ reachable, with HQs blocking | Required |
| Still reachable with every deposit occupied | Required |
| Home fuel and home scrap | Within 4 steps |
| Every deposit reachable by everyone | Required |
| Distance to nearest rival, between factions | Differs by at most 2 steps |
| Closest pair of HQs | At least 5 steps |
| Deposit access (sum of amount ÷ (2 + steps)) | Best at most 15% above worst |

**What this does not cover.** These are checks on empty terrain. Robots can still jam narrow passages during play. Fairness in play is measured separately: with four identical AIs over 300 matches, no seat or turn position was more than 2.4 points from 25% (X4). Single maps have too few matches to judge.

---

## 8. AI architecture

The AI scores every legal action once and takes the best. It does not look ahead, learn or use a language model. Source: [`ai/policy.ts`](../ai/policy.ts).

```mermaid
flowchart TD
  PS["Public state"]:::io --> SIT["Situation<br/>fuel runway, needs, alarm, intruders, danger"]:::built
  ST["Style<br/>weights for this rival"]:::io --> SIT
  PS --> LA["legalActions<br/>median 63, most 219"]:::built
  SIT --> PREY["prey<br/>which rival HQ to attack"]:::built
  SIT --> HP["harvestPlans<br/>best deposit per Harvester"]:::built
  PREY --> TF["targetsFor<br/>goals and routes per fighter"]:::built
  LA --> SC["Score each action<br/>one formula per action type"]:::built
  HP --> SC
  TF --> SC
  SC --> P{"Score above 0?"}:::built
  P -->|yes| J["Add a random 0 to 0.4"]:::built
  J --> B["Keep the highest"]:::built
  P -->|"no action qualifies"| PASS["Pass"]:::built
  B --> OUT["One action"]:::io
  PASS --> OUT
  classDef built fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef io fill:#f3f4f6,stroke:#374151,color:#111827
```

**Arrows** show information flowing towards the decision. The whole diagram runs inside `chooser`, once per AI turn.

**Fair play.** The AI receives the same state a human player sees, and must return an action that `validate` accepts. It has no hidden bonuses, and it does not single out the human.

### 8.1 What it measures first (`Situation`)

| Feature | Definition |
|---|---|
| `net` | Forecast fuel income − upkeep − 1 (the likely cost of its action) |
| `runway` | Cycles until fuel runs out at that rate; 99 if `net` is not negative |
| `cyclesLeft` | Cycles until the round limit |
| `fuelNeed` | 0.7 if runway > 25, 1.1 if > 12, 1.8 if > 6, otherwise 3 |
| `scrapNeed` | 0.2 if fewer than 12 cycles are left; otherwise 0.15 if scrap > 90, 0.5 if > 55, else 1 |
| `alarm` | 1 + 1.5 × share of own HQ health lost |
| `intruders` | Rival robots within Manhattan distance 5 of its HQ |
| `danger(tile)` | For each rival with fuel, its single strongest robot: base damage if in range now, 0.3 of it if it could move into range. Summed over rivals. |

`danger` is an approximation. Range and movement include technologies and weather, but damage ignores distance falloff, shields, the pack bonus and technologies.

### 8.2 Styles

| Weight | Warlord | Tycoon | Engineer | Turtle (experiments only) |
|---|---:|---:|---:|---:|
| Aggression | 1.35 | 0.85 | 1 | 0 |
| Economy | 0.8 | 1.35 | 1 | 1.2 |
| Defence | 0.6 | 1 | 1 | 1.5 |
| Technology | 0.7 | 1 | 1.5 | 1 |
| Harvesters wanted | 2 | 3 | 2 | 2 |
| Combat robots wanted | 5 | 4 | 4 | 2 |
| Mortar share | 0.2 | 0.4 | 0.7 | 0.5 |
| Research wishes | Ballistics II, *Pack*, Treads, Burners, *Assembly*, Ballistics I, *Walls*, *Winter*, *Ballistics III*, Plating, Drills | Drills, Burners, *Assembly*, *Winter*, *Walls*, Ballistics I, Ballistics II, *Ballistics III*, *Pack*, Plating, Treads | Ballistics I, *Ballistics III*, Burners, Ballistics II, *Winter*, *Assembly*, Treads, *Walls*, *Pack*, Drills, Plating | Burners, Drills, Plating, *Walls*, *Winter*, *Assembly*, Ballistics I, Ballistics II, Treads, *Ballistics III*, *Pack* |

*Slanted* technologies are new in `cc-4`; under older rules they are skipped, which leaves each original order. All weights are unchanged. The AI sees the pack bonus when it compares attacks, but it does not try to stand beside another Raider, and it does not count salvage as income.

The Turtle never picks an HQ to attack, harvests only within 5 tiles of home and fights only intruders. Two more controls, `random` and `passive`, exist for tests.

### 8.3 Score of each action

Worth of a target: Harvester 10, Raider 12, Mortar 15, Bulwark 9, factory 13.

| Action | Score |
|---|---|
| Attack an HQ | 200 if it falls. Otherwise (6 + 14 × share of health lost after the hit) × (0.6 + 0.4 × aggression) × damage ÷ 5 |
| Attack anything else | [1.5 × worth × damage ÷ full health + 0.8 × worth if destroyed + 2 × share of health already lost], × (1 + 0.5 × defence) × alarm if it is an intruding robot |
| Move a Harvester | (3 + plan gain) × economy × progress along the route (1.2 on arrival) |
| Move a fighter | Best over its targets: pull × progress (× 1.3 on reaching attack range). × 0.6 if it is the only fighter and 40 or more cycles remain |
| Boost | 4 if runway < 8, otherwise 0.8 × economy |
| Build anything | 0 when fewer than 6 cycles are left |
| Build a Harvester | 22 if it has none; 11 × economy if below its target and a deposit is free; otherwise 0 |
| Build a fighter | 9 × lean × affordable × (0.6 + 0.4 × the larger of aggression and defence), + 2 if intruders are near; 0 at the army target |
| Research | Only the next item in its order, or the first prerequisite that item still needs: technology × 7 (4 if under 25 scrap would remain), × 0.6 once it knows four technologies; 0 when fewer than 12 cycles are left |
| Construct a factory | 5 × economy, only if all conditions in 8.6 hold |
| Recycle | 5.5 + 1.5 × starvation − price (1 to 4.5) − 3 if near a rival structure. Only when losing fuel with 3 or fewer cycles of runway; never a working Harvester or the last one, and the last fighter only after 3 missed payments |
| Dismantle, pass | 0 |

**Added to every move**

- **Safety:** danger here minus danger there, × 0.9 for Harvesters or × 0.35 for others. A tile where the robot could be destroyed counts as 0.6 × its worth in extra danger.
- **Low fuel:** fighters' move scores × 0.6 when runway is under 4.
- **Crowding:** −1 for standing beside its own HQ, or −4 when at most 2 tiles there are free; −3 for a fighter on its own live home deposit.

**Supporting values**

- **Deposit value:** need × min(remaining, 4 × min(10, cycles left)) ÷ 4.
- **Plan gain:** deposit value ÷ (1 + 0.25 × turns to get there) − 0.6 × danger there − value of staying (current deposit + 2.5).
- **Pull of the chosen HQ:** 4.2 × aggression. **Pull of a rival robot** within 7 tiles, or intruding: worth ÷ (1 + hits to destroy) × 0.9 × aggression, or × (1 + defence) × alarm for intruders. Bulwarks use half of either.
- **Choosing the HQ (`prey`):** −0.7 × average steps + 14 × share of its health lost − 1.2 × its guards within 4 tiles + its starvation counter.
- **Affordable:** 1 if fuel would last over 20 cycles with one more robot, 0.6 if over 10, otherwise 0.15.
- **Lean:** Mortar 1.25 when wanted, else 0.4. Raider 1, or 0.7 when a Mortar is wanted and unlocked. Bulwark 0.45, + 0.4 × defence when intruders are near.

### 8.4 Pathfinding

All three searches are breadth-first, which gives shortest paths because every tile costs the same.

| Search | Used for | What blocks |
|---|---|---|
| `reachable` (engine) | Legal moves this turn, limited by mobility | Every robot and structure |
| `field` through `route` | Long routes, measured from the goal to every tile | Structures and rival robots; own robots are assumed to move on |
| `field`, fallback | When the first finds no way | Structures only |

So plans may be hopeful about traffic, but the moves themselves are always legal. Fighters aim for the nearest tile from which they can hit the target, not for the target itself.

### 8.5 Ties, randomness and cost

- **Ties:** the first action listed wins, but the random 0 to 0.4 added to every positive score makes exact ties very unlikely. That number depends only on the match's random source, the turn and the seat, so a replay gets the same one.
- **List order:** pass, then each robot (moves by tile number, attacks, recycle, boost, construct), then sites, then research.
- **Cost per decision** is roughly O((h·D + g·F + K)·T + A·F), for h Harvesters, D deposits (15), g kinds of attack range (at most 2), F rival robots, K rival HQs, T tiles (225) and A legal actions. It grows in proportion to the number of tiles.
- **Measured:** 0.31 to 0.37 ms median, 7.9 ms worst (E11).

### 8.6 Known weaknesses, found by reading the weights

These limit what the experiments can tell us.

1. **Bulwarks are almost ruled out.** With no intruders a Bulwark's lean is 0.45 against 1 (or 0.7) for a cheaper Raider. A Warlord never ranks it first. The 0.04 built per match reflects these weights and says nothing about the robot's value.
2. **At most one factory, rarely.** The AI wants every site busy, 75 scrap in hand, 12 cycles of runway, 25 cycles left, and an open spot away from its HQ. It never builds a second, although the rules allow two.
3. **Factories are never hunted.** They are attacked only if they happen to be in range.
4. **It never dismantles** and never aims for more than 7 robots, so the cap of 8 is untested.
5. **Attack routes are shared** between robots with the same range. A route worked out for the first robot is reused for the others, which can be wrong when one of them is boxed in.
6. **One step of foresight** may explain why sieges are not finished. It does not plan a coordinated attack or a retreat.

---

## 9. Headless experiments

```mermaid
flowchart LR
  H["Question, measures and<br/>stopping rule, committed first<br/>EXPERIMENTS.md"]:::io --> G{"provenance<br/>everything committed?"}:::built
  G -->|no| STOP["Refuse to run"]:::bad
  G -->|yes| JOB["run.ts<br/>one job per cell, map, seed, rotation"]:::built
  JOB --> W["8 worker threads<br/>play, in metrics.ts"]:::built
  W -->|"one row per match"| COV{"assertCoverage<br/>every job exactly once?<br/>every worker finished?"}:::built
  COV -->|no| STOP
  COV -->|yes| F[("New JSON file: rows, configs,<br/>commit, lockfile, machine")]:::built
  F --> AN["analyse.ts<br/>differences, resampling whole seeds"]:::built
  AN --> I["Interpretation<br/>EXPERIMENTS.md"]:::io
  I -->|"next question"| H
  classDef built fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef io fill:#f3f4f6,stroke:#374151,color:#111827
  classDef bad fill:#fee2e2,stroke:#b91c1c,color:#450a0a
```

**Arrows** show the flow of work and data. Sources: [`run.ts`](../experiments/run.ts), [`metrics.ts`](../experiments/metrics.ts), [`plans.ts`](../experiments/plans.ts), [`analyse.ts`](../experiments/analyse.ts), [`reproduce.ts`](../experiments/reproduce.ts), [`perf.ts`](../experiments/perf.ts), [`live-check.ts`](../experiments/live-check.ts).

- **Paired comparison:** cells in a plan play the same seeds, maps and seat rotations. `difference` refuses arms that do not match.
- **Every seed on every map** for new plans. X1 to X4 took the map from the seed, and those plans still do, so that they can be replayed.
- **No data is not zero.** A share without a denominator is `null`, for example the HQ share when nobody was eliminated.
- **Two win rates:** of decided matches, and of all matches.
- **Uncertainty:** whole seeds are resampled, because matches that share a seed are related.
- **No overwriting:** files carry a timestamp, and writing fails if the name exists.
- **`play` only watches.** It reads events and states from `autoplay` and cannot affect the match.

**Can the results be reproduced?** Stored matches were replayed with committed code. X3 and X4 were checked again with the M3b engine and still match:

| Experiment | Sampled matches that came out the same |
|---|---:|
| X4, confirmation | 146 of 146 |
| X3, fuel placement | 144 of 144 |
| X2, recycling | 6 of 64 |
| X1, first screen | 4 of 84 |

X1 and X2 ran with an earlier version of the AI that was never committed. Their stored rows and conclusions stand as a record, but they cannot be rerun exactly, and their numbers should not be compared directly with X3 or X4.

---

## 10. Match sessions

A session is a match with people in some seats, or with none (spectator mode, on this device only). The same four functions run it on this device and on the server. Why there are two places is explained in [ARCHITECTURE.md §2](ARCHITECTURE.md#2-the-decision-two-ways-to-run-a-match).

### 10.1 Components

```mermaid
flowchart TB
  UI["Match screen<br/>web/Match.tsx"]:::live
  subgraph browser["In the browser"]
    LOC["localSession<br/>match/local.ts"]:::live
    ONL["Online session<br/>web/online.ts"]:::live
  end
  subgraph cloud["In Lambda, cloud/"]
    H["handler.ts<br/>checks, routes, replies"]:::live
    PA["parseAction"]:::live
    KEY["keyed(key)"]:::live
    ST["store.ts<br/>create, load, save, finish"]:::live
  end
  subgraph core["match/session.ts, pure functions"]
    OP["open"]:::live
    SP["step"]:::live
    AU["audit"]:::live
  end
  AI["aiAction"]:::live
  R["rules.ts: apply"]:::live
  DB[("DynamoDB")]:::live

  UI -->|"MatchSession"| LOC
  UI -->|"MatchSession"| ONL
  ONL -->|"HTTPS"| H
  LOC --> core
  H --> core
  H --> PA
  H --> KEY
  H --> ST --> DB
  OP --> AI
  SP --> AI
  SP --> R
  H -->|"stand-in for an absent friend"| AI
  AU -->|"plays it all again"| SP
  AI --> R
  classDef live fill:#dcfce7,stroke:#15803d,color:#052e16
```

**Arrows** are calls. The core has no network, storage or clock; the handler and the browser do all input and output around it.

| Function | Does |
|---|---|
| `open(setup, chance)` | Creates the match and plays any rivals who come before the first human |
| `step(table, action, chance)` | Applies one human action, then rivals until the next human turn or the end. Throws `IllegalAction` with the reason. |
| `rebuild(setup, actions, chance)` | Plays a whole action list again. Used to resume a local match and to repeat a lost reply. |
| `audit(table, chance)` | Rebuilds a finished match, compares the final state, returns the report |

**Several humans.** `step` stops at every seat marked `human`, whichever it is. A match with people is over when it has a result or when no human is left in it. A match without people runs to its result as soon as it is opened, and the page then plays the frames back. So a local multiplayer match continues after one person falls.

### 10.2 Types

```ts
interface Setup { v: string; map: MapName; seats: Seat[] }              // Seat = "human" or a rival style; 3 or 4 seats
interface Table { setup: Setup; state: GameState; actions: Action[] }   // human choices only
type TurnView = Omit<GameState, "map">;                                 // the map is sent once
interface Frame { f: number; action: Action; events: GameEvent[]; view: TurnView } // one turn, ready to show
interface Snapshot { rev: number; view: TurnView; over: boolean; report: Report | null }

interface MatchSession {              // all the interface knows about where a match runs (D11)
  kind: "local" | "online"; setup: Setup; map: GameMap;
  opening: Frame[]; start: TurnView | null;
  now(): Snapshot;
  act(action: Action): Promise<Frame[]>;   // or a SessionError: refused, stale, offline, gone
}
```

The revision `rev` is simply the number of actions in people's seats, so there is no separate counter to keep in step.

The online session adds three things for matches with friends (`OnlineSession` in `web/online.ts`): `me`, the faction this browser plays; `news()`, which fetches friends' turns; and `idle()`, the seconds since each player was last heard from.

### 10.3 API

JSON through CloudFront. After creation, every call carries the match token in the `x-match-token` header.

| Call | Request | Success |
|---|---|---|
| `POST /api/sessions` | `{ map, factions? }` | 201: `id`, `token`, `map`, `seats`, `me`, `rev`, `status`, `view`, `frames`. A match for one person without a lobby; the page uses it to restart. |
| `GET /api/sessions/{id}` | | 200: the same without `token` and `frames`, plus `report` when finished |
| `GET /api/sessions/{id}?since=<rev>` | | 200: `rev`, `status`, `idle`, and the `frames` since that revision; -1 gives everything. Also tells the server that this player is here. |
| `POST /api/sessions/{id}/actions` | `{ rev, action }` | 200: `rev`, `status`, `frames`, `report`, `verified` |
| `GET /api/records` | | 200: `totals` of verified matches with one player and the 10 most recent |
| `POST /api/lobbies` | `{ map, factions }` | 201: `code`, `map`, `factions`, `seats`, `me`, `status`, `id` |
| `GET /api/lobbies/{code}` | | 200: the same. `id` is the match once it has started. |
| `POST /api/lobbies/{code}/join`, `/leave`, `/start` | `{}` | 200: the same |
| `POST /api/lobbies/{code}/settings` | `{ map, factions }` | 200: the same. Host only. |

`POST /api/sessions` picks the seat at random. In a lobby the host plays Rust and friends take the next free factions. AI styles are drawn at random without repeats. For lobbies the browser makes the token itself and sends it from the first call on, so a repeated `join` whose answer was lost does not take a second seat.

| Status | Meaning | The page |
|---|---|---|
| 400 | Malformed request, unknown action or unexpected field | Shows the reason; not expected in play |
| 403 | Only the host may do this, or the request did not come through CloudFront | Shows the reason; not expected in play |
| 404 | No such match or lobby, wrong token, or expired (deliberately not told apart) | Offers a new match |
| 409 | Match out of date: the body holds the current revision and view. Lobby full or already started: the body holds the reason. | Shows the current view, or the reason |
| 413 | Body over 1 KB | Not expected in play |
| 422 | Not allowed by the rules, or not this player's turn, with the reason. Nothing changed. | Shows the reason |
| 429, 5xx, no answer | Busy or unreachable | Sends the same request up to 3 times, then offers "Send again" |

### 10.4 Identity and access

- **Id:** 128 random bits, used in the address and in logs.
- **Token:** 256 random bits, one for each player. The server stores only its SHA-256 hash and compares in constant time. The token decides which faction someone plays.
- **Checked on every request:** token and expiry, before anything else about the match is revealed.
- **No accounts.** Whoever holds the token controls that one match. The browser keeps id and token in local storage, so a reload can resume.

### 10.5 Stored items

| Partition key | Sort key | Holds | Kept |
|---|---|---|---|
| `SESSION#<id>` | `SESSION` | Status, **secret key**, one token hash per player, when each was last heard from, setup, revision, actions, full state, report, expiry | 48 hours after the last action |
| `LOBBY#<code>` | `LOBBY` | Map, factions, token hashes by seat, status, match id, change counter, expiry | 2 hours after opening |
| `MATCH#<id>` | `MATCH` | Secret key, setup, actions, report, time | Kept, never served |
| `RECENT#<version>` | `<time>#<id>` | Map, outcome, cause, rounds, HQs destroyed | Kept, public |
| `STATS#<version>` | `SESSIONS` | Totals: outcomes, rounds, HQs, robots, factories, technologies, extraction | Kept, public |

- **Every save is conditional:** the revision must be one behind and the status active. Two requests can never both apply.
- **Matches between friends** have no `MATCH`, `RECENT` or `STATS` items. They stay private and disappear with their session.
- **Signs of life** are written on their own, at most every 10 seconds per player, and never touch the revision, so they cannot collide with an action.
- **Expiry:** DynamoDB deletes expired items late, so the handler also checks the time itself.
- **From the score era:** the earlier design used `BOARD#` items and a `STATS` sort key. They are no longer read or written, and none were stored when the change was made.

### 10.6 Life of an online session

```mermaid
stateDiagram-v2
  [*] --> Active: created, rivals before the human have played
  Active --> Active: action accepted, revision + 1
  Active --> Active: refused, repeated or out of date, nothing changes
  Active --> Active: AI chose for an absent friend, revision + 1
  Active --> Finished: victory, stalemate, or no human left
  Active --> Expired: 48 hours without an action
  Finished --> Expired: 48 hours later
  Expired --> [*]
  note right of Finished
    With one player, the record was written
    in the same transaction, exactly once
  end note
```

**Arrows** are the only allowed changes.

### 10.7 Action checking (D4)

[`parseAction`](../match/action.ts) reads every action that comes from outside, online and in stored replays.

| Action | Exact fields |
|---|---|
| `move` | `unit`, `to` |
| `attack` | `unit`, `target` |
| `boost`, `recycle` | `unit` |
| `build` | `site`, `robot` |
| `construct` | `unit`, `at` |
| `dismantle` | `site` |
| `research` | `tech` |
| `pass` | none |

- Ids and tiles must be whole numbers in range, and robot and technology names must be known.
- **Missing or extra fields are refused**, so arbitrary text can never be stored.
- The action is rebuilt with a fixed field order, so two spellings of one action are the same action.

---

## 11. Browser game

React and SVG ([`web/`](../web)). It works with the public view and knows nothing about where the match runs.

```mermaid
flowchart TB
  APP["App.tsx<br/>which screen, saved matches"]:::live
  SETUP["Setup.tsx<br/>mode, map, seats, seed, records"]:::live
  LOBBY["Lobby.tsx<br/>code, seats, start"]:::live
  MATCH["Match.tsx<br/>selection, waiting, playback"]:::live
  BOARD["Board.tsx<br/>map, pieces, marks, effects"]:::live
  PANEL["Panels in Match.tsx<br/>reserves, robot, production, turn order, log"]:::live
  TREE["TechTree.tsx, tree.ts<br/>starters above, advanced below"]:::live
  SPEED["Speed.tsx<br/>seconds per AI turn"]:::live
  COACH["Coach.tsx, Pointers.tsx, tutorial.ts<br/>guided practice match"]:::live
  SOUND["sound.ts, SoundButton.tsx<br/>sound effects"]:::live
  ODDS["Odds.tsx<br/>chances for the next round"]:::live
  SKY["Sky.tsx<br/>snow and frost over the map"]:::live
  RES["Result.tsx<br/>outcome and statistics"]:::live
  RULES["Rules.tsx<br/>how to play, from the config"]:::live
  SES["MatchSession<br/>local or online"]:::live
  ENG["Engine, read-only<br/>reachable, validate, damageTo, forecast"]:::live
  SAVE[("Browser storage<br/>local replay, online id and token,<br/>lobby, speed, sound")]:::live

  APP --> SETUP
  APP --> LOBBY
  LOBBY -->|"host has started"| APP
  APP --> MATCH
  APP <--> SAVE
  SETUP -->|"start or continue"| APP
  MATCH --> BOARD
  MATCH --> PANEL
  MATCH --> TREE
  MATCH --> ODDS
  MATCH --> SPEED
  MATCH --> COACH
  MATCH --> SOUND
  MATCH --> SKY
  MATCH --> RES
  MATCH --> RULES
  MATCH -->|"act"| SES
  SES -->|"frames"| MATCH
  BOARD -->|"tile chosen"| MATCH
  PANEL -->|"action chosen"| MATCH
  MATCH --> ENG
  classDef live fill:#dcfce7,stroke:#15803d,color:#052e16
```

**Arrows** show who uses or tells whom.

**Rules for the interface**

1. **No game rules in it.** Marked tiles come from `reachable`, targets and their damage from `validate` and `damageTo`, the reason on an unavailable button from `validate`, the fuel outlook from `forecast` and `upkeepParts`.
2. **It never predicts.** It shows the frames the session returned.
3. **One action at a time.** A lock is taken before the request, so a double click acts once.
4. **Playback only shows the past.** Skipping jumps to the current state.
5. **One set of controls.** `Production` serves the headquarters and factories alike.

**Layout.** Turn order and events on the left, information in the middle, map on the right, a large weather bar across the top, and black lines between the panes. On narrow screens they stack, with the map first so that it stays in view.

**Whose turn it is.** One bar across the top of the map names the faction that acts, in large type. A person's own turn is gold ("Your turn, you are Rust"); a rival's turn takes the rival's colour. The tiles of the acting faction pulse in the same way. The bar also carries hints, reasons for refused choices, and the skip and pause buttons. With reduced motion everything stands still.

**Fuel warning.** `fuelAlarm` in `web/fuel.ts` uses the same forecast the information pane shows. It answers "low" when the fuel lasts 3 more cycles or less at the current rate, or when 3 units or fewer are left, and "out" when the tank is empty or the next upkeep cannot be paid. The background around the map then pulses red, about once every 2 seconds for "low" and once a second for "out", and the bar above the map says it in words. The pulse stays well below three flashes per second, the usual safety limit for people with photosensitive epilepsy, and with reduced motion the red stands still. It concerns the person playing, never rivals. Spectators do not see it.

**Tutorial.** `web/tutorial.ts` holds a normal match with a fixed seed and 14 lessons. Seven lessons ask for one exact action, one asks to look at a rival, the others only explain. While a lesson is open, `act` refuses every other action, so the match always unfolds the same way and the texts can refer to what really happens: a rival Harvester is destroyed in the fifth turn and a blizzard follows. The rivals are the normal AI. No rule is changed or suspended. Every lesson has a pink arrow, the first one at the tutorial's own box: `Board.tsx` draws it for tiles, and `Pointers.tsx` lays it over the page for everything else, follows its target when the page scrolls or changes size, and hides it when the target is out of view. A test plays the script under the current rules and fails if a rule change breaks a lesson. The practice match is not saved and leaves a saved match alone.

**AI speed.** A slider and a box set 1 to 5 seconds per AI turn, 1.5 to begin with; the browser remembers it. There is no instant setting, because turns and their sounds ran into each other. A person's own action stays on screen for 0.7 seconds before the rivals answer. The wait reads the setting continuously, so a change, a pause or the Skip button works in the middle of a turn.

**Sound.** `web/sound.ts` turns a turn's events into at most one sound of each kind (`cuesOf`) and computes the sounds with the Web Audio API (`render`), so there are no audio files and nothing to download. Rivals sound half as loud as people. A warning sounds only when a person's own faction misses a payment. When turns are skipped, only the weather, eliminations and the end are heard, then the sign that it is a person's turn. Refused clicks are silent. A sound that could only start late, because the browser's audio is still waking up, is dropped instead of queued. Browsers allow sound only after a click or key press; the click that starts a match is enough. Nothing in the rules knows about sound.

**Spectator mode.** AI factions fill every seat. The match is computed at the start and shown turn by turn, with pause, single steps and skip. Any faction can be inspected. It never touches the saved match, the server or the records.

**The tree** is laid out from the rules alone (`placeTechs`): a technology with one requirement stands below it, one with several stands between them on its own line. A test checks for every rules version that no boxes overlap.

**Rival information.** Choosing a rival's robot or structure on the map, or any faction in the turn order, shows that faction in the middle pane: reserves, forecast, orders and technology, without any controls. All of it was already public in the state (`TurnView`), so nothing secret is revealed.

**Weather.** The odds bar shows only the published chances of the coming round (`cfg.events`), never the draw. `Sky` is a canvas above the map that ignores clicks. A blizzard darkens the ground and drives dense snow across it; a cold snap turns the ground icy with a few slow crystals. Colour gathers at the edges. With reduced motion the picture stands still.

```mermaid
stateDiagram-v2
  [*] --> Setup
  Setup --> Playback: match started
  Setup --> YourTurn: match continued
  Setup --> Lobby: open, join or return
  Lobby --> Playback: host starts
  Lobby --> Setup: leave, or closed
  Setup --> Watching: spectator
  Setup --> YourTurn: tutorial, lesson by lesson
  Watching --> Paused: pause
  Paused --> Paused: next turn
  Paused --> Watching: continue
  Watching --> Result: match over or skipped
  YourTurn --> YourTurn: select, preview, impossible choice explained
  YourTurn --> Sending: action chosen
  Sending --> Playback: accepted
  Sending --> YourTurn: refused, or out of date
  Sending --> NotConfirmed: no answer after 3 tries
  NotConfirmed --> Sending: send again
  Playback --> Handoff: local multiplayer, another person is next
  Handoff --> YourTurn: start turn
  Playback --> YourTurn: last frame shown or skipped
  Playback --> Waiting: a friend is next
  Waiting --> Playback: news of their turn
  Playback --> Result: match over
  Result --> Playback: watch again
  Result --> Setup: new match
  YourTurn --> Setup: save and leave, or abandon
  YourTurn --> Playback: restart
```

| Choice | Now | To judge in the playtest |
|---|---|---|
| AI speed | 1.5 s per turn to begin with; 1 to 5 s by slider or box; skip | Pace |
| Colour | Every faction has a shape as well; every robot has a letter | Readability |
| Light | The page turns to night when the match does | Mood, contrast |
| Local multiplayer | "Pass the device" before every change of person | Whether it is too much |
| Keyboard | Arrow keys, Enter, Escape on the map; normal tab order elsewhere | |

**Online lobby.** `web/Lobby.tsx` shows the code, the seats, and the host's choices of map and factions, and asks for changes every 2 seconds. Only the latest answer counts. When the host starts, every browser enters the match with its own token.

**Friends' turns.** `Match.tsx` treats an online match with friends as a match with one person at the device: `own1` is the faction played here, and `waits` is true while a friend chooses. Meanwhile it calls `news()` every 2 seconds and plays the frames that arrive like any rival's. On one's own turn it asks every 10 seconds, only to show that the player is still there. An answer that arrives while an action is being sent is dropped, because the action brings its own.

**Leaving a match.** "Leave or restart" offers four choices: keep playing, save and leave, restart, and abandon. With friends the button is called "Leave" and there is no restart. A local restart replays the same seed from the first turn. An online restart starts a new match on the same type of map, with a new key and a seat drawn at random, and skips the lobby. Abandoning forgets the replay or the ticket; an abandoned online match expires on the server and is never recorded.

**Continuing a match.** A local match is stored as its replay and played again on loading. An online match needs only its id and token. Entering from the lobby brings every turn so far. After continuing online later, the log starts empty and "Watch the match again" is not offered, because the page did not see the earlier turns.

---

## 12. Sequence: one online action, including a lost reply

```mermaid
sequenceDiagram
  actor H as Human
  participant W as Match screen
  participant R as Online session
  participant L as handler.ts
  participant S as session.ts
  participant D as DynamoDB

  H->>W: Click a marked tile
  W->>R: act(move)
  R->>L: rev 12, move, token
  L->>L: parseAction
  L->>D: Load session
  D-->>L: Key, state, rev 12
  L->>L: Check token and expiry
  L->>S: step(table, move, keyed(key))
  Note over S: Validate and apply the move,<br/>then rivals choose and act.<br/>Weather is drawn if a round ends.
  S-->>L: New table, up to 4 frames
  L->>D: Save as rev 13, only if still rev 12
  D-->>L: Saved
  L--xR: Reply lost
  R->>L: Same request again: rev 12, move
  L->>D: Load session
  D-->>L: rev 13, last action = move
  Note over L: Already applied, so rebuild<br/>the same frames from the action list
  L-->>R: rev 13, same frames
  R-->>W: Frames
  W-->>H: Play them back
```

**Solid arrows** are requests, **dashed arrows** are replies, the crossed arrow is a reply that never arrived.

| Incoming revision | Stored action at that point | Answer |
|---|---|---|
| Equal to the stored one | | Apply it |
| One behind | The same action | 200 with the same frames |
| One behind | A different action | 409 with the current view |
| Anything else | | 409 with the current view |

If two requests race, one conditional save or transaction fails. That request loads the session again and follows the same table, up to three times.

**On this device** the sequence is shorter: the screen calls `act`, `step` runs in the page, and the replay is saved to browser storage.

---

## 13. Sequence: start, finish and resume

```mermaid
sequenceDiagram
  participant R as Online session
  participant L as handler.ts
  participant S as session.ts
  participant D as DynamoDB

  R->>L: POST /api/lobbies/{code}/start
  L->>L: New id, 256-bit key, AI in the open seats
  L->>S: open(setup, keyed(key))
  S-->>L: Table, and frames of rivals who go first
  L->>D: Create SESSION item, then mark LOBBY as started
  L-->>R: Match id
  R->>L: GET /api/sessions/{id}?since=-1 with token
  L-->>R: Map, view, all frames so far

  Note over R,D: ... actions as in section 12 ...

  R->>L: Last action
  L->>S: step
  S-->>L: Match over
  L->>S: audit(table, keyed(key))
  S-->>L: Same final state, report
  L->>D: One transaction: close SESSION if rev unchanged,<br/>and, for one person against AI,<br/>add MATCH, add RECENT row, add to STATS
  L-->>R: Frames, report, verified

  Note over R,D: After a reload at any point
  R->>L: GET /api/sessions/{id} with token
  L->>D: Load session
  L-->>R: Map, current view, revision, status
```

- **A repeated last action** finds the session finished and gets the same reply. Totals cannot count twice, because the transaction needs an active session.
- **If the audit disagrees,** the session closes without a record, the page says so, and an error is logged with the id only.
- **Friends** learn from the lobby that the match has started, within 2 seconds, and enter it in the same way with their own token.
- **A repeated start** finds the lobby started and gets the same match id. If somebody joined or left at that moment, the new session is dropped and made again with everyone; the unused one expires.
- **Restart** skips the lobby: `POST /api/sessions` answers with id, token, map, view and frames at once.

---

## 14. Replays and reports

**A replay** is a local match in about 1.4 KB: rules version, seed, map, seats and the human choices ([`match/replay.ts`](../match/replay.ts)).

| Use | How |
|---|---|
| Continue after a reload | `localSession` rebuilds the match |
| Watch a match again | The page keeps the frames and plays them back |
| Tests and experiments | `verify` replays a finished match and returns its report |
| Online matches | `audit` does the same from the secret key before anything is recorded |

- **Older replays:** format 1, with one human seat, is still read and converted. Rules versions `cc-2`, `cc-3` and `cc-4` are accepted; new matches use `cc-4`.
- **Limits:** a replay proves that the stored choices lead to the stored end under these rules. It does not prove that the rules are right. Whoever holds a seed knows the match's future, so seed-based replays are never accepted online.

**A report** ([`match/report.ts`](../match/report.ts)) is computed from the events of the match. There is no score.

| Part | Content |
|---|---|
| Outcome per faction | Victory, defeat, stalemate, or "undecided" for rivals still standing when the last human fell |
| How it ended | HQ destroyed and by whom, or out of fuel, and in which round |
| Combat | HQs, robots and factories destroyed, robots lost, damage |
| Economy | Fuel and scrap extracted and looted, missed payments |
| Building | Robots built and recycled, factories built and dismantled, technologies |
| Course | Fuel, scrap and robots of every faction at the start of each round |
