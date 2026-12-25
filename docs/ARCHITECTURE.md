# Cold Circuit: System Architecture

What runs where, what talks to what, who is trusted, and why. The internals of each part are in [SYSTEM_DESIGN.md](SYSTEM_DESIGN.md). Rules and goals are in [CLAUDE.md](../CLAUDE.md), and measurements are in [EXPERIMENTS.md](../EXPERIMENTS.md).

> **M3a proposal, 25 December 2026. Awaiting owner approval; nothing marked "proposed" is written.** The owner rejected the earlier design, in which the browser ran the match and therefore knew its random seed. This document now proposes that **AWS runs the match** and the browser only shows it. Section 11 describes what is live today. The earlier version is in Git at commit `cfb177d`.

## How to read the diagrams

```mermaid
flowchart LR
  A["Built: code exists and is tested"]:::built
  B["Live: built and running on AWS"]:::live
  C["Proposed: not written yet"]:::proposed
  D["Outside the system"]:::ext
  classDef built fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef live fill:#dcfce7,stroke:#15803d,color:#052e16
  classDef proposed fill:#fef3c7,stroke:#b45309,color:#451a03,stroke-dasharray:5 4
  classDef ext fill:#e5e7eb,stroke:#4b5563,color:#111827
```

Numbers are labelled **M** (measured), **D** (derived from measurements by arithmetic) or **A** (assumed).

---

## 1. System context

```mermaid
flowchart LR
  Player(["Player"]):::ext
  Owner(["Owner and developer"]):::ext
  Judges(["Hackathon judges"]):::ext
  subgraph CC["Cold Circuit"]
    Game["Browser game<br/>shows the match, sends choices"]:::proposed
    Match["Match service<br/>runs the match, keeps the secret"]:::proposed
    Records["Leaderboard and totals"]:::live
    Lab["Headless experiments and tests"]:::built
  end
  Builder["AWS Builder Center article"]:::proposed

  Player -->|"plays"| Game
  Judges -->|"play"| Game
  Judges -->|"read"| Builder
  Game -->|"one action at a time"| Match
  Match -->|"what happened, public state"| Game
  Match -->|"checked result"| Records
  Records -->|"top scores"| Game
  Owner -->|"runs"| Lab
  Owner -->|"deploys"| Match
  Owner -->|"writes"| Builder
  classDef built fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef live fill:#dcfce7,stroke:#15803d,color:#052e16
  classDef proposed fill:#fef3c7,stroke:#b45309,color:#451a03,stroke-dasharray:5 4
  classDef ext fill:#e5e7eb,stroke:#4b5563,color:#111827
```

**Arrows** are information flows. Players need only a browser: no account and no personal data. There are no third-party services at run time.

---

## 2. The decision: who runs the match?

**Requirement.** Public play must not give the browser anything from which future weather or rival randomness can be worked out ([CLAUDE.md](../CLAUDE.md) §5).

| | **A. Server runs the match** (recommended) | B. Hybrid: browser runs the rules, server deals random numbers | C. Earlier design (rejected) |
|---|---|---|---|
| Future weather and rival randomness | Hidden | Hidden, if dealt one turn at a time | Known to the browser |
| Illegal or altered play | Refused at once | Found only by replaying the finished match | Found only by replaying |
| Requests in a 50-action match (D) | 51 | 51 | 1 |
| Stored session, revisions, safe retries | Needed | **Also needed** | Not needed |
| Server computing per action | About 1.2 ms (M, laptop) | Almost none | None |
| Change to the rules engine | Three lines choose where random numbers come from | The same, plus a way for `apply` to stop and wait for the server when weather is due | None |
| Who holds the true state | One place: DynamoDB | Two places that must agree | The browser |
| If the API is down | No play | No play | Play continues |

