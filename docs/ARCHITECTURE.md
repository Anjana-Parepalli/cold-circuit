# Cold Circuit: System Architecture

What runs where, what talks to what, who is trusted, and why. The internals of each part are in [SYSTEM_DESIGN.md](SYSTEM_DESIGN.md). Rules and goals are in [CLAUDE.md](../CLAUDE.md), and measurements are in [EXPERIMENTS.md](../EXPERIMENTS.md).

Written on 2026-12-25 from the source code of milestones M0 to M2 and the live AWS stack.

## How to read the diagrams

Every diagram uses the same three states:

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

**State of the system today**

| Part | Code | On AWS |
|---|---|---|
| Rules engine, AI policies, replay and verification | Built, 42 tests pass | Running inside the Lambda function |
| Match-record API (HTTP API, Lambda, DynamoDB) | Built | **Live**, checked end to end one request at a time (E12a) |
| CloudFront and the private S3 site bucket | Built (template) | **Live**, serving a one-line placeholder page |
| Browser game (`web/`) | **Not written** (M3) | Not deployed |
| Online multiplayer | **Not written** (future) | Not deployed |

So the backend is deployed, but the game is not. Nobody can play Cold Circuit at the public URL yet.

---

## 1. System context

```mermaid
flowchart LR
  Player(["Player"]):::ext
  Owner(["Owner and developer"]):::ext
  Judges(["Hackathon judges"]):::ext
  subgraph CC["Cold Circuit"]
    Game["Browser game"]:::proposed
    Records["Match-record service"]:::live
    Lab["Headless experiments and tests"]:::built
  end
  Builder["AWS Builder Center article"]:::proposed
  GitHub["GitHub repository"]:::ext

  Player -->|"plays against 3 AI factions"| Game
  Game -->|"sends a finished match"| Records
  Records -->|"returns verified result and leaderboard"| Game
  Owner -->|"runs"| Lab
  Lab -->|"informs the rule numbers"| Game
  Owner -->|"deploys"| Records
  Owner -->|"pushes code"| GitHub
  Owner -->|"writes"| Builder
  Judges -->|"open the public URL"| Game
  Judges -->|"read"| Builder
  classDef built fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef live fill:#dcfce7,stroke:#15803d,color:#052e16
  classDef proposed fill:#fef3c7,stroke:#b45309,color:#451a03,stroke-dasharray:5 4
  classDef ext fill:#e5e7eb,stroke:#4b5563,color:#111827
```

**Arrows** are uses or information flows, labelled with what happens.

- **Players** need only a browser. There are no accounts and no personal data. A leaderboard name is picked from a fixed word list ([`match/callsign.ts`](../match/callsign.ts)).
- **The owner** is the only person who deploys, publishes the article and submits the entry.
- **There are no third-party services** at run time: no analytics, no external fonts, no language model.

---

## 2. Overall system architecture

```mermaid
flowchart TB
  subgraph Browser["Player's browser"]
    UI["React interface"]:::proposed
    B1["Rules engine and AI policies<br/>same TypeScript files"]:::built
    UI <--> B1
  end

  subgraph AWS["AWS account, ap-south-1 (Mumbai)"]
    CF["CloudFront<br/>HTTPS, security headers"]:::live
    S3[("S3 site bucket<br/>private")]:::live
    GW["API Gateway HTTP API<br/>10 requests/s, burst 20"]:::live
    L["Lambda verifier<br/>Node.js 24, arm64, 1024 MB"]:::live
    B2["Rules engine and AI policies<br/>same TypeScript files, bundled"]:::live
    DB[("DynamoDB table<br/>matches, leaderboard, totals")]:::live
    CW["CloudWatch Logs<br/>kept 14 days"]:::live
    CF -->|"page files"| S3
    CF -->|"/api/* plus secret header"| GW
    GW --> L
    L --- B2
    L -->|"one transaction per match"| DB
    L --> CW
  end

  subgraph Laptop["Developer's laptop, Node.js 24"]
    T["Tests"]:::built
    X["Experiments, 8 worker threads"]:::built
    B3["Rules engine and AI policies<br/>same TypeScript files"]:::built
    R[("benchmarks/results/*.json")]:::built
    T --> B3
    X --> B3
    X --> R
  end

  Browser -->|"HTTPS"| CF
  Laptop -->|"cloud/deploy.sh"| AWS
  classDef built fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef live fill:#dcfce7,stroke:#15803d,color:#052e16
  classDef proposed fill:#fef3c7,stroke:#b45309,color:#451a03,stroke-dasharray:5 4
```

