# Cold Circuit: High-Level System Design

How each part works inside. Sections 1 to 9 and 14 describe the code as it stands after milestone M2. Sections 10 to 13 are the M3a proposal, awaiting approval. What runs where, and why, is in [ARCHITECTURE.md](ARCHITECTURE.md).

**Colours:** blue is built and tested, green is running on AWS, dashed yellow is proposed and not written.

**Numbers:** values are for `cc-2`, the rules in `RELEASE`, unless a line says otherwise. The owner adopted `cc-2` as the next experimental configuration (D1), not as final balance. All numbers live in [`engine/config.ts`](../engine/config.ts).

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
| [10](#10-proposed-match-sessions-m3a) | **Proposed** match sessions: functions, types, API, storage, access |
| [11](#11-proposed-m3b-frontend) | **Proposed** M3b frontend |
| [12](#12-sequence-one-action-including-a-lost-reply), [13](#13-sequence-start-finish-and-resume) | **Proposed** sequences |
| [14](#14-live-today-verifying-a-submitted-match) | Live today: verifying a submitted match |

---

## 1. Module decomposition and dependencies

```mermaid
flowchart BT
  subgraph engine["engine/"]
    config["config.ts<br/>all numbers"]:::built
    rng["rng.ts<br/>seeded randomness"]:::built
    grid["grid.ts<br/>tiles, distance, BFS"]:::built
    maps["maps.ts<br/>generate and check maps"]:::built
    state["state.ts<br/>state types, new match, public view"]:::built
    rules["rules.ts<br/>legality and transitions"]:::built
  end
  policy["ai/policy.ts<br/>choose an action"]:::built
  drive["match/match.ts<br/>AI turns, whole matches"]:::built
  replay["match/replay.ts<br/>record format, verification, score"]:::built
  cloud["cloud/handler.ts, store.ts"]:::live
  exp["experiments/run.ts, plans.ts, perf.ts"]:::built
  web["web/"]:::proposed

  maps --> grid
  maps --> rng
  state --> maps
  rules --> state
  policy --> rules
  drive --> policy
  replay --> drive
  cloud --> replay
  exp --> drive
  web -.->|"read-only helpers"| rules
  classDef built fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef live fill:#dcfce7,stroke:#15803d,color:#052e16
  classDef proposed fill:#fef3c7,stroke:#b45309,color:#451a03,stroke-dasharray:5 4
```

**Arrows** mean "imports from", drawn upwards from the foundation. For readability, only the nearest dependency is drawn. For example, `rules.ts` also imports `grid.ts`, and nearly every file imports `config.ts`. The proposed `match/session.ts` is shown in [section 10](#101-components).

| Module | Responsibility | Main exports |
|---|---|---|
| `config.ts` | Types and values of every tunable number | `Config`, `BASELINE`, `RELEASE` |
| `rng.ts` | Repeatable random numbers, split into independent streams | `stream`, `unit`, `nextWord`, `randFrom`, `shuffle` |
| `grid.ts` | Tile geometry and breadth-first search (BFS) | `GameMap`, `neighbours`, `manhattan`, `distances`, `pathTo` |
| `maps.ts` | Four kinds of irregular map, plus validity checks | `generateMap`, `checkMap` |
| `state.ts` | What a match is, and questions about it | `GameState`, `PublicState`, `Action`, `newMatch`, `observe`, `upkeep`, `forecast` |
| `rules.ts` | What is allowed and what happens | `validate`, `legalActions`, `apply`, `reachable`, `damageTo`, `GameEvent` |
| `policy.ts` | AI play | `POLICIES`, `STYLES`, `RIVALS` |
| `match.ts` | Runs AI turns and complete matches | `aiAction`, `autoplay` |
| `replay.ts` | Turns a match into a small record, and back | `Replay`, `parseReplay`, `verify`, `scoreOf`, `RULESETS` |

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

- **One authority for each question.** `validate` alone decides legality, and `reachable` alone decides where a robot can go. The AI uses the same functions, and the interface must too.
- **The input is never changed.** `apply` validates first, then copies the changing parts. The static map is shared, not copied.
- **Two outputs.** The new state is the truth. The event list says what happened, for the log and animations, and is never needed to rebuild state.
- **Config is always passed in.** The state does not contain the rules version or the match seed, so whoever stores a match must store both beside it. `Replay` does.

**Randomness** ([`engine/rng.ts`](../engine/rng.ts)). A match seed is split into named streams, so using more random numbers in one place never shifts another:

| Stream | Decides | Drawn |
|---|---|---|
| `map`, name, size, factions, attempt | Terrain, HQs, deposits | Before the match |
| `order` | Turn order | Before the match |
| `events` | Weather | Once at the start of every round after the first. Its current word is `GameState.rng`. |
| `ai`, turn, seat | Small variation in one AI decision | During that decision |

These streams keep experiments repeatable. They do **not** keep secrets: all of them come from one 32-bit seed, which can be worked out from the public map ([ARCHITECTURE.md §6](ARCHITECTURE.md#6-state-secrets-and-trust)). Section 10 proposes a secret source for public matches.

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
    int rng "hidden random word"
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

**Representation.** The whole state is plain JSON of 3.3 KB (median). A tile is a single number, `y × size + x`. Robots and sites are flat lists that point to their owner by seat number. Deposits never change; the shrinking amounts are kept separately in `remaining`, so the map can be shared between states.

**Occupancy.** There is no occupancy grid that could fall out of step. A tile is occupied when some robot or site has that `pos` (`occupied`, `robotAt`, `siteAt`). With at most 32 robots on the board (8 for each of 4 factions), scanning the lists is cheap.

**Configuration.** `Config` holds every number, including full tables for robots and technologies. Two sets exist:

| Set | Meaning | Differences |
|---|---|---|
| `BASELINE` (`cc-1`) | Numbers approved in CLAUDE.md §10, **plus `recycleRefund: 0.5`**, which was added after experiment X1 and approved later (D2) | None |
| `RELEASE` (`cc-2`) | Next experimental configuration (D1), live on the backend; not final balance | HQ health 50 (was 60), home fuel 40 (was 60), contested fuel 160 (was 80) |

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
| Weather randomness moves only at a round start | `drawEvent` is the only place that advances it | Event and replay tests |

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
| Upkeep per cycle | 1 + robots + ⌊(round − 1) ÷ 2⌋ + 1 at night + 2 in a Cold Snap − 1 with Burners, at least 1 | `upkeep` |
| Action cost | Move 1 fuel, attack 1 fuel, everything else none | `apply`, `strike` |
| Zero fuel | One free step, no attacks. Income continues. | `moveBudget`, `validate` |
| Starvation | Unpaid: +1, fuel drops to 0 and production pauses. Paid: −1. Out at 5. | `endCycle` |
| Damage | max(1, base + Rounds − max(0, distance − 3) − shield 2 − Plating 1). Shield and Plating protect robots only. | `damageTo` |
| Shield | Covers a Bulwark and its four neighbours. Several do not stack. | `shielded` |
| Production | Paid at the start, one order per site. Appears on the first free neighbour in the order north, east, south, west, or waits. | `produce` |
| HQ destroyed | Attacker takes half of each reserve, rounded down. The loser's pieces disappear. | `strike`, `eliminate` |
| Recycle | One action; removes your own robot and returns half its price | `apply` |

| Robot | Health | Move | Range | Damage | Scrap | Cycles | Special |
|---|---:|---:|---|---:|---:|---:|---|
| Harvester | 10 | 3 | 1 | 2 | 20 | 2 | Extracts, builds factories |
| Raider | 14 | 4 | 1 | 5 | 25 | 2 | |
| Mortar | 8 | 2 | 2 to 5 | 6 | 40 | 3 | Needs Ballistics |
| Bulwark | 20 | 3 | 1 | 2 | 35 | 3 | Shields neighbours |

Technologies: Ballistics 30, Ice Treads 30, Deep Drills 30, Heavy Rounds 35, Plating 35, Lean Burners 25 scrap. No technology requires another.

---

## 5. Action validation and state transition

```mermaid
flowchart TD
  A["apply(state, config, action)"]:::built --> M{"Match over?"}:::built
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
| `research` | `tech` | Not researched yet | 0 | Price |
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
  F -->|yes| L{"Round 15 finished?"}:::built
  L -->|yes| ST2["Stalemate: round limit"]:::done
  L -->|no| D["New round: day or night flips,<br/>weather is drawn"]:::built
  D --> T
  classDef built fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef done fill:#e5e7eb,stroke:#374151,color:#111827
```

**Arrows** show what happens next. Functions: `advance`, `endCycle`, `checkVictory`, `drawEvent`.

- **Turn:** one action by one faction. **Cycle:** one turn for each survivor. **Round:** five cycles.
- **Turn order** is shuffled once from the seed and then fixed.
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
  PS["Public state, without the random word"]:::io --> SIT["Situation<br/>fuel runway, needs, alarm, intruders, danger"]:::built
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

**Fair play.** The AI receives `observe(state)`, the same view a human will get, and must return an action that `validate` accepts. It has no hidden bonuses, and it does not single out the human.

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

`danger` is an approximation. It ignores distance falloff, shields, Heavy Rounds, Plating and walls.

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
| Research order | Rounds, Treads, Burners, Mortar, Plating, Drills | Drills, Burners, Mortar, Rounds, Plating, Treads | Mortar, Burners, Rounds, Treads, Drills, Plating | Burners, Drills, Plating, Mortar, Rounds, Treads |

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
| Build a Harvester | 22 if it has none; 11 × economy if below its target and a deposit is free; otherwise 0 |
| Build a fighter | 9 × lean × affordable × (0.6 + 0.4 × the larger of aggression and defence), + 2 if intruders are near; 0 at the army target |
| Research | Only the next item in its order: technology × 7 (4 if under 25 scrap would remain), × 0.6 after three technologies; 0 in the last 12 cycles |
| Construct a factory | 5 × economy, only if all conditions in 8.6 hold |
| Recycle | 5.5 + 1.5 × starvation − price (1 to 4.5) − 3 if near a rival structure. Only when losing fuel with 3 or fewer cycles of runway; never a working Harvester or the last one |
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

- **Ties:** the first action listed wins, but the random 0 to 0.4 added to every positive score makes exact ties very unlikely. That number comes from the seed, turn and seat, so the server gets the same one.
- **List order:** pass, then each robot (moves by tile number, attacks, recycle, boost, construct), then sites, then research.
- **Cost per decision** is roughly O((h·D + g·F + K)·T + A·F), for h Harvesters, D deposits (15), g kinds of attack range (at most 2), F rival robots, K rival HQs, T tiles (225) and A legal actions. It grows in proportion to the number of tiles.
- **Measured:** 0.31 to 0.37 ms median, 7.9 ms worst (E11).

### 8.6 Known weaknesses, found by reading the weights

These limit what the experiments can tell us.

1. **Bulwarks are almost ruled out.** With no intruders a Bulwark's lean is 0.45 against 1 (or 0.7) for a cheaper Raider. A Warlord never ranks it first. The 0.04 built per match reflects these weights and says nothing about the robot's value.
2. **At most one factory, rarely.** The AI wants every site busy, 75 scrap in hand, 12 cycles of runway and 25 cycles left. It never builds a second, although the rules allow two.
3. **Factories are never hunted.** They are attacked only if they happen to be in range.
4. **It never dismantles** and never aims for more than 7 robots, so the cap of 8 is untested.
5. **Attack routes are shared** between robots with the same range. A route worked out for the first robot is reused for the others, which can be wrong when one of them is boxed in.
6. **One step of foresight** may explain why sieges are not finished. It does not plan a coordinated attack or a retreat.

---

## 9. Headless experiments

```mermaid
flowchart LR
  H["Hypothesis written first<br/>EXPERIMENTS.md"]:::io --> PL["plans.ts<br/>cells: config change, seats, seeds"]:::built
  PL --> JOB["run.ts, main thread<br/>one job per cell, seed and rotation"]:::built
  JOB --> W["8 worker threads"]:::built
  W --> PLAY["play<br/>autoplay with a watcher"]:::built
  PLAY --> ENG["Engine and AI"]:::built
  PLAY -->|"one row per match"| JOB
  JOB --> SUM["summarise<br/>length, causes, win rates, action mix"]:::built
  SUM --> F[("New JSON file<br/>rows, configs, git revision")]:::built
  F --> I["Interpretation<br/>EXPERIMENTS.md"]:::io
  I -->|"next question"| H
  classDef built fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef io fill:#f3f4f6,stroke:#374151,color:#111827
```

**Arrows** show the flow of work and data. Sources: [`experiments/run.ts`](../experiments/run.ts), [`plans.ts`](../experiments/plans.ts), [`perf.ts`](../experiments/perf.ts), [`cloud-smoke.ts`](../experiments/cloud-smoke.ts).

- **Paired comparison:** cells in a plan use the same seeds, and each seed is played with the policies rotated through every seat.
- **Separate seeds:** 1000 to 1999 for tuning, 5000 and up for confirmation.
- **Known weaknesses of the runner** and the plan to fix them are in [EXPERIMENTS.md](../EXPERIMENTS.md#methodology-remediation-plan-proposed).
- **No overwriting:** files carry a timestamp, and writing fails if the name exists.
- **`play` only watches.** It reads events and states from `autoplay` and cannot affect the match.

**Can the results be reproduced?** For this review, a sample of stored matches was replayed with the committed code:

| Experiment | Sampled matches that came out the same |
|---|---:|
| X4, confirmation | 146 of 146 |
| X3, fuel placement | 144 of 144 |
| X2, recycling | 6 of 64 |
| X1, first screen | 4 of 84 |

X1 and X2 ran with an earlier version of the AI that was never committed. Their stored rows and conclusions stand as a record, but they cannot be rerun exactly, and their numbers should not be compared directly with X3 or X4.

---

## 10. Proposed match sessions (M3a)

**Nothing in sections 10 to 13 is built.** They are the design to approve before M3b starts. The reasons for running the match on the server are in [ARCHITECTURE.md §2](ARCHITECTURE.md#2-the-decision-who-runs-the-match).

### 10.1 Components

```mermaid
flowchart TB
  subgraph web["web/"]
    UI["Match screen"]:::proposed
    REM["RemoteSession"]:::proposed
  end
  subgraph cloud["cloud/"]
    H["handler.ts<br/>checks, routes, replies"]:::proposed
    ST["store.ts<br/>create, load, save, finish"]:::proposed
    KEY["keyed(key)<br/>secret random source"]:::proposed
  end
  subgraph match["match/"]
    PA["parseAction"]:::proposed
    OP["open"]:::proposed
    SP["step"]:::proposed
    AU["audit"]:::proposed
    AI["aiAction"]:::built
  end
  R["rules.ts<br/>validate, apply"]:::built
  DB[("DynamoDB")]:::live

  UI --> REM -->|"HTTPS"| H
  H --> PA
  H --> OP
  H --> SP
  H --> AU
  H --> ST --> DB
  H --> KEY
  OP --> AI
  SP --> AI
  SP --> R
  AU --> SP
  AI --> R
  classDef built fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef live fill:#dcfce7,stroke:#15803d,color:#052e16
  classDef proposed fill:#fef3c7,stroke:#b45309,color:#451a03,stroke-dasharray:5 4
```

**Arrows** are calls. `open`, `step` and `audit` are pure functions: no network, no storage, no clock. The handler does all input and output around them.

| Function | Does |
|---|---|
| `open(setup, chance)` | Creates the match and plays any rivals who come before the human |
| `step(table, action, chance)` | Applies one human action, then rivals until the human's next turn or the end. Throws `IllegalAction` with the reason. |
| `audit(table, chance)` | Replays the whole action list through `open` and `step`, compares the final state, returns the scored summary |

### 10.2 Types

```ts
/** Where random words come from. */
interface Chance { word(...labels: (string | number)[]): number }
// seeded(seed): today's stream(), for tests and experiments. Results stay identical.
// keyed(key):   HMAC-SHA-256 with a 256-bit key. Exists only in cloud/.

/** Everything about a match. Contains the weather word, so it never leaves the server. */
interface Table { v: string; map: MapName; seat: number; rivals: RivalName[]; state: GameState; actions: Action[] }

type TurnView = Omit<PublicState, "map">;                          // about 2 KB; the map is sent once
interface Frame { f: number; events: GameEvent[]; view: TurnView } // one faction's turn, ready to animate

/** The only thing the interface knows about where a match runs (D11). */
interface MatchSession {
  readonly info: { v: string; map: GameMap; seat: number; rivals: RivalName[] };
  readonly rev: number;                 // human actions accepted so far
  readonly view: TurnView;
  readonly summary: Verified | null;    // set when the match is over
  act(action: Action): Promise<Frame[]>; // rejects with Refused, OutOfDate or Offline
}
```

The revision is simply the number of human actions, so there is no separate counter to keep in step.

### 10.3 API

All calls are JSON through CloudFront. After creation, every call carries the match token in the `x-match-token` header.

| Call | Request | Success |
|---|---|---|
| `POST /api/sessions` | `{ map, callsign: [n, n] }` | 201 `{ id, token, v, map, seat, rivals, rev, status, view, frames }` |
| `GET /api/sessions/{id}` | | 200, the same without `token` and `frames`, plus `summary` if finished |
| `POST /api/sessions/{id}/actions` | `{ rev, action }` | 200 `{ rev, status, frames, summary? }` |
| `GET /api/records` | | Unchanged |

The server picks the seat and gives the player one rival of each style, the same line-up as in the recorded test matches.

| Status | Meaning | Browser should |
|---|---|---|
| 400 | Malformed request, unknown action or unexpected field | Treat as a bug |
| 404 | No such match, wrong token, or expired (deliberately not told apart) | Offer a new match |
| 409 | Out of date. The body holds the current revision, status and view. | Show the current view |
| 413 | Body too large (limit 1 KB) | Treat as a bug |
| 422 | Not allowed by the rules, with the reason. Nothing changed. | Show the reason |
| 429, 5xx, no answer | Busy or unreachable | Send the same request again |

### 10.4 Identity and access

- **Id:** 128 random bits, used in the address and in logs.
- **Token:** 256 random bits, returned once at creation. The server stores only its SHA-256 hash and compares in constant time.
- **No accounts.** Whoever holds the token controls that one match. A leaked token exposes no personal data.
- **Storage in the browser:** id and token in local storage, so a reload can resume. The content security policy allows only our own scripts, and no player text is ever displayed.

### 10.5 Stored items

| Partition key | Sort key | Holds | Kept |
|---|---|---|---|
| `SESSION#<id>` | `SESSION` | Status, **secret key**, token hash, rules version, map name, seat, rivals, callsign, revision, actions, **full state**, expiry time | 48 hours after the last action |
| `MATCH#<id>` | `MATCH` | Rules version, secret key, setup, actions, summary, callsign, time | Kept, never served |
| `BOARD#<version>` | `<score>#<id>` | Leaderboard row | Kept, public |
| `STATS#<version>` | `STATS` | Totals | Kept, public |

- **Every save is conditional:** revision unchanged and status still active. Two requests can never both apply.
- **Expiry:** DynamoDB deletes expired items late, sometimes by days, so the handler also checks the time itself.
- **Why keep the full state as well as the actions?** With the state, an action needs about 1 ms of computing instead of replaying the match so far. The final audit then compares two independent records of the same match.

### 10.6 Life of a session

```mermaid
stateDiagram-v2
  [*] --> Active: created, rivals before the human have played
  Active --> Active: action accepted, revision + 1
  Active --> Active: refused, repeated or out of date, nothing changes
  Active --> Finished: victory, stalemate, or human eliminated
  Active --> Expired: 48 hours without an action
  Finished --> Expired: 48 hours later
  Expired --> [*]
  note right of Finished
    The record was written in the
    same transaction, exactly once
  end note
```

**Arrows** are the only allowed changes. As in the current `verify`, a match ends for the player when they are eliminated, even if rivals are still fighting.

### 10.7 Action checking (D4)

`parseAction` replaces the cast in [`match/replay.ts`](../match/replay.ts), for sessions and for seed-based replays alike.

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
- **Unexpected fields are refused**, so arbitrary text can never be stored.
- The action is rebuilt with a fixed field order before it is stored, compared or hashed.

**Tests planned with it:** reordered fields, extra fields, wrong types and ranges, illegal actions, replays that are too short or too long, repeated and simultaneous submissions, and totals that count each match once.

### 10.8 Factories in M3 (D5)

A new rules version, `cc-3`, would be `cc-2` with `factory.cap: 0`. `validate` then refuses `construct` for everyone and `legalActions` stops offering it, so human and AI follow the same rule with no change to code or AI weights.

**Expected effect:** small. AI factions built factories in 11 of the 1,160 matches in X4. The real effect must be measured, because the AI also spends random numbers on factory options it does not choose. That is run X5 in the [remediation plan](../EXPERIMENTS.md#methodology-remediation-plan-proposed).

---

## 11. Proposed M3b frontend

React and SVG, as approved in D6. The change from the earlier proposal is that the interface no longer holds the match.

```mermaid
flowchart TB
  subgraph Web["web/ (proposed)"]
    SETUP["Setup screen<br/>map, callsign"]:::proposed
    CTRL["Match controller<br/>selection, waiting, playback"]:::proposed
    BOARD["Board, SVG"]:::proposed
    PANEL["Panels<br/>unit, economy, production, research"]:::proposed
    LOG["Turn order and event log"]:::proposed
    RES["Result and leaderboard"]:::proposed
  end
  SES["MatchSession<br/>RemoteSession in the published page"]:::proposed
  ENG["Engine, read-only<br/>reachable, inRange, validate, forecast"]:::built

  SETUP -->|"start or resume"| CTRL
  BOARD -->|"click"| CTRL
  PANEL -->|"choice"| CTRL
  CTRL -->|"act"| SES
  SES -->|"frames"| CTRL
  CTRL -->|"view being shown"| BOARD
  CTRL -->|"view being shown"| PANEL
  CTRL -->|"events"| LOG
  CTRL -->|"summary"| RES
  BOARD --> ENG
  PANEL --> ENG
  classDef built fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef proposed fill:#fef3c7,stroke:#b45309,color:#451a03,stroke-dasharray:5 4
```

**Arrows** show who sends what to whom.

**Rules for the frontend**

1. **No game rules in the interface.** Highlights come from `reachable` and `inRange`, disabled buttons show the text from `validate`, and the fuel outlook comes from `forecast`.
2. **The server's view always wins.** The interface never predicts a result. It shows the frames it received.
3. **One action at a time.** Input is locked while a request is open, so a double click cannot send two.
4. **Animation only replays the past.** Skipping jumps to the last frame.

```mermaid
stateDiagram-v2
  [*] --> Setup
  Setup --> Playback: match created
  Setup --> YourTurn: match resumed
  YourTurn --> YourTurn: select, preview
  YourTurn --> Sending: confirm action
  Sending --> Playback: accepted
  Sending --> YourTurn: refused, or out of date
  Sending --> NotConnected: no answer after 3 tries
  NotConnected --> Sending: retry
  Playback --> YourTurn: last frame shown or skipped
  Playback --> Result: match over
  Result --> Setup: play again
```

| Choice | Proposal | Reason |
|---|---|---|
| Rival playback | About 0.6 s each, with a skip button | A guess, to be judged by playing |
| Colour | Every faction also has a shape or letter | Readable without relying on colour |
| Rival styles | Shown by name | All other information is public, and it helps players learn |
| Actions in M3 | Move, attack, boost, build at HQ, research, recycle, pass | D5 |
| State library | None; React's own reducer | One owner, few events |

**M3b is done when** a person can finish a match against three rivals in a real browser, can see why any action is unavailable, gets a clear result, can reload without losing the match, and the match is recorded once. A public URL also needs an approved deployment.

---

## 12. Sequence: one action, including a lost reply

```mermaid
sequenceDiagram
  actor H as Human
  participant W as Match screen
  participant R as RemoteSession
  participant L as handler.ts
  participant S as session.ts
  participant D as DynamoDB

  H->>W: Click a highlighted tile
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

If two requests race, one conditional save fails. That request loads the session again and follows the same table.

Rebuilding frames costs up to one full replay (56 ms at the median on Lambda). It happens only on retries, so nothing extra has to be stored.

---

## 13. Sequence: start, finish and resume

```mermaid
sequenceDiagram
  participant R as RemoteSession
  participant L as handler.ts
  participant S as session.ts
  participant D as DynamoDB

  R->>L: POST /api/sessions: map, callsign
  L->>L: New id, token and 256-bit key
  L->>S: open(setup, keyed(key))
  S-->>L: Table, and frames of rivals who go first
  L->>D: Create SESSION item
  L-->>R: id, token, map, view, frames

  Note over R,D: ... actions as in section 12 ...

  R->>L: Last action
  L->>S: step
  S-->>L: Match over
  L->>S: audit(table, keyed(key))
  S-->>L: Same final state, summary with score
  L->>D: One transaction: close SESSION if rev unchanged,<br/>add MATCH, add BOARD row, add to STATS
  L-->>R: Frames and summary

  Note over R,D: After a reload at any point
  R->>L: GET /api/sessions/{id} with token
  L->>D: Load session
  L-->>R: Map, current view, revision, status
```

- **A repeated last action** finds the session finished and gets the same frames and summary. Totals cannot count twice, because the transaction needs an active session.
- **If the audit disagrees,** the session closes without a record, the reply says so, and an error is logged with the id only.
- **A lost reply to "create"** leaves an unused session, which expires.

---

## 14. Live today: verifying a submitted match

This route runs on AWS now. The M3a proposal removes it from the public API, because the sender knows the match seed. The function `verify` stays for tests and experiments.

```mermaid
sequenceDiagram
  participant B as Sender (test script)
  participant G as CloudFront and API Gateway
  participant H as handler.ts
  participant V as replay.ts
  participant E as Engine and AI
  participant D as DynamoDB

  B->>G: POST /api/matches<br/>callsign and replay
  G->>H: Invoke, with the secret header
  H->>H: Check header, size, JSON, callsign
  H->>V: parseReplay(input)
  V-->>H: Clean replay, or a reason (400)
  H->>V: verify(replay)
  V->>E: newMatch(config, seed, map)
  loop Until the match ends or the human is out
    alt Human's turn
      V->>E: validate the recorded action
      Note over V,E: Illegal or missing: 422
    else Rival's turn
      V->>E: aiAction recomputes the move
    end
    V->>E: apply
    E-->>V: State and events, tallied for the score
  end
  V-->>H: Outcome, rounds, score
  H->>H: Record id = hash of the replay
  H->>D: One transaction, three items
  alt New match
    D-->>H: Stored
    H-->>B: 201, summary
  else Already there
    D-->>H: Condition failed
    H-->>B: 200, fresh false, summary
  end
```

**Solid arrows** are calls, **dashed arrows** are replies. Everything here is live. No page has ever called it; for E12a a script was the sender.

**Score** (`scoreOf`), which the server computes and which is **my provisional formula, not an approved rule**:

- Victory: 1000 + 40 × rounds left. Stalemate: 400. Defeat: 0.
- Plus 30 per round survived, 150 per HQ destroyed and 10 per robot or factory destroyed.

**Storage layout** ([`cloud/store.ts`](../cloud/store.ts))

| Partition key | Sort key | Holds |
|---|---|---|
| `MATCH#<id>` | `MATCH` | Replay, summary, callsign, time |
| `BOARD#<version>` | `<score, 6 digits>#<id>` | One leaderboard row; the top 15 are read |
| `STATS#<version>` | `STATS` | Matches, victories, defeats, stalemates, starved |