**Why the hybrid does not pay.** Random numbers may be released only after the player has committed an action. Rivals act after every human action, so the hybrid also needs a request per action, with the same stored session behind it. All it saves is about 1.2 ms of computing. Dealing numbers for a whole round at once would cut 51 requests to about 11, but it would reveal up to five cycles of rival randomness in advance, which is what the owner ruled out.

**Recommendation: A.** It is the smallest design that meets the requirement, and it makes cheating by altering state impossible instead of merely detectable.

**What A costs us:** play stops if the API or the player's connection fails, each action waits for the network, and M3 grows by a session service. Sections 7 to 9 put numbers on these.

**Why TypeScript still matters.** The same rules files run in Lambda (to decide), in the browser (to highlight legal moves) and in Node.js (for experiments).

---

## 3. Overall architecture

```mermaid
flowchart TB
  subgraph Browser["Player's browser: untrusted"]
    UI["React and SVG interface"]:::proposed
    RS["Remote match session<br/>sends actions, holds the public view"]:::proposed
    HL["Rules engine, read-only use<br/>highlights, costs, forecast"]:::built
    UI <--> RS
    UI --> HL
  end
  subgraph AWS["AWS, ap-south-1 (Mumbai): trusted"]
    CF["CloudFront<br/>HTTPS, security headers"]:::live
    S3[("S3 site bucket")]:::live
    GW["API Gateway HTTP API"]:::live
    subgraph L["Lambda function, Node.js 24, arm64, 1024 MB"]
      H["Request handler<br/>new session routes"]:::proposed
      SC["Match session core"]:::proposed
      EN["Rules engine and AI policies"]:::live
      H --> SC --> EN
    end
    DB[("DynamoDB table<br/>new: sessions<br/>existing: matches, leaderboard, totals")]:::live
    CW["CloudWatch Logs"]:::live
    CF -->|"page files"| S3
    CF -->|"/api/*"| GW --> H
    H <-->|"load, save if unchanged"| DB
    H --> CW
  end
  Browser <-->|"HTTPS"| CF
  classDef built fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef live fill:#dcfce7,stroke:#15803d,color:#052e16
  classDef proposed fill:#fef3c7,stroke:#b45309,color:#451a03,stroke-dasharray:5 4
```

**Arrows** are calls, pointing from the caller; double arrows carry a reply that matters.

**No new AWS service is needed.** The change to [`cloud/template.yaml`](../cloud/template.yaml) is three routes in, one route out, and automatic expiry on the existing table. The function's current permissions already cover the reads, writes and transactions.

---

## 4. Who computes what

| Work | Browser | Lambda | Laptop (experiments) |
|---|---|---|---|
| Create the secret, map and turn order | | ✔ | seeded, for repeatability |
| Decide whether an action is legal | hint only | ✔ **decides** | ✔ |
| Apply the action, run rivals, draw weather | | ✔ | ✔ |
| Highlights, costs, fuel forecast | ✔ from public state | | |
| Animation, sound, layout | ✔ | | |
| Check and score a finished match | | ✔ | ✔ |

The browser may import the engine's read-only functions (`reachable`, `validate`, `inRange`, `forecast`). It never calls `apply` for a real match and never receives a state it could continue from.

---

## 5. Software components

```mermaid
flowchart TB
  subgraph W["web/"]
    ui["Interface"]:::proposed
    remote["RemoteSession"]:::proposed
  end
  subgraph C["cloud/"]
    handler["handler.ts<br/>routes, limits, tokens"]:::proposed
    store["store.ts<br/>conditional writes"]:::proposed
    keyed["Secret random source<br/>HMAC-SHA-256"]:::proposed
  end
  subgraph M["match/"]
    core["session.ts<br/>open, step, audit"]:::proposed
    parse["Strict action parser (D4)"]:::proposed
    local["LocalSession<br/>tests and development"]:::proposed
  end
  ai["ai/policy.ts"]:::built
  engine["engine/"]:::built

  ui -->|"MatchSession"| remote
  ui -.->|"MatchSession"| local
  remote -->|"HTTPS"| handler
  handler --> parse
  handler --> core
  handler --> store
  handler --> keyed
  local --> core
  core --> ai --> engine
  core --> engine
  ui -->|"read-only helpers"| engine
  classDef built fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef proposed fill:#fef3c7,stroke:#b45309,color:#451a03,stroke-dasharray:5 4
```