**Arrows** are calls or data transfers, pointing from the caller. The plain line between Lambda and the engine means "contains".

The main idea is that **one rules engine appears three times**: in the browser for play, on the laptop for experiments, and in Lambda for verification. It is the same source, not three versions. That is why the engine may not use anything specific to browsers, Node.js or AWS.

| Component | Responsibility | Source |
|---|---|---|
| CloudFront | The only public entrance. Serves the page and forwards `/api/*`, so both share one origin and need no CORS. Adds the security headers and the secret origin header. | [`cloud/template.yaml`](../cloud/template.yaml): `Distribution`, `Headers` |
| S3 site bucket | Holds the built page. Readable only by this CloudFront distribution. | `SiteBucket`, `SiteBucketPolicy`, `SiteAccess` |
| API Gateway | Two routes, `POST /api/matches` and `GET /api/records`. Limits the request rate. | `Api`, `ApiStage`, `SubmitRoute`, `RecordsRoute` |
| Lambda verifier | Checks input, replays the match, stores the result. At most 10 copies run at once, with a 10 s timeout. | [`cloud/handler.ts`](../cloud/handler.ts): `createHandler` |
| DynamoDB | One on-demand table with point-in-time recovery. Kept if the stack is deleted. | [`cloud/store.ts`](../cloud/store.ts): `dynamoStore` |

If the API is down, the game must still be playable and only the record is lost. That is a design rule for M3, not something shown to work yet.

---

## 3. Execution environments and who computes what

```mermaid
flowchart LR
  subgraph E1["Browser: interactive, one match"]
    a1["Generate the map"]:::proposed
    a2["Check and apply every action"]:::proposed
    a3["Choose every AI turn"]:::proposed
    a4["Draw and animate"]:::proposed
  end
  subgraph E2["Lambda: once per finished match"]
    b1["Generate the map again"]:::live
    b2["Re-check the human's actions"]:::live
    b3["Choose every AI turn again"]:::live
    b4["Compute outcome and score"]:::live
  end
  subgraph E3["Laptop: thousands of matches"]
    c1["Play AI against AI"]:::built
    c2["Summarise and store results"]:::built
  end
  E1 -->|"seed and human actions, about 1.4 KB"| E2
  E3 -->|"chosen rule numbers, as code"| E1
  classDef built fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef live fill:#dcfce7,stroke:#15803d,color:#052e16
  classDef proposed fill:#fef3c7,stroke:#b45309,color:#451a03,stroke-dasharray:5 4
```

**Arrows** show what crosses between environments. Browser boxes are marked proposed because, although the engine functions exist, no page calls them yet.

| Work | Median | Worst | Where measured |
|---|---:|---:|---|
| Apply one action, including the end of a cycle | 0.009 ms | 0.27 ms | Laptop (E11) |
| List all legal actions (median 63) | 0.032 ms | 0.79 ms | Laptop (E11) |
| One AI decision | 0.31 to 0.37 ms | 7.9 ms | Laptop (E11) |
| Generate a map | 3.7 ms | 37 ms | Laptop (E11) |
| Verify a whole match | 39 ms | 94 ms | Laptop (E11) |
| Verify a whole match | 56 ms | 195 ms | Lambda (E12a, 12 matches) |

None of this has been measured in a browser or on a phone.

---

## 4. Software component boundaries and communication

```mermaid
flowchart TB
  web["web/<br/>interface"]:::proposed
  cloud["cloud/<br/>HTTP and storage"]:::live
  exp["experiments/<br/>runners and plans"]:::built
  match["match/<br/>drive a match, record it, verify it"]:::built
  ai["ai/<br/>choose an action"]:::built
  engine["engine/<br/>rules, state, maps, randomness"]:::built

  web -.-> match
  web -.-> engine
  cloud --> match
  exp --> match
  exp --> ai
  exp --> engine
  match --> ai
  match --> engine
  ai --> engine
  classDef built fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef live fill:#dcfce7,stroke:#15803d,color:#052e16
  classDef proposed fill:#fef3c7,stroke:#b45309,color:#451a03,stroke-dasharray:5 4
```

