# Cold Circuit

A turn-based strategy game about robots, scarcity and a very cold place. Four factions share a frozen wasteland with a limited amount of fuel and scrap. You command one of them. The last faction standing wins.

> **Status, 25 December 2026: in development, not playable yet.** The rules engine, the AI rivals and a first backend work. The browser game has not been built, and the [public address](https://dk8lykm3b87vq.cloudfront.net) shows only a placeholder page. A revised design, in which AWS runs each match, is awaiting approval.

| Document | What it covers |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | What runs where, what is trusted, and why AWS should run each match |
| [docs/SYSTEM_DESIGN.md](docs/SYSTEM_DESIGN.md) | How the engine, maps, AI and experiments work, and how sessions and the interface are planned |
| [DEVELOPMENT.md](DEVELOPMENT.md) | Progress, decisions, known problems, next steps |
| [EXPERIMENTS.md](EXPERIMENTS.md) | Hypotheses, methods and measured results |
| [CLAUDE.md](CLAUDE.md) | The specification |

## Vision

Cold Circuit should be fun first. Along the way, players practise real skills: allocating scarce resources, using space well, and weighing growth now against survival later. The project is also an exercise in careful engineering, with every balance decision backed by a recorded experiment.

**Objectives**

- A complete match in the browser against at least two AI factions, with a clear result.
- Human and AI factions under exactly the same rules.
- Matches that can be reproduced exactly, without the player ever knowing the hidden randomness.
- An economy in which hiding at home eventually fails.

## How the game works

**Goal.** Destroy the rival headquarters (HQs), or outlast everyone. A faction is out when its HQ falls or when it cannot pay for fuel for too long.

**Your turn.** Each faction takes **one action per turn**: move a robot, attack, order a robot, research, and so on. When every surviving faction has acted, a *cycle* ends. Five cycles make a *round*, and rounds alternate between day and night.

**At the end of each cycle**

1. You receive a little income, plus whatever your Harvesters extract.
2. You pay fuel upkeep, which grows with your fleet, with time, at night and in a cold snap.
3. Robots under construction get closer to completion.
4. Factions that have missed too many payments are eliminated.

**Robots**

| Robot | Role |
|---|---|
| Harvester | Extracts fuel and scrap, builds factories |
| Raider | Fast, strong attacker at close range |
| Mortar | Artillery with a range of 2 to 5 tiles. Needs research. |
| Bulwark | Tough; reduces damage to itself and its neighbours |

**The map** is irregular: coastlines, mountains, lakes and narrow necks. Movement is in four directions, and every robot and building blocks the way, including your own. You can see everything except future weather.

**Running out of fuel** is dangerous but not the end. Robots can still crawl one tile, income continues, and each paid cycle repairs one missed payment.

### What is settled and what is not

| Status | Items |
|---|---|
| **Confirmed requirements** | Square tiles, four-directional movement, one entity per tile, one action per turn, five-cycle rounds with day and night, finite deposits, timed production, deterministic damage, elimination by HQ loss or starvation, a round limit |
| **Approved as a baseline to test** | Robot statistics, prices, upkeep, technologies, weather odds, a cap of 8 robots, 15 rounds, a 15×15 storage grid |
| **Approved for the next experiments** | Rule set `cc-2` (more contested fuel, less home fuel, weaker HQs), the "recycle" action |
| **Not approved yet** | The scoring formula, technology prerequisites, any further tuning |

All numbers are provisional and live in [`engine/config.ts`](engine/config.ts).

## Computational foundations

| Idea | Where it is used |
|---|---|
| **State machine with pure transitions** | `apply(state, config, action)` returns a new state and never changes the old one |
| **Breadth-first search** | Movement range, AI routes, map connectivity |
| **Utility-based decisions** | Each rival scores every legal action (about 63 per turn) and takes the best |
| **Seeded random streams** | Maps, turn order, weather and AI variation are independent and repeatable |
| **Procedural generation with checks** | Maps come from smooth noise and are accepted only if they pass connectivity and fairness tests |
| **Deterministic replay** | A match can be rebuilt from its random source and the human's actions, about 1.4 KB |
| **Paired experiments** | Rule variants are compared on the same seeds with rotated seats |

## Architecture in brief

**Proposed, awaiting approval.** AWS runs every public match and keeps its randomness secret. The browser shows the match and sends one action at a time.

```mermaid
flowchart LR
  P["Browser game<br/>public view only"]:::proposed -->|"one action"| CF["CloudFront"]:::live
  CF --> S3[("S3: page files")]:::live
  CF --> API["API Gateway and Lambda<br/>runs the match"]:::proposed
  API <--> DB[("DynamoDB<br/>sessions, records")]:::proposed
  E["One TypeScript rules engine"]:::built -.->|"decides in"| API
  E -.->|"highlights in"| P
  E -.->|"used by"| X["Tests and experiments"]:::built
  classDef built fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
  classDef live fill:#dcfce7,stroke:#15803d,color:#052e16
  classDef proposed fill:#fef3c7,stroke:#b45309,color:#451a03,stroke-dasharray:5 4
```

Blue is built, green is running on AWS, dashed yellow is not built. API Gateway, Lambda and DynamoDB are live today, but with an earlier job: checking finished matches. Details and trade-offs are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

**Inside the code**, dependencies point one way: `engine` ← `ai` ← `match` ← `cloud`, `experiments` and the future `web`. The engine depends on nothing. See [docs/SYSTEM_DESIGN.md](docs/SYSTEM_DESIGN.md).

## Technology

| Area | Choice |
|---|---|
| Language | TypeScript 7, run directly by Node.js 24 without a build step |
| Tests | Node's built-in test runner |
| Interface (planned) | React 19 and Vite 8, installed but not used yet |
| AWS | CloudFront, S3, API Gateway HTTP API, Lambda, DynamoDB, CloudWatch Logs |
| Infrastructure | One CloudFormation template, with the Lambda bundled by esbuild |

## Repository

| Path | Contents |
|---|---|
| `engine/` | Rules, state, maps, seeded randomness, all game numbers |
| `ai/` | Rival styles and experiment controls |
| `match/` | Running a match, replay format, verification, scoring, callsigns |
| `cloud/` | Lambda handler, DynamoDB access, template, deploy script |
| `experiments/` | Experiment plans and runners |
| `benchmarks/` | The first workload estimate, and all raw results |
| `tests/` | 42 automated tests |
| `docs/` | Architecture and system design |
| `web/` | Planned interface; not in the repository yet |

## Run it

You need Node.js 24 or later.

```bash
git clone https://github.com/Anjana-Parepalli/cold-circuit.git
cd cold-circuit
npm ci
npm test
npm run typecheck
```

There is nothing to play yet. `npm run dev`, `npm run build` and `cloud/deploy.sh site` are prepared for the interface and fail until it exists.

To run an experiment, pass the name of a plan from [`experiments/plans.ts`](experiments/plans.ts):

```bash
node experiments/run.ts x4-confirm   # 1,160 AI matches, about 15 seconds on 8 cores
node experiments/perf.ts             # speed of the engine
```

Each run writes a new file to `benchmarks/results/` and never replaces an old one.

## Testing and experiments

**Tests** cover legal and illegal actions, blocking, range, damage, conservation of resources, production timing, caps, starvation and recovery, elimination, stalemates, map validity, replay and the API handler. All 42 pass. Nothing has been tested in a browser.

**Experiments** follow fixed steps: write the hypothesis, choose the measures, run on paired seeds, record the result even when it contradicts the hypothesis. Tuning and confirmation use separate seeds.

| Finding | Evidence |
|---|---|
| A typical match lasts 10 rounds, about 50 human actions | X4 |
| Moving fuel from home to contested ground cut the share of decided matches won by a stay-at-home AI from about 43% to 22% in one comparison, and to 25% on fresh seeds, where 25% is a fair share | X3, X4 |
| That average hides differences between maps: staying at home won 34% to 37% on two maps and 5% on another | X4, second look |
| With identical AIs, no seat or turn position strays more than 2.4 points from a fair 25% | X4 |
| Only 17% to 23% of eliminations come from destroying an HQ; the target was 40% | X4 |
| An AI turn takes about a third of a millisecond | E11 |

These describe AI against AI. **No human has played a match**, so they are not proof of balance.

## AWS

**Live now:** the CloudFormation stack in Mumbai (`ap-south-1`) serves the site and verifies finished matches. `POST /api/matches` replays a finished match and stores it. `GET /api/records` returns the leaderboard and totals. In a check with 12 recorded matches, verification took 56 ms at the median and 195 ms at worst.

**The deployment is not complete.** The backend works, but the page is a placeholder, there has been no load test, and a known flaw lets an altered copy of a match be stored twice (see [DEVELOPMENT.md](DEVELOPMENT.md)).

To deploy to your own account, sign in with the AWS CLI and run `cloud/deploy.sh stack`. The script expects the artifact bucket that AWS SAM creates in an account.

## Status and limitations

| Milestone | State |
|---|---|
| M0 Requirements, estimates, design | Done |
| M1 Rules engine | Done |
| M2 Economy, AI, experiments | Done |
| M3a Revised architecture | Design awaiting approval |
| M3b Server-run matches and browser game | Not started |
| M4 Factories, technology, polish | Rules exist, no interface |
| M5 Deployment, validation, article | Backend only |

- The AI looks one action ahead. It rarely builds factories or Bulwarks, so their value is unknown.
- The proposed design needs a working connection. If the API is down, the game cannot be played.
- Public matches can hide the weather, but the AI code is open and mostly predictable.

## Roadmap

- **For this release:** the browser game, a human playtest, final checks on the live site, a technical article.
- **Later:** fog of war, online multiplayer, robot customisation, stronger AI, larger simulations.

## Hackathon

Cold Circuit is a solo entry by Anjana Parepalli for the **AWS Winter League 2026**, due on 25 December 2026 at 23:59 IST. It follows the experiment-driven method of an earlier project, [Frost & Foundry](https://github.com/Anjana-Parepalli/frost-and-foundry).