**Arrows** mean "uses". The dashed arrow is a development-only path that the published page would not contain.

**One boundary, two implementations (D11).** The interface talks only to `MatchSession`: it asks for an action and receives frames. `RemoteSession` sends the action to AWS. `LocalSession` runs the same `session.ts` in the same process. Both end in the same `open` and `step` functions, so no rule is written twice. Contracts are in [SYSTEM_DESIGN.md §10](SYSTEM_DESIGN.md#10-proposed-match-sessions-m3a).

---

## 6. State, secrets and trust

```mermaid
flowchart LR
  subgraph U["Untrusted: browser"]
    V["Public view and past events"]:::proposed
    T["Match id and access token"]:::proposed
    A["Chosen action and revision"]:::proposed
  end
  subgraph G["Gate: Lambda"]
    P["Check token, shape and revision"]:::proposed
    R["Rules decide"]:::built
    O["Public view only<br/>observe, minus the map"]:::proposed
  end
  subgraph S["Trusted: DynamoDB"]
    K[("Secret key")]:::proposed
    ST[("Full state, including<br/>the weather word")]:::proposed
    LOG[("Human action list")]:::proposed
  end
  T --> P
  A --> P
  P --> R
  K --> R
  ST <--> R
  R --> LOG
  R --> O --> V
  classDef built fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef proposed fill:#fef3c7,stroke:#b45309,color:#451a03,stroke-dasharray:5 4
```

**Arrows** are data flows. The only path back to the browser goes through the public view.

| State | Owner | Lifetime |
|---|---|---|
| Secret key, full state, action list | Server, one DynamoDB item per match | Expires 48 hours after the last action |
| Finished match: key, setup, actions, summary | Server, `MATCH#` item | Kept, never served publicly |
| Leaderboard row, totals | Server | Kept, public |
| Public view, past events | Browser copy, replaceable at any time | Until the tab closes |
| Match id and token | Browser storage; the server keeps only a hash of the token | Until the match ends or expires |

### Holding back the seed is not enough

Today one 32-bit seed produces the map, the turn order, the weather and the rivals' random numbers. The map and turn order are public. So I tested whether a player could work backwards from them (M, exploratory, laptop with 8 threads):

- For one of two test matches, a brute-force script recovered the exact seed in **6 minutes** and then predicted **all 14 weather draws**.
- For the other, it stopped after 23 seconds at a different seed that produces the same map. A real attacker would keep searching and use the observed weather to tell candidates apart.

**Moving today's seed to the server would therefore not meet the requirement.**

### Proposed: one key, separate outputs

Each match gets a random 256-bit key. Every random word is computed as HMAC-SHA-256 of that key and a label, cut to 32 bits.

| Label | Use | What a player can learn |
|---|---|---|
| `map`, name, size, factions, attempt | Terrain and deposits | At most this one word, which only describes the map they already see |
| `order` | Turn order | Public from the start |
| `events` | Starting word for weather | Too little to help (see below) |
| `ai`, turn, seat | One fresh word per rival turn | That turn only, once it is over |

Knowing one output says nothing about another without the key, and a 256-bit key cannot be searched.

**Weather check** (M, exploratory). The engine draws all 14 weather events from one 32-bit word. I tried all 4.3 billion words against six simulated matches. Even a player who did this would shift the published odds by at most **0.43 percentage points** at any draw, because 14 weather results carry too little information. The engine's weather code can stay as it is.

**In the code**, the seed is used in three places: `generateMap`, `newMatch` and `aiAction`. Each would ask a small `Chance` object for its word. Experiments and tests keep the current seeded source, so stored results stay reproducible. Only `cloud/` has the keyed source, so the engine stays free of Node.js features.

### Rules against leaks

1. Responses are built from an allow-list: `observe(state)` without the map, plus events.
2. The key, the weather word and the token never appear in responses, logs or error messages. A test would search every response and log line for them.
3. Finished matches do not reveal their key either.

### What secrecy does not cover

- **Rival behaviour is mostly predictable by design.** The AI code is public and largely deterministic. In 306 decisions by one style, 79% came out the same under 16 different random words (M). A player who runs that code can guess most rival moves. No secret is leaking; it is a property of the AI, and changing it would be a gameplay decision.
- **Assistance.** A player can still use a program to choose actions.
- **Retries.** A player can abandon a bad start and begin again. Abandoned matches never reach the leaderboard.

---

## 7. Checking a finished match

The server ran every step, so the result is already trusted. It is still replayed once from the key and the action list, for two reasons: it proves that the stored history explains the result, and it catches server mistakes before they reach the leaderboard.

```mermaid
flowchart TD
  A["Last action applied<br/>match over, or human out"]:::proposed --> B["Start again from key, setup and actions"]:::proposed
  B --> C["Replay every turn, rivals included"]:::proposed
  C --> D{"Same final state?"}:::proposed
  D -->|yes| E["One transaction:<br/>close session, store match,<br/>leaderboard row, totals"]:::proposed
  D -->|no| F["Close session, log an error,<br/>record nothing"]:::proposed
  E --> G["Reply with the result"]:::proposed
  F --> G
  classDef proposed fill:#fef3c7,stroke:#b45309,color:#451a03,stroke-dasharray:5 4
```

- **Later checks:** the owner can repeat this at any time from the stored `MATCH#` item, with any copy of the released rules.
- **No duplicates:** the record id is the session id. A session closes once, in the same transaction that writes the record.
- **Cost:** replaying took 56 ms at the median and 195 ms at worst on Lambda (M, E12a), added to the last action only.

### Moving from the current records

| Item | Situation | Proposal |
|---|---|---|
| Stored matches | None. The live leaderboard and totals are empty (checked today, read-only). | Nothing to convert or delete |
| `POST /api/matches` | Accepts matches whose seed the browser knew | Remove the route in the same deployment that adds sessions |
| `verify` and seed-based replays | Used by tests and experiments | Keep for those uses only |
| Rules version | Live: `cc-2` | M3 uses `cc-3`: `cc-2` with factories switched off. Each version has its own leaderboard, so old and new never mix. |

---

## 8. Workload, waiting time and cost

**Per action** (three rival turns included)

| Quantity | Median | Worst | Basis |
|---|---:|---:|---|
| Load, apply, three rivals, save as text | 1.2 ms | 5.1 ms | M, laptop, 1,453 actions, no network |
| The same on Lambda | about 1.7 ms | | D: Lambda took 1.44 times as long as the laptop (E11, E12a) |
| Reply size, compressed | 0.8 KB | 1.0 KB | M |
| Stored session | 4.2 KB | 5.1 KB | M |
| Whole request from India | 80 to 110 ms | | D: see below |
| First request after a quiet period | 575 ms | | M, E12a |

The request estimate rests on three measurements: 81 ms per action in Frost & Foundry, 94 ms for E12a submissions without the replay, and 63 to 164 ms for eight reads of the live leaderboard today. **No session request has been measured, because none exists.**

**What the player notices** (D): about 4 to 5 seconds of network time across a 50-action match. Each action is followed by about 1.8 seconds of rival animation (A), so a 0.1-second wait should be hard to notice.

**Cost of 10,000 matches** at today's Mumbai list prices, without CloudFront or credits (D):

| Part | Cost |
|---|---:|
| DynamoDB: about 6 write and 2 read units per action | $2.40 |
| API Gateway: 51 requests per match | $0.54 |
| Lambda | $0.20 |
| **Total** | **about $3** |

The earlier design cost about $0.06 on the same basis. Both are negligible at this scale.

**Capacity** (D): the current limit of 10 requests per second supports about 100 to 200 people playing at once, if each acts every 10 to 20 seconds (A). If someone flooded the API at that limit for a whole day, it would cost about $6.

---

## 9. When things go wrong

| Event | What happens |
|---|---|
| Reply lost on the way back | The browser sends the same action and revision again. The server sees it was already applied and returns the same reply. |
| Double click, or two tabs | One write wins. The other gets the same reply if the action was identical, otherwise "out of date" with the current view. |
| Page reloaded | The browser sends its id and token and gets the current view |
| Connection or API down | The match waits. The page shows "not connected" with a retry button. Nothing is lost for 48 hours. |
| Player leaves | The session expires. Nothing is recorded. |
| Function stops halfway | Nothing was saved, so a retry starts from the last good state |
| New rules released during a match | The session keeps its rules version, which stays in `RULESETS` |

**Known limits:** there is no per-visitor rate limit and no alarm. If the API is unavailable while a judge visits, the game cannot be played. A local practice mode could cover that, but it would know its own randomness, so it needs separate approval.

---

## 10. Later: local play and multiplayer

**Not authorized and not part of M3.** This only shows that the boundary holds.

```mermaid
flowchart LR
  UI["Interface"]:::proposed -->|"MatchSession"| X{" "}:::ext
  X -->|"M3"| R["RemoteSession<br/>one human, HTTP"]:::proposed
  X -->|"development"| L["LocalSession<br/>same process"]:::proposed
  X -->|"future"| N["Multiplayer session<br/>several humans, WebSocket"]:::proposed
  R --> C["session.ts: open, step, audit"]:::proposed
  L --> C
  N --> C
  C --> E["Rules engine and AI"]:::built
  classDef built fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef proposed fill:#fef3c7,stroke:#b45309,color:#451a03,stroke-dasharray:5 4
  classDef ext fill:#e5e7eb,stroke:#4b5563,color:#111827
```

Multiplayer would still need sign-in, a token per seat, messages pushed to waiting players, turn timers, and rules for absent players. The stored session, the revision check and the hidden key would carry over. An offline or hot-seat mode can never promise secrecy, because the device's owner controls it. It must be labelled as untrusted and kept off the leaderboard.

---

## 11. What is live today

Stack `cold-circuit` in ap-south-1: https://dk8lykm3b87vq.cloudfront.net

| Part | State |
|---|---|
| CloudFront, private S3 bucket, API Gateway, Lambda, DynamoDB | Live, checked one request at a time (E12a) |
| Page | One-line placeholder. **The game cannot be played yet.** |
| `POST /api/matches`, `GET /api/records` | Live, running rules `cc-2`. The first has the duplicate-record defect (R1). |
| Sessions, secret key, browser game | **Not written** |

**How the live check works:** the handler checks the origin header, size and shape, then `verify` replays the match from its seed and recomputes every rival turn. The step-by-step sequence is in [SYSTEM_DESIGN.md §14](SYSTEM_DESIGN.md#14-live-today-verifying-a-submitted-match).

**Not checked:** simultaneous users, alarms, cost under real traffic, restoring the table. Nothing has been deployed since E12a.

---

## 12. Architectural risks

| Risk | Likelihood | Effect | Response |
|---|---|---|---|
| The session service takes longer than planned today | Medium | Less time for playtest and article | Build it first, behind tests. Leave M4 out of the release if needed. |
| API trouble while judges play | Low | No play | Clear message and retry; optional practice mode |
| Secret leaks through a careless field or log | Low | Weather predictable in that match | Allow-list, automated leak test |
| Browser and server run different releases | Medium at deploy time | Refused actions | Deploy the stack before the page; sessions name their version |
| Slow first request | Certain after quiet periods | About half a second at the start | The setup screen covers it |
| Duplicate records through the live route | Certain if tried | Spoiled leaderboard | D4 fix and removal of the route; awaiting an approved deployment |
