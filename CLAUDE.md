# Cold Circuit — Project Specification and Development Instructions

## 1. Mission and context

Cold Circuit is a browser-based, turn-based robotic survival strategy game set in a winter wasteland. Competing factions command specialized robots, extract finite scrap and fuel, manufacture units, research technologies and fight to remain the last faction alive as environmental pressure increases. The game should be enjoyable independently of its educational value; players learn resource allocation, spatial strategy and trade-offs through play.

This is a solo AWS Winter League 2026 submission due December 25, 2026, at 11:59 PM IST (deadline confirmed by the project owner). Deliver a playable AWS-hosted web application and technical article; reserve time for submission and community requirements. No video is planned. The full project vision extends beyond the hackathon.

Reference methodology: https://github.com/Anjana-Parepalli/frost-and-foundry — particularly CLAUDE.md, DEVELOPMENT.md and EXPERIMENTS.md. Reuse engineering principles, not necessarily source code.

## 2. Sources of truth and workflow

- This CLAUDE.md is the initial project specification and persistent development instruction. Do not silently reinterpret confirmed rules.
- DEVELOPMENT.md is the implementation handoff and decision record. Create it and update it after every milestone with progress, decisions and rationale, assumptions, limitations, actual test results, outstanding questions and next steps.
- EXPERIMENTS.md records experimental hypotheses, methods, configurations, seeds, measured results, interpretation and limitations. Preserve machine-readable results under benchmarks/results/ without overwriting previous runs. Link from DEVELOPMENT.md rather than duplicating results.
- Follow the owner's engineering pipeline: problem understanding; research and ideation; requirements engineering; workload and resource estimation; system architecture; system design; implementation; testing and experimentation; deployment; final validation; presentation; submission. Iterate when evidence warrants it.
- Requirements and preliminary workload estimation are complete. The owner authorizes architecture, system design and implementation through the hackathon release, subject to the decisions and checkpoints below. Do not wait for routine approval between milestones.
- Keep planning proportionate to the deadline. Maintain an executable, testable repository between milestones. Ask about ambiguities that materially change rules, correctness or architectural boundaries; make small reversible implementation decisions independently and record them.

## 3. Confirmed functional requirements

### World and movement

- Render a 2D top-down map composed of square tiles; the playable footprint need not be square or rectangular. Use impassable boundary tiles or an explicit playable mask to support irregular shapes; no isometric view. Terrain must be visually distinguishable. Mountains and water are impassable and may shape or split map topology. Other terrain types and mechanical elevation effects are not yet specified.
- Movement adjacency is four-directional. A robot may traverse multiple tiles in one move, bounded by its mobility and applicable technology modifiers.
- At most one robot OR structure may occupy a tile. All occupied tiles block movement and traversal, regardless of faction or entity type. A moving robot may leave its own starting tile but may never pass through another entity. An extractor occupies its resource tile; it must move or be destroyed before another extractor can occupy it.
- Map dimensions are experimental variables, not fixed requirements. The map should support meaningful maneuvering without excessive travel time.
- Perfect information initially: all gameplay-relevant current map information is visible. Future stochastic outcomes are not revealed. Fog of war is a future extension.

### Factions, turns and time

- At least three factions per match, including a human-controlled faction and AI opponents for the initial playable release. Future online multiplayer is intended.
- Each faction has a headquarters, fleet, shared scrap and fuel reserves, technologies and factories.
- Each faction may perform one active action per turn. Movement and attack are separate actions. Inspection and selection do not consume turns.
- A cycle is one turn opportunity for each surviving faction; five completed cycles constitute a round. Day/night toggles at each round boundary. Starting faction order is randomized using an explicit seed.
- Passive processes do not consume active actions. Extraction occurs once per completed cycle. Exact ordering of passive processes and handling of eliminations mid-cycle must be specified before implementation.
- Stochastic environmental events affect gameplay; certain events are more likely at night. Resource constraints tighten as rounds progress, encouraging active competition rather than indefinite defense.

### Economy and production

- Scrap and fuel are stored per faction, not per robot. Both have finite map deposits. Factions receive passive resource income; exact sources, rates and timing beyond extraction remain configurable/design decisions.
- Extractors automatically collect resources while occupying eligible deposits. A player may spend one action to boost an extractor's fuel yield slightly; extraction must respect remaining deposit reserves.
- Headquarters and factories manufacture robots. Factory production takes a finite number of turns depending on robot type; it is not instantaneous. HQ production timing, production clock semantics and queue behavior require clarification.
- Factory construction requires an eligible robot and scrap. A faction has a factory cap. Factories can be destroyed by opponents or dismantled by their owner in one action, allowing relocation through rebuilding.
- A robot cap per faction is required; determine its value experimentally. Define whether queued robots reserve capacity before implementing production.
- Running out of fuel is dangerous but not immediate elimination. A faction must have a meaningful opportunity to recover over several turns. Sustained starvation may eliminate it. Exact grace period, recovery rules and upkeep timing require design and experiments.