**Arrows** mean "imports". Dashed arrows are proposed. Nothing points back up, so the engine never knows who is using it.

| Boundary | What crosses it | Contract |
|---|---|---|
| anything → engine | Function calls with plain data | `apply(state, config, action)` returns `{ state, events }`; `validate(...)` returns a reason or `null` |
| match → AI | The public state, the config, the seat, a private random stream | `Policy` returns one `Action` |
| browser → API | JSON over HTTPS | `{ callsign: [n, n], replay: { v, seed, map, seat, rivals, actions } }` |
| API → browser | JSON | `{ id, fresh, verifyMs, summary }`, or `{ error }` with status 400, 403, 404, 413, 422 or 500 |
| handler → storage | The `Store` interface: `save`, `records` | Lets the tests replace DynamoDB with memory |

**One exception:** `experiments/cloud-smoke.ts` imports a match recorder from `tests/helpers.ts`. It works, but a runner should not depend on test code. It is listed as a cleanup in [DEVELOPMENT.md](../DEVELOPMENT.md).

---

## 5. State ownership, persistence and trust

```mermaid
flowchart LR
  subgraph U["Untrusted: the player's device"]
    GS["Full match state<br/>in memory only"]:::proposed
    SD["Match seed"]:::proposed
    HA["Human action list"]:::proposed
  end
  subgraph G["Gate: refuse or recompute"]
    P["parseReplay<br/>checks shape and limits"]:::live
    V["verify<br/>replays under server-side rules"]:::live
  end
  subgraph T["Trusted: AWS"]
    RS["Released rule sets<br/>part of the Lambda code"]:::live
    M[("MATCH: replay and summary")]:::live
    BD[("BOARD: score rows")]:::live
    ST[("STATS: totals")]:::live
  end
  SD --> P
  HA --> P
  P --> V
  RS --> V
  V --> M
  V --> BD
  V --> ST
  GS -.->|"never sent"| G
  classDef live fill:#dcfce7,stroke:#15803d,color:#052e16
  classDef proposed fill:#fef3c7,stroke:#b45309,color:#451a03,stroke-dasharray:5 4
```

**Arrows** show data crossing the trust boundary from left to right. The dashed arrow marks something that deliberately does not cross.

| State | Owner | Where it lives | Lifetime |
|---|---|---|---|
| Match in progress | Browser | Memory | Until the tab closes. Saving and resuming is proposed for M3. |
| Rules and numbers | Repository | [`engine/config.ts`](../engine/config.ts), shipped with page and Lambda | Until the next release. A replay names its version. |
| Finished match, leaderboard, totals | DynamoDB | One table | Kept indefinitely |
| Experiment results | Repository | `benchmarks/results/` | Permanent, never overwritten |

**What the server takes on trust:** nothing about the result. The client sends no score, no config and no AI moves. The server builds the map and rules itself, recomputes every AI turn, and rejects the record at the first illegal human action.

**What verification does not prove**

1. **That a human played unaided.** A program could choose the actions.
2. **That the player did not peek or retry.** The browser holds the seed, so a determined player could predict the weather and the rivals' choices, or replay a seed until it goes well. `observe()` hides the random state from AI policies and will hide it from the interface, but on the player's own machine that is a convention and not security. Closing this gap needs a server that keeps the seed (section 7).
3. **That each match is stored only once.** This is a **defect found in this review**. The record id is a hash of the action list exactly as it was sent. Changing the order of the fields inside an action, or adding an extra field, gives the same match a new id. A test without AWS stored one match three times, and an extra text field was saved with it. The text is never shown, but leaderboard rows can be duplicated. The fix is small (rebuild each action from its known fields in `parseReplay`) and awaits approval.

