# Cold Circuit: System Architecture

What runs where, what talks to what, who is trusted, and why. The internals of each part are in [SYSTEM_DESIGN.md](SYSTEM_DESIGN.md). Rules and goals are in [CLAUDE.md](../CLAUDE.md), and measurements are in [EXPERIMENTS.md](../EXPERIMENTS.md).

> **As built and live on 25 December 2026**: milestone M3b, the changes from the owner's playtest, and online multiplayer. The proposal it came from is in Git at commit `4857376`.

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
  Player(["Players, at one device<br/>or each at their own"]):::ext
  Judges(["Hackathon judges"]):::ext
  Owner(["Owner and developer"]):::ext
  subgraph CC["Cold Circuit"]
    Game["Browser game"]:::live
    Match["Match service<br/>runs online matches, keeps their secret"]:::live
    Records["Records<br/>verified online matches<br/>of one person against AI"]:::live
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

**Requirement** ([CLAUDE.md](../CLAUDE.md) §5). Local play, alone or with several people at one device, and online play in which the browser cannot learn future weather or rival randomness. The owner later added online play with friends (section 10).

| | **On this device** | **Online** |
|---|---|---|
| Who plays | One person, or several taking turns; or nobody, to watch | One to four people, each on their own device |
| Who runs the rules and the AI | The page | AWS Lambda |
| Randomness | A 32-bit seed the player may see and reuse | A 256-bit key that never leaves the server |
| Can the player look ahead? | Yes, with effort. It is their device. | No |
| Waiting per action | None | One request |
| Needs a connection | Only to load the page | For every action |
| Result | Not trusted, stays on the device | Replayed. It joins the public records if one person played against AI, and stays private among friends. |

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
    STO[("Browser storage<br/>local replay, online id and token,<br/>lobby code and token")]:::live
    UI <-->|"MatchSession"| LS
    UI <-->|"MatchSession"| OS
    UI <--> STO
  end
  subgraph AWS["AWS, ap-south-1 (Mumbai)"]
    CF["CloudFront<br/>HTTPS, security headers"]:::live
    S3[("S3 site bucket, private")]:::live
    GW["API Gateway HTTP API<br/>7 routes, rate limits"]:::live
    L["Lambda, Node.js 24, arm64, 1024 MB<br/>handler, rules, AI, keyed randomness"]:::live
    DB[("DynamoDB, one table<br/>sessions, lobbies, matches, records, totals")]:::live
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
| Finished online match of one person: key, choices, report | Server, never served | Kept |
| Finished match between friends | Server | 48 hours after the last action |
| Records and totals | Server, public | Kept |
| Lobby: code, map, who has joined | Server; browser storage keeps the code and the player's token | 2 hours |
| Id and token of an online match | Browser storage, a different token for each player; the server keeps only hashes | Until the match is finished or replaced |

### Why online matches use a key instead of a seed

Before M3b, one 32-bit seed produced everything, including the public map. In a test (M, exploratory), a script recovered a match's seed from its map and turn order in **6 minutes** and then predicted all 14 weather draws. Hiding the seed would not have been enough.

Online, every random value is an HMAC-SHA-256 of a 256-bit key and a label that says what it is for: map, turn order, **each round's weather separately**, or one rival's turn. Knowing any of them says nothing about another. The published weather odds are unchanged, and matches have the same character as seeded ones (experiment K1).

### Rules against leaks

1. Replies are built field by field. A new field is private until someone adds it.
2. The state holds no random numbers, so no view of it can leak one.
3. Logs contain the match id, revision, duration, map and number of players, but no lobby codes. A test searches replies and logs for the key, the token and its hash.
4. Finished matches do not reveal their key either.

### Matches between friends

- **A lobby code lets anyone in who has it.** It has 8 random letters and digits (about 850 billion combinations), works for 2 hours at most, and is useless once the match starts. The invitation link carries it behind the `#`, which browsers do not send to servers, and the page removes it from the address bar.
- **The code is not the key to a seat.** Each browser makes its own 256-bit token when it joins. A player can act only for their own faction, on their own turn.
- **Nobody is identified.** There are no names, accounts or chat. Players appear as factions.
- **Private:** these matches never enter the public records, and the server deletes them 48 hours after the last action.

### What this does not cover

- **Rivals are mostly predictable by design.** Their code is public. In 306 decisions by one style, 79% were the same under 16 different random values (M).
- **Assistance.** A player can let a program choose their actions. The records cannot tell.
- **Fresh starts.** A player can abandon a bad beginning. Abandoned matches are not counted.
- **Local matches** promise no secrecy at all.

---

## 7. Checking a finished online match