### Robots, combat and technology

- Robots have differentiated roles, capabilities and limitations. Intended roles include resource extraction, artillery and shielding; exact roster and statistics are experimental variables.
- Combat damage is deterministic initially, based on robot type, technology, distance and relevant defensive effects. Small stochastic modifiers may be introduced later.
- Attack distance uses Manhattan distance. Artillery robots exist. No line-of-sight checks initially.
- Technology research is instantaneous, consuming one active action. Technologies unlock robot designs and improve mobility, extraction, attack, defense or fuel efficiency. Costs, prerequisites and modifiers require design and tuning.
- Future customization may include colors, modular components and mechanical degrees of freedom; do not implement speculative functionality for the deadline.

### Match termination

- Destroying an HQ eliminates its faction. The victorious attacker receives a configurable fraction of the defeated faction's reserves.
- Sustained resource starvation can also eliminate a faction. The last surviving faction wins.
- A configurable maximum round count terminates unresolved matches as stalemates. Define simultaneous elimination handling and defeated entity cleanup before implementation.
- Through experiments and human playtesting, tune the economy so that exclusively defensive play eventually becomes unsustainable. Do not assume that increasing upkeep alone guarantees aggression.

## 4. Non-functional requirements and engineering principles

- Maintain one authoritative implementation of rules, action validation and state transitions. Human and AI factions obey identical rules and information constraints.
- Separate game simulation, AI policy, presentation, application/API and infrastructure. The engine must run headlessly without browser or AWS dependencies.
- Make randomness explicit and seeded; identical initial configuration, seed and action sequence should reproduce the same outcome. Preserve random state when saving games if persistence is implemented.
- Invalid actions must not mutate state, consume a turn or advance randomness.
- Keep gameplay parameters configurable and robot/technology definitions data-driven where practical. Prefer simple composition to deep inheritance. Avoid speculative abstractions.
- Support automated experiments, correctness tests, regression tests and future authoritative multiplayer without implementing multiplayer now.
- Optimize based on measured bottlenecks. Use a portable TypeScript engine shared by browser gameplay, Node.js experiments and AWS Lambda verification. W0 supports either Python or Node for interactive performance; TypeScript is selected for portability and delivery risk, not a universal speed claim. Defer C++ and Rust unless real profiling warrants reconsideration.
- Browser UI should clearly communicate selected unit, legal movement and attack ranges, action costs, resources, fuel pressure, production progress, current faction, round, day/night, environmental events and match outcome. Visual polish must not compromise readability.

## 5. Proposed design defaults (not confirmed requirements)

- Use BFS for uniform-cost movement reachability, bounded Dijkstra if weighted terrain is introduced, and A* or BFS for distant AI routing as appropriate.
- Generate seeded maps and validate HQ connectivity and resource access; initially require HQs to share a traversable component to avoid unreachable opponents. Consider curated maps as a deadline fallback.
- Use finite deposits, increasing upkeep and contested resources to create pressure. A proposed starvation model tracks consecutive upkeep shortfalls, allows passive income/extraction during crisis and provides a recovery route. Test for reset loopholes and unavoidable collapse.
- Resolve passive economy once per completed cycle to avoid scaling resource generation with faction count. Establish explicit ordering for extraction, production, upkeep, environmental events, elimination and victory checks.
- Initial AI: utility-based legal action selection, with random, defensive, economic and aggressive policies as experimental baselines. No LLM required. Use shared rules and public observations. Keep policy interfaces independent of the engine.
- Model technology prerequisites as a DAG if needed. Keep robot definitions, runtime instances and modifiers distinct.
- Consider an explicit observation function so later fog of war does not require rewriting the engine. Do not expose hidden future RNG state to clients or AI.
- Suggested action set: move, attack, boost extraction, manufacture, construct factory, dismantle factory, research, pass; repair is optional and not yet specified.

## 6. Open decisions requiring resolution

Before implementing affected mechanics, establish: terrain movement costs; attack damage and shielding formulas; HQ and factory health; starting units/resources; passive income and upkeep rules; fuel action costs and recovery; extraction boost amount; resource exhaustion behavior; factory construction range and eligible robot; HQ production duration; whether production advances per owner turn or cycle; queue capacity, spawn location and blocked-spawn behavior; whether production costs are paid at initiation; robot cap accounting; technology costs/prerequisites; loot rounding and starvation elimination cleanup; round transition/event ordering; simultaneous elimination; and whether the maximum-round boundary resolves passive effects before declaring a stalemate.