**Other protections:** a 16 KB body limit, at most 75 human actions, no more than 10 verifications at once, and a role that can touch only this one table. The origin header stops casual use of the API behind CloudFront's back. It is not user authentication, and there is no limit per visitor.

---

## 6. Match replay submission and verification

```mermaid
flowchart TD
  A["Match ends in the browser"]:::proposed --> B["POST /api/matches"]:::proposed
  B --> C{"Origin header present?"}:::live
  C -->|no| E403["403 Forbidden"]:::ext
  C -->|yes| D{"16 KB or less?"}:::live
  D -->|no| E413["413 Too large"]:::ext
  D -->|yes| F{"Valid JSON, callsign and shape?"}:::live
  F -->|no| E400["400 with the reason"]:::ext
  F -->|yes| G["Rebuild map and state<br/>from version, seed and map name"]:::live
  G --> H{"Whose turn?"}:::live
  H -->|AI| I["Recompute the AI's action"]:::live
  H -->|human| J{"Next recorded action legal?"}:::live
  J -->|"no, or none left"| E422["422 with the reason"]:::ext
  J -->|yes| K["Apply it"]:::live
  I --> K
  K --> L{"Match over or human out?"}:::live
  L -->|no| H
  L -->|"yes, but actions remain"| E422
  L -->|yes| M["Compute outcome and score"]:::live
  M --> N{"Already stored?"}:::live
  N -->|yes| O["200, fresh: false"]:::live
  N -->|no| Q["201, fresh: true"]:::live
  classDef live fill:#dcfce7,stroke:#15803d,color:#052e16
  classDef proposed fill:#fef3c7,stroke:#b45309,color:#451a03,stroke-dasharray:5 4
  classDef ext fill:#e5e7eb,stroke:#4b5563,color:#111827
```

**Arrows** show the order of checks, cheapest first. Grey boxes are refusals.

