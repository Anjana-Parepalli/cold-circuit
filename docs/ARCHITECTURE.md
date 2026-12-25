# Cold Circuit: System Architecture

What runs where, what talks to what, who is trusted, and why. The internals of each part are in [SYSTEM_DESIGN.md](SYSTEM_DESIGN.md). Rules and goals are in [CLAUDE.md](../CLAUDE.md), and measurements are in [EXPERIMENTS.md](../EXPERIMENTS.md).

> **As built in milestone M3b, 25 December 2026**, following the owner's approval of two ways to play. The proposal it came from is in Git at commit `4857376`.

## How to read the diagrams

```mermaid
flowchart LR
  A["Built: exists and is tested"]:::built
  B["Live: also runs on AWS or on the public page"]:::live
  C["Later: not written, not authorized"]:::proposed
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
  Player(["Player, or several<br/>at one device"]):::ext
  Judges(["Hackathon judges"]):::ext
  Owner(["Owner and developer"]):::ext
  subgraph CC["Cold Circuit"]
    Game["Browser game"]:::live
    Match["Match service<br/>runs online matches, keeps their secret"]:::live
    Records["Records<br/>verified online matches"]:::live
    Lab["Headless experiments and tests"]:::built
  end
  Builder["AWS Builder Center article"]:::proposed

  Player -->|"plays"| Game
  Judges -->|"play"| Game
  Judges -->|"read"| Builder
  Game -->|"online: one action at a time"| Match
  Match -->|"what happened"| Game
  Match -->|"checked result"| Records
  Records -->|"statistics"| Game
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

## 2. The decision: two ways to run a match

**Requirement** ([CLAUDE.md](../CLAUDE.md) §5). Local play, alone or with several people at one device, and online play in which the browser cannot learn future weather or rival randomness.

| | **On this device** | **Online** |
|---|---|---|
| Who plays | One person, or several taking turns | One person against three rivals |
| Who runs the rules and the AI | The page | AWS Lambda |
| Randomness | A 32-bit seed the player may see and reuse | A 256-bit key that never leaves the server |
| Can the player look ahead? | Yes, with effort. It is their device. | No |
| Waiting per action | None | One request |
| Needs a connection | Only to load the page | For every action |
| Result | Not trusted, stays on the device | Replayed, then added to the public records |

**Why both.** A game on the player's device can never keep a secret from its owner, and a game on a server stops when the connection does. Each way covers the other's weakness.

**Why it costs little.** The rules, the AI and the match flow are the same TypeScript files in both places. Only the source of randomness and the storage differ. There is no second set of rules to keep in step.

**Alternatives set aside in M3a:** a browser that knows the seed for public matches (rejected by the owner), and a hybrid in which the browser runs the rules while the server deals random numbers. The hybrid needs the same stored session and the same number of requests, and saves about 1.2 ms of computing per action.

---

## 3. Overall architecture

```mermaid
flowchart TB
  subgraph Browser["Player's browser"]
    UI["React and SVG interface"]:::live
    subgraph PL["On this device"]
      LS["Local session<br/>rules, AI, seed"]:::live
    end
    OS["Online session<br/>sends actions, holds the view"]:::live
    STO[("Browser storage<br/>local replay, online id and token")]:::live
    UI <-->|"MatchSession"| LS
    UI <-->|"MatchSession"| OS
    UI <--> STO
  end
  subgraph AWS["AWS, ap-south-1 (Mumbai)"]
    CF["CloudFront<br/>HTTPS, security headers"]:::live
    S3[("S3 site bucket, private")]:::live
    GW["API Gateway HTTP API<br/>4 routes, rate limits"]:::live
    L["Lambda, Node.js 24, arm64, 1024 MB<br/>handler, rules, AI, keyed randomness"]:::live
    DB[("DynamoDB, one table<br/>sessions, matches, records, totals")]:::live
    CW["CloudWatch Logs"]:::live
    CF -->|"page files"| S3
    CF -->|"/api/*"| GW --> L
    L <-->|"load, save if unchanged"| DB
    L --> CW
  end
  UI -->|"loads the page"| CF
  OS <-->|"HTTPS"| CF
  classDef live fill:#dcfce7,stroke:#15803d,color:#052e16