Numerical parameters are tunable hypotheses, not permanent rules. Do not block initial development on exhaustive balancing; use clearly recorded provisional values after agreement on semantics.

## 7. Experimentation-driven design

Preregister questions and hypotheses before running experiments. Use paired seeds, rotate starting positions, distinguish tuning and evaluation seeds, record actual results and variability. Never fabricate measurements. AI tournament results describe tested policies, not proof of human balance. Human playtesting is required.

| ID | Question | Variables | Measurements |
|---|---|---|---|
| E01 | Map size and pacing | Dimensions, mobility | First encounter, match length |
| E02 | Map fairness | Terrain, deposit placement | Connectivity, resource access, positional win rates |
| E03 | Fuel scarcity and recovery | Income, upkeep, action costs, grace period | Fuel trajectories, starvation and recovery rates |
| E04 | Anti-turtling | Environmental pressure, deposit depletion | Defensive survival, stalemates, combat frequency |
| E05 | Action economy and robot cap | Fleet cap, passive capabilities | Unit utilization, composition, win rates |
| E06 | Factory value | Factory cap, cost, production duration | Usage, production, strategic outcomes |
| E07 | Robot differentiation | Stats, costs, roles | Composition, effectiveness, dominant strategies |
| E08 | Technology choices | Costs, modifiers | Adoption, timing, outcomes |
| E09 | Environmental effects | Event probabilities, severity | Match duration, outcome variability |
| E10 | AI competence | Policy and decision budget | Paired tournaments, decision latency |
| E11 | Engine performance | Map size, factions, fleet size | Transitions/sec, action generation, pathfinding, AI, serialization |
| E12 | Cloud workload | Concurrent matches, action frequency | Latency, memory, throughput, estimated cost |

Prioritize E01–E05 and correctness tests. Use small smoke runs first; expand experiments only where results can inform decisions within the deadline.

## 8. Testing and acceptance

Test legal/illegal actions, occupancy, movement around impassable terrain, Manhattan attack range, deterministic damage, resource conservation, finite extraction, production timing and caps, factory destruction, technology prerequisites, turn/cycle/round progression, seeded events, starvation recovery, HQ elimination/loot, stalemate and replay reproducibility. Test at least three factions, including elimination mid-cycle. Do not weaken tests to accommodate incorrect behavior. Report failures and untested behavior.

Release acceptance: a browser user can start and finish a match against at least two AI factions, understand available actions and economic consequences, and receive an unambiguous victory/defeat/stalemate outcome. Verify deployed links and actual AWS integration. Any omitted requirements must be explicitly documented, not silently removed.

## 9. Deadline priorities and milestones (proposed)

P0: complete playable vertical slice with timed HQ manufacturing and robot cap, terrain, HQs, at least three factions, movement, combat, extractors, scrap/fuel, AI, day/night, escalating pressure, starvation and termination; headless tests, browser UI and AWS deployment.
P1: additional factories with timed production, additional specialized robots, technology, AI personalities and gameplay polish. These are part of the project vision; prioritization is not permission to delete confirmed requirements. If time runs short, obtain owner approval for release omissions.
P2: fog of war, online multiplayer, modular robot customization, advanced search and large-scale simulation.

Suggested milestones: M0 requirements/workload/architecture/design; M1 headless core; M2 economy/environment/AI and experiments; M3 browser vertical slice; M4 production/technology/refinement; M5 deployment, final validation and technical article. Reassess remaining time at each milestone and protect submission time. Do not add features at the expense of a working release.

## 10. Approved implementation direction and baseline (2026-12-25)

GO AHEAD. Read the existing DEVELOPMENT.md and EXPERIMENTS.md, preserve W0 and its raw results, and proceed with M0 architecture/design followed by implementation. The following supersedes conflicting earlier proposals. Numerical values remain experimental baselines, not immutable requirements.

### Architecture

- Use a single portable TypeScript rules engine, independent of browser, Node-specific APIs and AWS. Browser runs gameplay and AI locally; Node runs headless experiments. Keep the engine suitable for future server-authoritative multiplayer.
- Deploy the browser application via S3 and CloudFront. Use API Gateway, Lambda and DynamoDB for verified match records and statistics; a public leaderboard is optional. Keep gameplay functional if the recording API fails.
- Verify submitted matches by replaying the versioned configuration, seed and human actions, recomputing AI decisions and outcomes server-side. Do not trust client-reported scores, arbitrary configs or AI actions. Bound replay workload and payload size; validate inputs. Verification establishes legal reproducibility, not human-only play or resistance to seed shopping.
- Draw concise system architecture and system design diagrams before coding. Document boundaries, state, action contracts, replay format and deployment plan in DEVELOPMENT.md. Avoid overengineering.

### Map and movement corrections (owner requirements)

