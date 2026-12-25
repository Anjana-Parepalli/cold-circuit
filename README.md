# Cold Circuit

A turn-based strategy game about robots, scarcity and a very cold place. Three or four factions share a frozen coast with a limited amount of fuel and scrap. You command one of them. The last faction standing wins.

**Play it: https://dk8lykm3b87vq.cloudfront.net** (no account needed)

> **Status, 25 December 2026: playable, and shaped by several rounds of the owner's playtest feedback.** All balance evidence so far comes from AI players.

| Document | What it covers |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | What runs where, what is trusted, and why there are two ways to run a match |
| [docs/SYSTEM_DESIGN.md](docs/SYSTEM_DESIGN.md) | How the engine, maps, AI, sessions, interface and experiments work |
| [DEVELOPMENT.md](DEVELOPMENT.md) | Progress, decisions, known problems, next steps |
| [EXPERIMENTS.md](EXPERIMENTS.md) | Hypotheses, methods and measured results |
| [CLAUDE.md](CLAUDE.md) | The specification |

## Four ways to play

| Mode | Who | Where the match runs |
|---|---|---|
| **Solo** | You against two or three rivals | In your browser. Enter a seed to play the same match again. |
| **Local multiplayer** | Several people taking turns at one device; rivals can fill the other seats | In your browser |
| **Online multiplayer** | You and up to three friends, each on their own device. You open a private lobby and share its code or link; AI factions fill the empty seats. | On AWS. Nobody can look ahead. Matches with friends stay private; a match you start alone joins the public records. |
| **Spectator** | Nobody: AI factions fight each other while you watch, pause or step through | In your browser |

**New to the game?** "Play the tutorial" on the start screen opens a guided practice match: 14 short lessons in about three minutes, each with a pink arrow to what you should look at or click. You can skip it at any time and play the match on.

**Sound.** Moves, attacks, building, research, weather and the end of a match have short sound effects, for you and, more quietly, for your rivals. Rival turns take 1.5 seconds each, adjustable from 1 to 5, so sounds don't run into each other. There is no music. The speaker button at the top turns them off.

You can reload or come back later in every mode you play yourself, except the tutorial: the start screen offers to continue.

## How the game works

**Goal.** Destroy the rival headquarters (HQs), or outlast everyone. A faction is out when its HQ falls or when it has missed five fuel payments. If several are left after round 25, nobody wins.

**Your turn.** Each faction takes **one action per turn**: move a robot, attack, order a robot, research, boost a Harvester, build or dismantle a factory, recycle a robot, or pass. When every surviving faction has acted, a *cycle* ends. Five cycles make a *round*, and rounds alternate between day and night.

**At the end of each cycle**

1. You receive a little income, plus whatever your Harvesters extract.
2. You pay fuel upkeep, which grows with your fleet, with time, at night and in a cold snap.
3. Robots under construction get closer to completion.
4. Factions that have missed too many payments are eliminated.

| Robot | Role |
|---|---|
| Harvester | Extracts fuel and scrap, builds factories |
| Raider | Fast, strong attacker at close range. Two side by side hit harder. |
| Mortar | Artillery with a range of 2 to 5 tiles. Needs research. |
| Bulwark | Tough; reduces damage to itself and its neighbours |

**The map** is irregular: coastlines, mountains, lakes and narrow necks. Movement is in four directions, and every robot and building blocks the way, including your own. You can see everything except future weather.

**Running out of fuel** is dangerous but not the end. The background of the map pulses red when your fuel lasts three more cycles or less, and faster when you can't pay. Robots can still crawl one tile, income continues, and each paid cycle repairs one missed payment.

**Destroying a robot** in an attack gives you a quarter of its scrap price.

**Technology** is a tree of eleven that you climb from the top down. Three starters lead to three advanced ones (Ballistics I to II, Ice Treads to Plating, Deep Drills to Lean Burners), and those to five more. Pack Tactics and Winter Gear each join two branches.

**Weather** is drawn at the start of each round. The bar at the top shows the chances for the next one. A blizzard slows robots and shortens the reach of Mortars; a cold snap costs fuel.

**Rivals are open books.** Click a rival's robot, structure or name to see its reserves, orders and technology.

"How to play" in the game lists every number.

**There is no score.** A match ends in victory, defeat or stalemate. Statistics such as robots built or fuel extracted are shown beside the outcome, never mixed into it.

### What is settled and what is not

| Status | Items |
|---|---|
| **Confirmed** | The rules above, factories, research, recycling, three or more factions, last faction standing as the only way to win |
| **Current experiment, not final balance** | Rule set `cc-4`: 25 rounds, technologies, pack bonus, salvage, all prices, robot statistics, upkeep, weather odds and deposit sizes, in [`engine/config.ts`](engine/config.ts) |
| **Open** | Share of HQ kills, match length, any further tuning |

## Computational foundations

A match is a sequential decision problem with several competing agents, a fixed horizon and chance events.

| Idea | Where it is used |
|---|---|
| **State machine with pure transitions** | `apply(state, config, action, chance)` returns a new state and never changes the old one |
| **Breadth-first search** | Movement range, AI routes, map connectivity |
| **Utility-based decisions** | Each rival scores every legal action (about 63 per turn) and takes the best. No learning, no language model, no search through future turns. |
| **Procedural generation with checks** | Maps come from smooth noise and are accepted only if they pass connectivity and fairness tests |
| **Deterministic replay** | A match can be rebuilt from its random source and the human choices. This resumes local matches and audits online ones. |
| **Keyed randomness** | Online, every random value is an HMAC-SHA-256 of a secret key and a label, so seeing one reveals nothing about another |
| **Paired experiments** | Rule variants play the same seeds, maps and seats; uncertainty is estimated over whole seeds |