```

**Arrows** are calls, pointing from the caller; double arrows carry a reply that matters.

**What each service is for**

| Service | Job | Why this one |
|---|---|---|
| CloudFront | One address for page and API, HTTPS, security headers | No cross-origin setup; the API accepts only requests that came through it |
| S3 | Page files | Private; only CloudFront can read it |
| API Gateway (HTTP API) | Routes and rate limits | Cheapest managed way to reach Lambda |
| Lambda | Runs the rules | Nothing runs, or costs, between actions |
| DynamoDB | Sessions and records | Conditional writes and transactions stop double play; old sessions delete themselves |
| CloudWatch | Logs, kept 14 days | Match id, revision, time taken. No secrets. |

Everything is described in one template, [`cloud/template.yaml`](../cloud/template.yaml).

---

## 4. Who computes what

| Work | Local match | Online match | Experiments |
|---|---|---|---|
| Map, turn order, weather | Browser, from the seed | Lambda, from the key | Laptop, from the seed |
| Decide whether an action is legal | Browser | Lambda decides, browser only hints | Laptop |
| Rival turns | Browser | Lambda | Laptop |
| Highlights, costs, fuel forecast | Browser | Browser, from the public view | |
| Animation and layout | Browser | Browser | |
| Outcome and statistics | Browser | Lambda, after a replay | Laptop |

---

## 5. Software components

```mermaid
flowchart TB
  subgraph W["web/"]
    ui["Screens"]:::live
    online["online.ts"]:::live
  end
  subgraph C["cloud/"]
    handler["handler.ts<br/>routes, limits, tokens"]:::live
    store["store.ts<br/>conditional writes"]:::live
    keyed["keyed.ts<br/>HMAC-SHA-256"]:::live
    memory["memory.ts, dev.ts<br/>stand-ins for development"]:::built
  end
  subgraph M["match/"]
    local["local.ts"]:::live
    core["session.ts<br/>open, step, rebuild, audit"]:::live
    parse["action.ts, replay.ts, report.ts"]:::live
  end
  ai["ai/policy.ts"]:::live
  engine["engine/"]:::live

  ui -->|"MatchSession"| local
  ui -->|"MatchSession"| online
  online -->|"HTTPS"| handler
  handler --> store
  handler --> keyed
  memory -.-> handler
  handler --> core
  local --> core
  core --> parse
  core --> ai --> engine
  ui -->|"read-only helpers"| engine
  classDef built fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef live fill:#dcfce7,stroke:#15803d,color:#052e16
```

**Arrows** mean "uses". The dashed arrow exists only in development and tests. Contracts are in [SYSTEM_DESIGN.md §10](SYSTEM_DESIGN.md#10-match-sessions).

---

## 6. State, secrets and trust

```mermaid
flowchart LR
  subgraph U["Untrusted: browser"]
    A["Chosen action, revision, token"]:::live
    V["Public view and past events"]:::live
    LM["Local matches<br/>seed, state, result"]:::live
  end
  subgraph G["Gate: Lambda"]
    P["Check origin, size, token,<br/>expiry, shape, revision"]:::live
    R["Rules decide"]:::live
    O["publicPart<br/>named fields only"]:::live
  end
  subgraph S["Trusted: DynamoDB"]
    K[("Secret key")]:::live
    ST[("State and action list")]:::live
    REC[("Records")]:::live
  end
  A --> P --> R
  K --> R
  ST <--> R
  R --> O --> V
  R -->|"after the audit"| REC
  LM -.-x|"never accepted"| REC
  classDef live fill:#dcfce7,stroke:#15803d,color:#052e16
```

**Arrows** are data flows. The only path back to the browser goes through a function that lists each field it sends. The crossed line marks what is refused.

| State | Owner | Lifetime |
|---|---|---|
| Local match: seed, choices | Browser storage | Until the match is finished or replaced |
| Online match: key, state, choices | Server | 48 hours after the last action |
| Finished online match: key, choices, report | Server, never served | Kept |
| Records and totals | Server, public | Kept |
| Id and token of an online match | Browser storage; the server keeps only a hash of the token | Until the match is finished or replaced |

### Why online matches use a key instead of a seed

Before M3b, one 32-bit seed produced everything, including the public map. In a test (M, exploratory), a script recovered a match's seed from its map and turn order in **6 minutes** and then predicted all 14 weather draws. Hiding the seed would not have been enough.

Online, every random value is an HMAC-SHA-256 of a 256-bit key and a label that says what it is for: map, turn order, **each round's weather separately**, or one rival's turn. Knowing any of them says nothing about another. The published weather odds are unchanged, and matches have the same character as seeded ones (experiment K1).

### Rules against leaks

1. Replies are built field by field. A new field is private until someone adds it.
2. The state holds no random numbers, so no view of it can leak one.
3. Logs contain the match id, revision and duration. A test searches replies and logs for the key, the token and its hash.
4. Finished matches do not reveal their key either.

### What this does not cover

- **Rivals are mostly predictable by design.** Their code is public. In 306 decisions by one style, 79% were the same under 16 different random values (M).
- **Assistance.** A player can let a program choose their actions. The records cannot tell.
- **Fresh starts.** A player can abandon a bad beginning. Abandoned matches are not counted.
- **Local matches** promise no secrecy at all.

---

## 7. Checking a finished online match

```mermaid
flowchart TD
  A["Last action applied<br/>match over, or human out"]:::live --> B["Start again from key, setup and choices"]:::live
  B --> C["Replay every turn, rivals included"]:::live
  C --> D{"Same final state?"}:::live
  D -->|yes| E["One transaction:<br/>close session, store match,<br/>recent list, totals"]:::live
  D -->|no| F["Close session, log an error,<br/>record nothing"]:::live
  E --> G["Reply with outcome and statistics"]:::live
  F --> G
  classDef live fill:#dcfce7,stroke:#15803d,color:#052e16