```mermaid
flowchart TD
  A["Last action applied<br/>match over, or no human left"]:::live --> B["Start again from key, setup and choices"]:::live
  B --> C["Replay every turn, rivals included"]:::live
  C --> D{"Same final state?"}:::live
  D -->|yes| P{"One person<br/>against AI?"}:::live
  P -->|yes| E["One transaction:<br/>close session, store match,<br/>recent list, totals"]:::live
  P -->|"no, friends"| Q["Close session,<br/>record nothing"]:::live
  D -->|no| F["Close session, log an error,<br/>record nothing"]:::live
  Q --> G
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

In a full match played through Chrome, the page waited 55 ms at the median and 158 ms at worst for an answer. The closing request, which includes the replay, took the function 115 ms. Rival turns are then shown for 1.5 seconds each, so the wait should be hard to notice.

After the lobby went live, 812 requests, mostly friends' browsers asking for news, took the function 4 ms at the median and 237 ms at most (M).

**Stored per match** (M): about 4 to 5 KB. **On this device** there is no waiting: one action with all rival turns takes a few milliseconds.

**Cost of 10,000 online matches of one person** at Mumbai list prices, without CloudFront or credits (D): DynamoDB about $2.40, API Gateway $0.54, Lambda $0.20, together **about $3**. Local matches cost only the page load, about 150 KB compressed.

**Capacity.** The API accepts 20 requests per second with bursts of 40, and 2 new lobbies per second with bursts of 10. At one action every 10 to 20 seconds (A), that is roughly 200 to 400 people at once (D). Requests above the limit are refused, and the page repeats them. No load test has been run.

**Matches between friends** ask more often: every 2 seconds while waiting, every 10 seconds on one's own turn. Four people produce about 1.6 requests per second, so the limit allows roughly 12 such matches at once (D). Half an hour of play is about 2,900 requests, or about one US cent (D).

---

## 9. When things go wrong

| Event | What happens |
|---|---|
| Reply lost on the way back | The page sends the same action and revision again. The server sees it was applied and returns the same reply. |
| Double click, or two tabs | One write wins. The other gets the same reply if the action was identical, otherwise the current view. |
| Page reloaded | The start screen offers to continue the local match, continue the online match, or return to the lobby |
| Connection or API down | The page tries three times, then says the action is not confirmed and offers "Send again". Local matches are unaffected. |
| Two matches end at the same moment | DynamoDB may cancel one transaction. The server looks again and repeats it. Found by the live check. |
| A player alone leaves | The session expires. Nothing is recorded. |
| A friend loses contact | After 60 seconds on their turn, an AI (Engineer) plays for them. From 150 seconds without contact it does so at once. When they return, the next turn is theirs again. |
| Everybody leaves | Nothing happens any more, since turns only move on when somebody asks. The session expires. |
| A friend keeps the page open but does not play | The match waits. There is no turn timer. |
| Function stops halfway | Nothing was saved, so a retry starts from the last good state |
| New rules released during a match | The session names its rules version, which must stay in `RULESETS` |

**Known limits:** rate limits apply to everyone together, not per visitor. There are no operational alarms. A monthly budget of 10 USD for the whole AWS account sends emails at 10%, 20%, 50% and 100%; it does not stop spending.

---

## 10. Online multiplayer

**The owner asked for this on 25 December, after earlier versions of the specification had left it for later.** Friends meet in a lobby, and the host starts whenever they like.

```mermaid
flowchart LR
  H["Host's browser"]:::live -->|"open, settings, start"| L["Lobby<br/>code, seats, map"]:::live
  F["Friends' browsers"]:::live -->|"join with the code"| L
  L -->|"start: one token per person,<br/>AI in the empty seats"| M["Session<br/>the same as for one player"]:::live
  H -->|"own action"| M
  F -->|"own action"| M
  M -->|"news every 2 seconds"| H
  M -->|"news every 2 seconds"| F
  AI["AI stand-in"]:::live -.->|"plays for whoever<br/>lost contact"| M
  classDef live fill:#dcfce7,stroke:#15803d,color:#052e16
```

**Arrows** are requests, or what they bring back.

**Why asking every two seconds, and not a WebSocket?** Frost & Foundry does the same, it needs no new AWS service, and a turn-based game can wait two seconds. A WebSocket would show moves at once, but adds connection handling on the server. It stays an option.

**Why the AI's turns need no special case in the replay:** the stand-in's choice is stored like the absent player's own. Replaying the match gives the same end without knowing who chose.

---

## 11. Architectural risks

| Risk | Likelihood | Effect | Response |
|---|---|---|---|
| API trouble while judges play | Low | No online play | Local play needs no API |
| Secret leaks through a careless field or log | Low | Weather predictable in that match | Named fields only, leak test |
| Page and server run different releases | Medium during a deploy | Refused actions | Deploy the stack first; sessions name their version |
| Slow first request | Certain after quiet periods | Up to about a second at the start | Happens while the match is being created |
| A flood of requests | Low | Online play blocked for everyone, small cost | Global rate limits and budget emails |