- The size, callsign and shape checks run before any game code. The function is `parseReplay` in [`match/replay.ts`](../match/replay.ts).
- The replay loop is `verify` in the same file. It calls the same `validate`, `apply` and `aiAction` functions as a live match.
- Storage is one DynamoDB transaction that writes the match, its leaderboard row and the totals together, only if the match id is new.
- The time-ordered version, with function names, is in [SYSTEM_DESIGN.md, section 12](SYSTEM_DESIGN.md#12-sequence-verifying-a-finished-match).

**Why replays agree across machines.** The rules use whole numbers. Map generation uses sine, cosine and square roots, which the JavaScript standard does not define to the last digit, so different browsers could in theory build different maps. For this review, 600 maps and 60 full matches were compared between the engines behind Chrome and Safari, and all were identical. E12a showed the same between the laptop and Lambda. Firefox has not been checked.

---

## 7. Future: server-authoritative multiplayer

**Nothing in this section exists.** It shows that the current design leads there without rewriting the rules.

```mermaid
flowchart LR
  P1["Player A's browser"]:::proposed
  P2["Player B's browser"]:::proposed
  subgraph AWS["AWS, future"]
    WS["API Gateway WebSocket API"]:::proposed
    AUTH["Sign-in"]:::proposed
    TURN["Turn function<br/>validate, apply, run AI seats"]:::proposed
    ENG["Same rules engine"]:::built
    SES[("Match sessions<br/>state, seed, revision")]:::proposed
    CLK["Turn timer<br/>AI takes over absent players"]:::proposed
  end
  P1 -->|"action"| WS
  P2 -->|"action"| WS
  WS --> AUTH
  WS --> TURN
  TURN --- ENG
  TURN <-->|"load, then save if revision unchanged"| SES
  CLK --> TURN
  TURN -->|"public state and events only"| WS
  classDef built fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef proposed fill:#fef3c7,stroke:#b45309,color:#451a03,stroke-dasharray:5 4
```

**Arrows** are messages. The server decides, and the browsers only ask and display.

| Need | Already there | Missing |
|---|---|---|
| Rules on a server | The engine runs in Lambda today | A function that applies one turn |
| Saving a match between turns | State is plain JSON, 3.8 KB at most (E11) | Session table, revision check |
| Hiding the future | `observe()` removes the random state | Keeping the seed on the server |
| Fog of war | One function decides what is visible | A version of it per faction |
| Absent players | AI policies share the action contract | Timers, reconnection, sign-in |

---

## 8. Why the game runs in the browser

Frost & Foundry, the previous project, runs its rules and AI on Lambda and stores every game in DynamoDB. Cold Circuit runs them in the browser and uses AWS to verify results. The owner approved this direction in [CLAUDE.md §10](../CLAUDE.md).

**The projects have different workloads**

| | Frost & Foundry | Cold Circuit |
|---|---|---|
| Rules language | Python, which a page cannot run directly | TypeScript, which runs in the page as it is |
| AI method | Timed search, 0.5 to 3 s of computing per move | One-step scoring, about 0.35 ms per move |
| AI turns between human turns | 1 | Up to 3 |
| What the server must ration | Scarce, heavy search time | Nothing comparable |
| Server work needed | Sessions, revisions, search leases, admission limits, cleanup job | One stateless check per finished match |

Heavy search is what justified a server there. It does not exist here.

**Arithmetic for one match** (10 rounds, 50 human actions; derived from measured figures):

| | In the browser | On the server |
|---|---:|---:|
| Requests per match | 1 | 50 |
| Waiting on the network | about 0.15 s, once | about 4 s in total, at 81 ms per action |
| Works if the API fails | Yes, by design | No |

**Speed is not the deciding argument.** At 81 ms per action, a server version would still feel responsive. The deciding reasons are:

1. **Delivery risk.** The server version needs sessions, concurrency control and saved state before the first playable match, all before tonight's deadline.
2. **One implementation of the rules.** The requirement is a single authoritative engine for play, experiments and the server. TypeScript runs in all three places.
3. **Replay was required anyway.** Matches must be reproducible from a seed, so verification costs little extra and gives AWS a real job.
4. **Fewer things that can fail** while judges are playing.

**What this choice costs**

| Cost | Consequence | Way out |
|---|---|---|
| The browser holds the seed | Future events can be predicted by a determined player | Multiplayer design in section 7 |
| No online opponents | Single player only | Section 7 |
| No saved games on the server | Closing the tab loses the match | Save the replay locally (M3 proposal) |
| Speed depends on the player's device | Unknown on slow phones | Measure in M3 |
| Less AWS to describe in the article | Smaller cloud story than Frost & Foundry | Verification by replay is the distinctive part |

**Alternatives set aside:** Python on Lambda, as before (two languages and the highest deadline risk); C++ or Rust compiled for the browser (no measured need, since an AI turn takes a third of a millisecond).

---

## 9. What is deployed

Stack `cold-circuit` in ap-south-1, all 15 resources created. Public address: https://dk8lykm3b87vq.cloudfront.net

| Checked live | Result |
|---|---|
| Page through CloudFront | 200, placeholder text only |
| API or bucket reached directly, not through CloudFront | 403 |
| 12 recorded matches submitted | All stored, with results identical to local ones |
| Same match again, altered seed, unknown version, typed name, oversized body | Recognised or refused as intended |
| Leaderboard now | Empty; the test records were deleted |

**Not checked:** simultaneous users, alarms, cost under real traffic, and restoring the table. There are no CloudWatch alarms or budget alerts for this stack.

**Deployment depends on** a valid `aws login` session, and on an artifact bucket that belongs to the account's AWS SAM setup and not to this stack. Both appear in [`cloud/deploy.sh`](../cloud/deploy.sh). An organization rule blocks CloudFormation in us-east-1, which this design does not need.

---

## 10. Architectural risks

| Risk | Likelihood | Effect | Response |
|---|---|---|---|
| Duplicate leaderboard rows through altered replays | Certain if tried | Spoiled leaderboard | Small fix, awaiting approval |
| Rule numbers change after players have records | High during tuning | Old replays no longer verify | Give every change a new version. `RULESETS` can hold several. |
| Browser and server run different releases | Medium at deploy time | "Unknown rules version" or a refused replay | Deploy the stack before the page |
| Maps differ on an untested browser | Very low | A valid match is refused | Test Firefox in M3 |
| Someone floods the API | Low | Records unavailable while play continues | Rate and concurrency limits exist |