```

The server ran every step itself, so this is an **integrity check**: it shows that the stored history explains the result and catches storage or server faults. It does not prove that the rules are right; the tests are for that.

- **No duplicates:** the record belongs to the session id, and a session closes once, in the same transaction that writes the record.
- **No score.** Outcomes are kept apart from descriptive statistics, and there is no ranking.

### What happened to the earlier design

| Item | Now |
|---|---|
| `POST /api/matches`, which accepted finished matches from outside | Removed. The live address answers 404. |
| Score, callsigns, leaderboard | Removed from the code |
| Their stored items (`BOARD#`, `STATS` sort key) | Neither read nor written. None were stored at the time. Nothing was deleted. |
| Seed-based replays | Kept for local matches, tests and experiments. The older format still reads. |

---

## 8. Workload, waiting time and cost

**Online, measured on the live site** (M, E12b, from the owner's laptop)

| Request | Median | 95% within | Slowest |
|---|---:|---:|---:|
| One action, with all rival turns | 100 ms | 137 ms | 144 ms |
| Repeated action (reply lost) | 117 ms | 152 ms | 164 ms |
| Resume a match | 73 ms | 192 ms | 237 ms |
| Start a match, mostly on a cold function | 561 ms | 826 ms | 871 ms |

In a full match played through Chrome, the page waited 55 ms at the median and 158 ms at worst for an answer. The closing request, which includes the replay, took the function 115 ms. Each action is followed by about two seconds of rival animation, so the wait should be hard to notice.

**Stored per match** (M): about 4 to 5 KB. **On this device** there is no waiting: one action with all rival turns takes a few milliseconds.

**Cost of 10,000 online matches** at Mumbai list prices, without CloudFront or credits (D): DynamoDB about $2.40, API Gateway $0.54, Lambda $0.20, together **about $3**. Local matches cost only the page load, about 150 KB compressed.

**Capacity.** The API accepts 20 requests per second with bursts of 40, and 2 new matches per second with bursts of 10. At one action every 10 to 20 seconds (A), that is roughly 200 to 400 people at once (D). Requests above the limit are refused, and the page repeats them. No load test has been run.

---

## 9. When things go wrong

| Event | What happens |
|---|---|
| Reply lost on the way back | The page sends the same action and revision again. The server sees it was applied and returns the same reply. |
| Double click, or two tabs | One write wins. The other gets the same reply if the action was identical, otherwise the current view. |
| Page reloaded | "Continue your match" on the start screen, for local and online matches |
| Connection or API down | The page tries three times, then says the action is not confirmed and offers "Send again". Local matches are unaffected. |
| Two matches end at the same moment | DynamoDB may cancel one transaction. The server looks again and repeats it. Found by the live check. |
| Player leaves | The session expires. Nothing is recorded. |
| Function stops halfway | Nothing was saved, so a retry starts from the last good state |
| New rules released during a match | The session names its rules version, which must stay in `RULESETS` |

**Known limits:** rate limits apply to everyone together, not per visitor. There are no operational alarms. A monthly budget of 10 USD for the whole AWS account sends emails at 10%, 20%, 50% and 100%; it does not stop spending.

---

## 10. Later: online multiplayer

**Not authorized.** This only shows where it would fit.

```mermaid
flowchart LR
  UI["Interface"]:::live -->|"MatchSession"| L["Local session<br/>one or more humans"]:::live
  UI -->|"MatchSession"| R["Online session<br/>one human"]:::live
  UI -.->|"MatchSession"| N["Online multiplayer<br/>several humans, WebSocket"]:::proposed
  L --> C["session.ts<br/>stops at every human seat"]:::live
  R --> C
  N -.-> C
  classDef live fill:#dcfce7,stroke:#15803d,color:#052e16
  classDef proposed fill:#fef3c7,stroke:#b45309,color:#451a03,stroke-dasharray:5 4
```

The core already handles several humans, because local multiplayer needs it. Still missing: a token per seat, messages pushed to waiting players, turn timers, and rules for absent players.

---

## 11. Architectural risks

| Risk | Likelihood | Effect | Response |
|---|---|---|---|
| API trouble while judges play | Low | No online play | Local play needs no API |
| Secret leaks through a careless field or log | Low | Weather predictable in that match | Named fields only, leak test |
| Page and server run different releases | Medium during a deploy | Refused actions | Deploy the stack first; sessions name their version |
| Slow first request | Certain after quiet periods | Up to about a second at the start | Happens while the match is being created |
| A flood of requests | Low | Online play blocked for everyone, small cost | Global rate limits and budget emails |