## Architecture in brief

```mermaid
flowchart LR
  subgraph B["Browser"]
    UI["Interface"]:::live
    LOC["Local match<br/>rules and AI"]:::live
    UI <--> LOC
  end
  UI -->|"page, online actions"| CF["CloudFront"]:::live
  CF --> S3[("S3: page files")]:::live
  CF --> API["API Gateway and Lambda<br/>the same rules and AI,<br/>secret randomness"]:::live
  API <--> DB[("DynamoDB<br/>matches, lobbies, records")]:::live
  LAB["Tests and experiments<br/>the same rules and AI"]:::built
  classDef built fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef live fill:#dcfce7,stroke:#15803d,color:#052e16
```

One set of TypeScript files holds the rules and the AI. It runs in the browser for local matches, in Lambda for online ones, and in Node.js for experiments. The interface talks to both kinds of match through one boundary, `MatchSession`, and does not know which one it has.

**Online**, the browser sends one action at a time. Lambda checks it, plays the rivals, and saves the new state only if nobody else changed it in between. Friends' browsers ask for news every two seconds. If someone loses contact for a minute, an AI plays for them until they return. A finished match is replayed before it can enter the records.

## Technology

| Area | Choice |
|---|---|
| Language | TypeScript 7, run directly by Node.js 24 |
| Interface | React 19, SVG, Vite 8 |
| Tests | Node's built-in test runner; Playwright for the browser |
| AWS | CloudFront, S3, API Gateway HTTP API, Lambda, DynamoDB, CloudWatch Logs |
| Infrastructure | One CloudFormation template, with the Lambda bundled by esbuild |

## Repository

| Path | Contents |
|---|---|
| `engine/` | Rules, state, maps, randomness interface, all game numbers |
| `ai/` | Rival styles and experiment controls |
| `match/` | Sessions, action parser, replays, reports |
| `web/` | The browser game |
| `cloud/` | Lambda handler, storage, secret randomness, template, deploy script, local stand-in |
| `experiments/` | Plans, runner, metrics, analysis, live check |
| `benchmarks/` | All raw results, and archived one-off scripts |
| `tests/` | 105 automated tests, and `browser/`, which plays the game through clicks |
| `docs/` | Architecture and system design |

## Run it

You need Node.js 24 or later.

```bash
git clone https://github.com/Anjana-Parepalli/cold-circuit.git
cd cold-circuit
npm ci
npm run dev          # the game, at http://localhost:5173
npm run api          # in a second terminal, only for online matches; keeps them in memory
```

```bash
npm test                                              # rules, sessions, API, metrics
npm run typecheck
npm run test:browser -- http://localhost:5173 chrome  # plays whole matches; also firefox, webkit
```

Experiments refuse to run on uncommitted code, and never overwrite a result:

```bash
node experiments/run.ts x5-factories   # 3,200 AI matches, about 35 seconds on 8 cores
```

To deploy to your own AWS account, sign in with the AWS CLI and run `cloud/deploy.sh all`. The script expects the artifact bucket that AWS SAM creates in an account.

## Testing and experiments

**Tests** cover the rules, conservation of resources, map validity, sessions with one or several people, lobbies, statistics, and the API under repeated, simultaneous, stale, malformed and unauthorized requests. **In the browser**, scripts played complete solo, local multiplayer and online matches, alone and with a friend in a second browser, watched AI matches and completed the tutorial. Between them they used Chrome, Firefox and WebKit and every kind of action.

| Finding (AI against AI) | Evidence |
|---|---|
| A typical match lasts 9 to 11 rounds, about 45 to 55 human actions | X4, X5, X9 |
| Moving fuel from home to contested ground cut the share of decided matches won by staying at home from 43% to 22% | X3 |
| That average hides the map: staying at home does best on Caldera and almost never wins on The Crossing | X4, X5 |
| Switching factories off changes 2% to 3% of matches, because the AI almost never builds one. Their value to people is unknown. | X5 |
| Linking the technologies left match length and styles about the same, and made staying at home slightly weaker | X8 |
| The latest rules (`cc-4`) make matches slightly shorter and move wins from the Engineer to the Tycoon, mostly through the new technologies | X9 |
| The 25-round limit is never reached: rising upkeep ends every match by round 15 | X9 |
| The secret randomness plays like the seeded one | K1 |
| Only about 19% to 21% of eliminations come from destroying an HQ under the latest rules; the original target was 40% | X9 |

## Limitations

- **Human feedback has only begun.** Nothing here proves that the game is balanced or fun.
- Online multiplayer is new. Only automated browsers have played it against each other, friends' moves can take about two seconds to appear, and there is no turn timer.
- Online play needs a connection for every action. Local play needs one only to load the page.
- Local matches keep no secrets: whoever controls the device can look ahead. They never enter the records.
- The AI looks one action ahead. It rarely builds factories or Bulwarks, and pairs up Raiders only by accident. Its code is public and mostly predictable.
- No load test, no alarms, no per-visitor rate limit.
- Not tested in Safari itself (only its engine), on a physical phone or with a screen reader.

## Roadmap

- **Next:** a match between real people on separate networks, and the technical article ([draft](DRAFT.md)). Balance changes need the owner's approval and a new experiment.
- **Later:** fog of war, robot customisation, stronger AI.

## Hackathon

Cold Circuit is a solo entry by Anjana Parepalli for the **AWS Winter League 2026**, due on 25 December 2026 at 23:59 IST. It follows the experiment-driven method of an earlier project, [Frost & Foundry](https://github.com/Anjana-Parepalli/frost-and-foundry).