- Square tiles do NOT imply a square playable map. A rectangular backing array with an impassable/void mask is acceptable. Irregular coastlines, mountains, water and boundary shapes can produce diverse playable footprints. Void is never traversable or buildable. Do not require a square outline or exact rotational symmetry.
- Default to four factions (one human, three AI); support at least three. A 15×15 backing grid is an initial baseline only. Compare dimensions, footprint shapes, resource access and mobility. Three-way geometric symmetry is not necessary for fair gameplay; assess path distances, deposit access and positional/turn-order bias. Four-way symmetry is an optional baseline, not a guarantee of fairness.
- ALL robots and structures block paths, including friendly entities. No traversal through occupied tiles. BFS reachability, AI routing, action validation and UI overlays must use the same occupancy rules. Test friendly blockers, enemy blockers, narrow corridors, unreachable destinations and irregular boundaries. Check HQ approach tiles and resource accessibility on the static terrain graph, then assess dynamic congestion separately.

### Baseline rules approved for implementation and testing

Use the proposed rules and numerical configuration in DEVELOPMENT.md (section 'Proposed answers to the open decisions'), except for the corrections in this file. Specifically:

- Seeded fixed faction order; skip eliminated factions. Resolve passive income/extraction, upkeep, production/spawning, starvation and victory at cycle end. Resolve round transitions after five cycles; do not draw an unused future event after match termination. Define and test boundary cases.
- Start with 40 fuel and 40 scrap; passive income 3 fuel and 2 scrap per cycle. Upkeep: 1 HQ + 1 per robot + faction-wide escalation of 1 per two completed rounds + 1 at night. Extraction 4 per cycle, boost +2 to next fuel extraction, no stacking, bounded by deposit reserves. Empty deposits become ordinary ground. Move and attack cost 1 fuel each; other actions initially cost zero fuel.
- At zero fuel allow one-tile emergency movement, no attacks, continued passive extraction and income. Production pauses on unpaid upkeep. Starvation counter increments on unpaid upkeep and decreases by one on paid upkeep, elimination at five. Test recovery and free-movement exploits.
- Use Harvester, Raider, Mortar and Bulwark definitions and provisional statistics from DEVELOPMENT.md. Start with Harvester, Raider and Bulwark; Bulwark is available from the start, not a research unlock. Mortar is unlocked by research. Deterministic damage with minimum 1, distance falloff and non-stacking shielding; specify exact applicability to structures and test it.
- HQ 60 HP; factory 25 HP, 50 scrap, cap 2; Harvester constructs on an adjacent free eligible tile. HQ and factories use timed production, one order per site, paid at initiation, no refund. Advance once per cycle; completed units wait for a free adjacent eligible tile. Robot cap 8 including pending orders. Destroying or dismantling a site loses its order and releases the reserved slot. Specify deterministic spawn selection and timing, and test it.
- Research instant, scrap-only, one action; use the proposed mobility, extraction, attack, defense and upkeep upgrades. Define minimum upkeep and modifier stacking explicitly.
- Use proposed Clear/Blizzard/Cold Snap event baseline (25% day, 55% night event chance). HQ destruction transfers half of each reserve rounded down to attacker; starvation gives no loot. Remove defeated faction entities and orders. Simultaneous starvation of all survivors is a stalemate. Maximum 15 rounds initially; resolve passive effects and victory before declaring stalemate.

### Experiments and execution

- Prioritize map validity, economic viability/recovery, anti-turtling, combat pacing, fleet-size balance and AI competence. Add a siege pacing experiment varying HQ health, damage, mobility and environmental pressure. Measure elimination causes, first encounters, contested deposits, resource trajectories, action mix, fleet size, production use, stalemates and position/order win rates.
- W0 is a synthetic proxy, not real engine performance. Remeasure actual transitions, AI latency, serialization and headless throughput under E11. Use paired seeds and rotated starts; record real measurements and limitations. Do not spend the deadline on exhaustive sweeps.
- Follow the checkpoint schedule in DEVELOPMENT.md as far as remaining time permits. Deliver a working headless engine, then browser vertical slice, then factories/technology/polish, deployment and article. Deploy early to expose infrastructure issues. Protect final submission time; flag material scope cuts to the owner. Continue independent work on unaffected components if clarification is needed.
- Submission requires live public URL, AWS Builder Center alias and article link per the recorded form review. Owner handles publication and submission. Earlier challenge eligibility remains unverified; flag it but do not block engineering progress.
- Update DEVELOPMENT.md after each milestone and EXPERIMENTS.md after each experiment. Report actual tests, failures, assumptions and next steps. Initialize version control if absent; do not publish or push without owner authorization.

Proceed now. The owner has approved the architectural direction and baseline for experimentation, with the explicit map and occupancy corrections above. Ask only about genuinely consequential unresolved decisions; do not request another general approval before beginning implementation.
