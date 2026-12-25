# Cold Circuit — Development Record

Implementation handoff and decision record.

| Document | Content |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | What runs where, who is trusted, why there are two ways to run a match |
| [docs/SYSTEM_DESIGN.md](docs/SYSTEM_DESIGN.md) | Engine, data model, turn flow, maps, AI formulas, experiments, sessions, API and interface |
| [EXPERIMENTS.md](EXPERIMENTS.md) | Hypotheses and measured results |
| [README.md](README.md) | Overview and instructions |

## Status (2026-12-25, 22:10 IST)

**Play: https://dk8lykm3b87vq.cloudfront.net**

| Milestone | State |
|---|---|
| M0 requirements, estimates, architecture, design | Done |
| M1 headless rules engine | Done |
| M2 economy, environment, AI, experiments | Done and reviewed |
| M3a revised architecture and methodology plan | Approved with amendments |
| **M3b both ways to play, browser game, experiment repair, X5, deployment** | Done, deployed and playtested by the owner |
| **M4 playtest fixes** | **All owner feedback so far is done and live (below):** three rounds, then tutorial arrows, sound, slower rival turns, the low-fuel warning and online multiplayer. Further AI, balance or polish work needs a new request. |
| M5 final validation, article, submission | Only the article draft is authorized: [DRAFT.md](DRAFT.md), with pictures in `docs/images/`. The owner edits, publishes and submits. |

**Specification:** the owner's instructions were kept in `CLAUDE.md`, which was removed at the owner's request on 25 December, once its work was done. Mentions of it below refer to that file; its versions are in the Git history.

**Process:** only the authorized step is done, then work stops for review. PR #1 (M1 to M3b) was merged into `main` at the owner's request on 25 December, before the playtest. The owner's playtest feedback was then implemented as requested, each time followed by the owner's approval to deploy and merge (PRs #2 to #7); nothing else of M4 is authorized.

## M4, third round: the owner's playtest feedback

| Request | Done |
|---|---|
| Tutorial for new players | A guided practice match, the form the owner chose: 14 lessons, about three minutes, started from the start screen |
| "Hot seat" becomes "Local multiplayer" | In the game, tests and documents |
| Black boundaries between panes | Yes |
| Map a bit bigger, text a little smaller | Map tiles are about 10% larger at 1440 × 900; text is about 8% smaller |
| "Your turn" and the player at the top of the map | A large bar: gold on a person's own turn, in the rival's colour otherwise |

**No rule, number or AI weight changed.** The rules stay `cc-4`, so matches in progress and the public records continue. No new experiment was run. The tutorial's seed (577) was picked by a search over 1,500 seeds per map for an opening that shows every topic; it says nothing about balance.

**Choices made during implementation, for the owner to check:** during a lesson every other action is refused with a reason; the practice match is not saved; Skip and Pause moved into the new bar with the hints; the weather bar shows names and percentages inside its colours, which makes room for the map.

**Checks:** 87 of 87 tests; on this laptop, whole matches through clicks in Chrome (solo, local multiplayer, online, spectator, controls), Firefox (solo, spectator, controls) and WebKit (local multiplayer, spectator, controls); the tutorial in all three browsers, at laptop and phone sizes. **Not tested:** Safari itself, a physical phone, and whether a new player really understands the game after the tutorial.

**Deployed** on 25 December from commit `0c1072c` (site only; the server code is unchanged since `599e401`), as the owner approved. **On the live site:** tutorial in Chrome, Firefox and WebKit, solo in Chrome, local multiplayer and spectator in WebKit, controls in Firefox.

### Follow-up: arrows in every tutorial step

The owner asked for the pink arrows in every step, not only for pieces on the map. All 14 steps now have one: 6 on the map (the first step points at the player's headquarters) and 8 beside other parts of the page. The step about weather has two. The last step points at "How to play". No rule, number or AI weight changed, and no experiment was run.

**Checks, on this laptop:** 88 of 88 tests; the tutorial in Chrome (1440 × 900 and 1920 × 1080), Firefox (1280 × 720) and WebKit (390 × 844), which checks in every step that the arrow is visible, whole, next to its target and clear of the lesson text. **Known flaw:** on a phone, the last step's arrow slightly overlaps the name of the current weather.

**Deployed** on 25 December from commit `7bccee5` (site only; the server code is unchanged since `599e401`), as the owner approved. **On the live site:** the tutorial in Chrome, Firefox and WebKit (phone size), and the controls in Chrome.

### Follow-up: sound effects

The owner asked for basic audio for moving, researching, weather and so on, without music. There are 20 short effects: moving, two kinds of attack, destruction, ordering, building, scrapping, boosting, research, a finished robot, a missed payment, an elimination, three kinds of weather, a person's turn, a refused choice, and three endings. A speaker button turns them off and is remembered on the device. They are computed in the browser, so there are no audio files and no licences. No rule, number or AI weight changed, and no experiment was run.

**Choices made during implementation, for the owner to check:** sound is on at first; rivals are half as loud; weather sounds once when a round begins, not all the time; there is a switch but no volume control.

**Checks, on this laptop:** 93 of 93 tests. `tests/browser/sound.ts` measured every sound in Chrome, Firefox and WebKit: all are audible, none distorts, none runs on. The controls script checks that a move starts a sound, that the switch silences everything, and that it survives a reload. **Not tested:** how the sounds seem to a person, because no one has listened to them yet, and Safari or a phone, which have their own rules for sound.

**Deployed** on 25 December from commit `f89be2b` (site only; the server code is unchanged since `599e401`), as the owner approved. **On the live site:** controls with sound in Chrome and Firefox, the tutorial in Chrome and WebKit (phone size), and a solo match in WebKit.

### Online multiplayer

The owner expected "Online" to be a lobby for friends, but it was one person against three AI factions on the server. The owner described what they wanted and approved a proposal on 25 December. This lifts the earlier rule in `CLAUDE.md` that online multiplayer is not authorized.

| Asked for | Done |
|---|---|
| A button that leads to a lobby with a code | "Online multiplayer", then "Open a lobby". The code can also be sent as a link. |
| Friends join for private play | With the code or the link. No accounts or names. These matches never enter the public records. |
| Two or three open seats, depending on the factions | Yes, and the host can change factions and map in the lobby |
| The other factions are AI | Every seat that is still open at the start |
| Start whenever you like | The host can start at any time, also alone. Alone, it is the earlier online match, and it counts for the records. |
| If a friend disconnects (proposed, approved) | After 60 seconds without contact on their turn, an AI plays for them until they return |

**From Frost & Foundry:** asking for news every few seconds, and an invitation behind the `#` of the link. Different: a code that can be typed, up to four people, a waiting room, and an AI stand-in instead of claiming the win.

**Choices made during implementation, for the owner to check:** codes last 2 hours; the stand-in is an Engineer; from 150 seconds without contact it plays at once; there is no turn timer for someone who keeps the page open; the host is always Rust; a friend who closes the page in the lobby keeps the seat until the match starts.

**AWS:** three new API routes on the existing API, Lambda and table. No new service.

**Checks, on this laptop:** 105 of 105 tests, 9 of them new (seats, races, expiry, privacy, stand-in, secrecy, matches begun before this change). Two people in separate browsers played whole matches in Chrome, Firefox and WebKit, with a reload and a lost answer. In all three, a third person closed the page, an AI took over, and they came back. **Not tested:** real people on separate networks, real phones, Safari itself, many matches at once.

**Deployed** on 25 December at 21:51 IST from `2596336`, server and site. On the live site, two separate Chrome browsers played a private match to its end (72 actions), and in Firefox an AI took over 62 seconds after a friend had closed the page, until they came back. Controls and the tutorial pass in WebKit. In 812 requests the function took 4 ms at the median, 45 ms for 95% and 237 ms at most, with no errors logged. The public records were not touched.

**Tried by the owner** on the evening of 25 December, after deployment: it works. No details were recorded.

No rule, number or AI weight changed, and no experiment was run.

### Documentation check against the live game

The owner asked whether all documents match the current game. Every Markdown file was read next to the code: rules, prices, AI formulas and weights, map limits, server routes and replies, and screen texts. The rules, numbers and AI weights were already right.

**Corrected:** passages from before online multiplayer (who plays online, routes, stored items, records, start and leave), the round limit in the turn diagram (15, now 25), four details of the AI's scoring, old rival speeds, findings that newer experiments had replaced, and outdated status lines. All four article pictures were made again, three of them from the live site. Records of earlier work keep their original wording.

**Removed:** `CLAUDE.md`, at the owner's request. It no longer matched the game. No code changed.

### Follow-up: low-fuel warning

The owner asked for the background of the map to flash red when the player is low on fuel or out of it. It now pulses slowly when the fuel lasts 3 more cycles or less (or 3 units or fewer are left), and faster and stronger when the tank is empty or the next upkeep cannot be paid. A red label in the bar above the map says which. No rule, number or AI weight changed.

**Choices made during implementation, for the owner to check:** the limit of 3 cycles; the label, which was not requested but tells people what the red means; the weather's coloured edge fades while the warning is on, because it washed out the red; in local multiplayer the warning shows only during that person's turn.

**How often it shows** (exploratory, 120 matches with an AI in the player's seat, seeds 1 to 60): in 19% of turns, 7% low and 12% out. In the 94 matches where it appeared, it first did so in round 5.6 on average.

**Checks, on this laptop:** 96 of 96 tests. In whole matches played through clicks, the script compares the warning with the forecast before every action.

### Follow-up: sounds came too often, and the first arrow

The owner heard sound effects being "spammed" in the tutorial and in normal matches, and wanted the first tutorial arrow at the tutorial box instead of the headquarters.

**Cause:** every AI turn has a sound, and turns lasted 0.7 seconds. Measured on the live site, a sound came every 0.7 seconds while rivals played. No sound started while the page waited for the player, and nothing was played twice.

**Changes, as the owner decided:** rivals keep their sounds, but their turns now take 1.5 seconds instead of 0.7. The slider and box go from 1 to 5 seconds, so the instant setting is gone. Speeds saved by the earlier version are not used any more, so everyone starts at 1.5. The first arrow points at the tutorial box.

**Choices made during implementation, for the owner to check:** the 1.5 seconds and the minimum of 1; a person's own action still takes 0.7 seconds before rivals answer; the Skip button stays; a refused click no longer makes a sound, only the written reason appears; sounds that would start late because the browser's audio is still waking up are dropped.

**Checks, on this laptop:** the same six actions on the live and the new version: the median gap between sounds rose from 0.7 to 1.5 seconds. Attempts to provoke stray sounds in Chrome, Firefox and WebKit (rapid clicks, restarting during rival turns, a hidden tab) produced none while nothing happened. Nobody has listened to the new pace yet.

No rule, number or AI weight changed, and no experiment was run.

**Deployed** on 25 December at 21:32 IST from `dbdcba0`, site only. The live tutorial and controls pass in Chrome, the live tutorial in Firefox.

**Test tool:** on a busy laptop, Playwright's WebKit sometimes delivered a click far from where the test aimed it, for example at x = 2820 in a window 1440 wide. The tutorial test failed because of this until it was found. It now repeats only such clicks and says how many there were. Safari itself has not been tried.

## M4, second round: the owner's playtest feedback

| Request | Done |
|---|---|
| Turn order, then information, then map | Yes. On a phone the map stays first, because the panes stack there. |
| Smaller map, larger weather bar, panes and text | Yes. Text grows with the window, from 17 to 21 px. |
| Obvious whose turn it is | The tiles of the acting faction pulse; a person's own turn glows gold, with "Your turn" beside the map |
| More technologies | Five, chosen by the owner, two of them joining two branches; eleven in total |
| Scrap for destroyed robots | A quarter of the robot's price |
| 25 rounds before stalemate | Yes, **but it hardly matters yet, see Q4** |
| Adjacent Raiders strengthen each other; 15 health | 1 more damage each, however many stand together |
| AI speed from 0 to 5 seconds, slider and box | Yes. The browser remembers it. |
| Spectator mode | AI factions in every seat, with pause, single turns and skip. On this device only, never in the records. |

**Values chosen during implementation, for the owner to check:** the quarter for salvage, 1 damage for the pack bonus, prices of 35 to 45 scrap for the new technologies, and where they stand in the rivals' research wishes. AI weights are unchanged.

**Rules `cc-4`.** Matches begun under `cc-2` or `cc-3` continue under those rules. The public list starts again at zero, because records are kept per rules version; earlier records stay stored.

**X9** (6,400 matches): matches are slightly shorter, wins move from the Engineer to the Tycoon, mostly through the new technologies, and no match goes past round 15.

**Checks:** 85 of 85 tests; whole matches through clicks in Chrome (solo, hot seat, online, spectator, controls), Firefox (solo, spectator, controls) and WebKit (hot seat, spectator, controls) on this laptop. Once, with every browser test running at the same time, Firefox took over 0.4 seconds to skip. Alone it takes under 0.1 seconds, so the test now allows 1 second.

**Deployed** on 25 December from commit `599e401`, as the owner approved, and merged into `main` with PR #2. **On the live site:** 38 of 38 backend checks (`e12b-live-20261225T134806Z.json`), an online action answered in 96 ms (median); solo and spectator in Chrome and Firefox, hot seat and spectator in WebKit, controls in Chrome; matches begun under `cc-2` and `cc-3` continue under their own rules. Full online matches were played only on this laptop, to keep test matches out of the public records.

**Not tested:** Safari itself, a physical phone, how a person experiences the new rules.

## M4, first round: the owner's playtest feedback

| Request | Done |
|---|---|
| Map left, information middle, turn order and events right | Yes |
| Weather odds as a bar at the top | Yes, for the coming round, beside the current weather |
| Obvious weather, blizzard more severe, map still readable | Driven snow over darker ground for a blizzard, icy ground and slow crystals for a cold snap; still picture with reduced motion |
| Technology as a top-down graph | Yes, drawn from the rules |
| Rivals' status and technology | Click a rival's robot, structure or row in the turn order |
| Abandon or restart | "Leave or restart", with an explanation of each choice |

**Rule change, chosen by the owner:** `cc-3` links the six technologies (Ballistics I → II, Ice Treads → Plating, Deep Drills → Lean Burners). Effects and prices are unchanged. This settles D9 for now. The rivals' weights and wishes are unchanged too; they research a missing prerequisite first. X8 found no meaningful shift except a slightly weaker Turtle.

**Compatibility:** matches begun under `cc-2` continue under `cc-2`. Online records are kept per rules version, so the public list starts again at zero for `cc-3`; `cc-2` records stay stored.

**Deployed** on 25 December from commit `683eadc`, as the owner approved.

**Checks:** 78 of 78 tests; whole solo and hot-seat matches on the live site in Chrome, Firefox and WebKit; online matches on this laptop in Chrome and WebKit; 38 of 38 live backend checks; a match begun under `cc-2` continues on the live site; a new controls test covers rival panes, the locked technology, restart, save and abandon.

## M3b: what was built

| Part | Where | In short |
|---|---|---|
| Replaceable randomness | `engine/rng.ts`, `cloud/keyed.ts` | Seeded for local play and experiments, HMAC with a 256-bit key online, weather drawn separately per round |
| Shared match session | `match/session.ts` | `open`, `step`, `rebuild`, `audit`; one `MatchSession` boundary for local and online |
| Local play | `match/local.ts` | Solo, local multiplayer and spectator, 3 or 4 factions, any mix of people and rivals |
| Online play | `cloud/` | Start, act, resume, expire; retries and races are safe; audit before recording |
| Strict actions (D4) | `match/action.ts` | Exact fields only, rebuilt in a fixed order |
| Statistics without a score (S3) | `match/report.ts` | Outcome kept apart from descriptive figures |
| Browser game | `web/` | All nine kinds of action, factories included, for people and rivals alike |
| Experiment repair (S4) | `experiments/` | All ten audit findings, with tests on made-up rows |
| Archived scripts (S8) | `benchmarks/scripts/` | Ten one-off scripts, with a note on what cannot be rebuilt |

**Rules, numbers, AI weights and technology prerequisites are unchanged** (`cc-2`). A fingerprint of 24 seeded matches, taken before the changes, is now a permanent test, and 290 of 290 sampled X3 and X4 matches still come out the same.

### Tests and checks

| Check | Result |
|---|---|
| `npm test` | 75 of 75 pass (42 before M3b) |
| `npm run typecheck` | Clean |
| Whole matches through clicks, on this laptop | 9 of 9 finished: solo, hot seat, online, each in Chrome, Firefox and WebKit |
| Whole matches on the live site | Solo and hot seat in all three browsers, online in Chrome (one match, since deleted, see Q1) |
| Live backend from outside | 38 of 38 checks pass (E12b): play, repeats, races, refusals, no secrets in replies, old route gone, and the closing transaction on the real database |

**D4, as listed in `CLAUDE.md` §6:** reordered and extra fields, malformed and illegal actions, short and overlong histories, repeated and simultaneous requests, stale revisions, wrong and expired tokens, lost replies and a failing audit each have a test. The old submission route answers 404 on the live site.

### Found by testing the real deployment, and fixed

1. Two closings of one match at the same moment made DynamoDB report a conflict, and the server answered with an error. It now looks again. The page would have recovered by itself, but two matches ending together could have hit it as well.
2. The build embedded a small font file, which the site's own security policy blocks. Fonts are now separate files.
3. The function was limited to 10 simultaneous runs while the API lets 40 through, so bursts got 503. Both are 40 now.

### Choices I made within the design, for your review

These describe M3b. Online multiplayer has since replaced the second one.

- **When the last person is out, the match ends.** Rivals still alive are shown as "still standing". This holds for solo, local multiplayer and online.
- **Online always had four factions:** you, in a random seat, and one rival of each style. Only the map could be chosen. *Now a lobby offers 3 or 4 factions, and the host plays Rust.*
- **Local multiplayer asks to pass the device** before every change of person, although nothing on the board is secret.
- **Rivals' styles are shown by name.** Online matches expire 48 hours after the last action.
- **Records list the ten latest matches and totals.** They hold no names.
- **Callsigns are gone**, because there is no leaderboard to show them on.

### Playtest guide

Suggested order, about 40 minutes: the tutorial, one solo match on The Basin, one online match with a friend, a few turns of local multiplayer. "AI speed" in the top bar changes the pace.

| Please judge | Why |
|---|---|
| Is it clear what you can do, and why something is unavailable? | Never tested with a person |
| Do you understand why fuel rises and falls? | The core of the game |
| Is a match too long, too short, too hard, too easy? | All numbers come from AI players |
| Is staying at home too good, especially on Caldera? | X4 and X5 point that way |
| Are factories, Bulwarks and research worth their price? | The AI hardly uses them, so nobody knows |
| Can you live at zero fuel without a real disadvantage? | Requested in `CLAUDE.md` §7, not tested |
| Is the pace of rival turns right, with its sounds? Is "pass the device" annoying? | 1.5 seconds per turn is a guess |
| Is an online match with friends fun, and is the two-second delay acceptable? | The owner has tried it and it works; nothing more is known yet |

### Outstanding decisions

| # | Question | My recommendation |
|---|---|---|
| Q1 | The live records contain one match played by my test script (The Basin, defeat, round 6). Remove it? | **Done.** The owner approved it; the match, its entry in the recent list and the totals it had created were deleted. |
| Q2 | Authorize M4 for fixes from your playtest? | **Done** for everything the owner has asked for so far. New balance or AI work needs a new request. |
| Q3 | A budget alert needs an email address in your AWS account. Do you want to set it up, or allow me to use yours? | **Done.** `cold-circuit-monthly`: 10 USD a month, email at 10%, 20%, 50% and 100% of actual spending. It covers the whole AWS account and only warns. |
| Q4 | Should matches last longer? The 25-round limit is never reached, because upkeep rises by 1 every other round. | If matches feel too short, slow that rise, for example to every third round. This is a balance change, so it needs your approval and a new experiment. |
| Open | D7 HQ-kill share, any tuning | After the playtest |

### Still open or deferred

- Runner: a crashing worker stops the run, but no automatic test covers that.
- Fairness was measured with four factions only. Three factions use the same maps with one corner empty.
- X6 (staying at home, by map) and X7 (living at zero fuel) have not been run and need the owner's approval. X7 needs a new test-only AI.
- No load test, no alarm, no per-visitor limit. The current limit allows roughly 12 matches between friends at once.
- Online multiplayer has no turn timer. Beyond automated browsers, only the owner has tried it.

### Decisions already made by the owner (`CLAUDE.md` §4)

| # | Decision |
|---|---|
| D1 | `cc-2` is the next experimental configuration, not final balance |
| D2 | Recycling approved |
| D3 | The browser must **not** know the random seed. This led to M3a. |
| D4 | Fix duplicate records and input checks in the source, after the M3a review. Deployment needs its own approval. |
| D5 | M3b includes research, recycling **and factories** |
| D6 | React and SVG frontend approved, within the new trust boundary |
| D8 | No scoring formula. Outcomes and statistics are separate. |
| D11 | One match-session boundary for local and remote play approved |
| S1, S7 | Server-run online matches with a secret key; weather keyed separately for every round |
| S2 | Public submission of finished matches removed; replay kept for local use, experiments and internal audits |
| S4, S8 | Runner repairs, X5, and preserving the scripts |
| S5, S6 | M3b may be deployed for the playtest after tests pass; factories and local play stay in |
| D9 | Technologies linked in three pairs (`cc-3`), then extended to eleven (`cc-4`) |
| D12 | 25 rounds, Raider health 15, pack bonus, salvage (`cc-4`) |
| Open | D7 HQ-kill share |

### Discrepancies found in the design review

R1 to R12 come from the review of M0 to M2, R13 to R16 from M3a. **State after M3b:** R1, R2, R3, R6, R8, R10, R11, R12, R13, R14 and R16 are resolved. R4 and R5 are recorded corrections. R7, R9 and R15 stay open for the playtest and later experiments. The table keeps the original wording.

| # | Finding | Kind | Proposed action |
|---|---|---|---|
| R1 | **One match can be recorded several times.** The record id is a hash of the actions exactly as sent, so reordering or adding fields inside an action gives a new id. A test without AWS stored one match three times. | Defect, on the live backend | Rebuild each action from its known fields in `parseReplay`, add a test, redeploy (D4) |
| R2 | Through the same gap, arbitrary text inside an action is stored in DynamoDB. This record used to claim that no free text is stored. It is never displayed. | Defect | Same fix |
| R3 | `BASELINE` is described as exactly the approved numbers, but `recycleRefund: 0.5` was added to it after X1. | Code and documents disagree | D2 is approved. Correct the comment in M3b. |
| R4 | The comparison "43.8% before, 25.2% after" for stay-at-home play mixes two versions of the AI. The like-for-like figures are in X3: 42.9% to 21.7%, both at HQ 50. The conclusion still holds. | Overstated evidence | Corrected here and in the README |
| R5 | X1 and X2 cannot be rerun exactly, because the AI version they used was never committed. X3 and X4 reproduce exactly (290 of 290 sampled matches). | Reproducibility | In future, commit before running |
| R6 | `EXPERIMENTS.md` gives revision `ec21b63` for X1. The result files say `02a0ba6` with uncommitted changes, and they are right. | Record error | Correction appended on the owner's instruction; the original entry is unchanged |
| R7 | X4 says the AI "finds no use" for Bulwarks and factories. In fact its weights almost rule them out. | Misread evidence | Treat their value as unknown |
| R8 | `CLAUDE.md` §3 says future random outcomes are not revealed, and §5 says not to expose random state to clients. A game that runs in the browser cannot fully keep this. | Requirement against approved design | Resolved in design by M3a |
| R9 | §10 asks for free movement at zero fuel to be tested for exploits. Tests cover that it is legal and that recovery works, but not whether staying at zero is a good strategy. | Gap in testing | Watch for it in the playtest; run X7 proposed |
| R10 | Earlier documents left out the `recycle` action and three map rules: HQs at least 5 steps apart, every deposit reachable, and at least 38% land. | Documentation | Corrected in the new documents |
| R11 | `experiments/cloud-smoke.ts` imports from `tests/`, against the stated module rules. | Structure | Move the recorder into `match/` during M3b |
| R12 | The Caldera map text says "frozen-over lake", though the lake cannot be crossed. Two code comments and one unused parameter are also misleading (`depositAccess`, `replayId`, `danger`). | Wording | Fix during M3b |
| R13 | All X1 to X4 result files are marked `02a0ba6-dirty`. X3 and X4 still match the committed code. | Reproducibility | Recorded in `EXPERIMENTS.md`; the runner should refuse uncommitted code |
| R14 | One 32-bit seed feeds the public map and the secret weather, and can be worked out from the map | Design weakness, matters once the seed must be secret | Separate key per match (S1) |
| R15 | **Staying at home still wins 34% to 37% on Basin and Caldera** (fair share 25%), and 5% on Crossing. The 25% average in X4 hides this. | Overlooked result, exploratory | Watch in the playtest, then run X6. No tuning now. |
| R16 | The documents gave win rates as if they covered all matches; they cover decided matches only | Imprecise reporting | Report both from now on |

**Checked and found sound:** Chrome's and Safari's JavaScript engines produced identical results for 600 maps and 60 full matches. Firefox is untested.

### AWS deployment

- **URL:** https://dk8lykm3b87vq.cloudfront.net (stack `cold-circuit`, ap-south-1). Page and backend were deployed on 25 December for the playtest, as authorized in S5.
- **Changed in the stack for M3b:** three session routes, automatic expiry of sessions, a stricter limit on starting matches, more simultaneous runs. **Removed:** the route for finished matches. **Not touched:** existing table data.
- **Changed for online multiplayer:** three lobby routes and a limit on opening lobbies.
- **Left in the table by my checks:** a few unfinished matches that expire within 48 hours, and test entries under the rules name `selftest`, which no page reads.
- **If deploying fails** with "S3 error: Access Denied" or "The security token included in the request is invalid", the `aws login` session is stale. Log in again.
- An organization policy denies CloudFormation in us-east-1. The design does not use that region.

## Submission facts (checked 2026-12-25)

Sources: the [Unstop listing](https://unstop.com/hackathons/aws-winter-league-2026-rajiv-gandhi-university-of-knowledge-technologies-rgukt-nuzvid-1820870) and the [submission form](https://forms.gle/yo2ZNy8Qcm9PMBi8A).

- Deadline: 25 December 2026, 23:59 IST (form and stage timeline). The listing's description still says 20 December; the form is newer and explicit.
- The form requires three things: **AWS Builder Center alias, live public URL, Builder Center article link**. It needs a Google sign-in. No repository or video is requested.
- The site must use at least one AWS service. The listing names creativity, meaningful AWS integration, functionality and documentation as important; no scoring rubric was found.
- Challenges 1 (Builder ID, student verification) and 2 (LinkedIn post) closed on 20 December. The listing says only eligible, verified submissions are evaluated.

## Findings from the requirements review

Section numbers of `CLAUDE.md` here and below refer to the version of that time.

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
| Session length, 12 rounds | 14 to 24 min with 2 AI opponents, 15 to 25 min with 3 | D from A: 10 to 20 s per human action, plus 0.7 s for it and 1.5 s for each AI turn on screen. The first estimate assumed 0.6 s per AI turn. |
| AI decision, 16×16, 8 robots | 0.05 ms Node, 0.42 ms CPython | M on a synthetic proxy (W0) |
| Real AI decision | 0.31 to 0.37 ms median, 7.9 ms worst | M (E11) |
| Decisions per match, 12 rounds | 180 with 3 factions, 240 with 4 | D |

### Headless experiments

| Quantity | Node | CPython | Basis |
|---|---|---|---|
| One match, 4 factions | 58 ms median | not built | M (E11) |
| 1,160 matches, 8 workers | 14 s | not built | M (X4) |

C++ is not justified.

### Cloud

Prices are ap-south-1 list prices recorded by the Frost & Foundry project on 2026-12-20, before credits.

| Quantity | Value | Basis |
|---|---|---|
| Page load | about 150 KB compressed | A; the previous frontend measured 102 KB |
| 10,000 page loads, data transfer | about $0.16 | D: $0.109 per GB |
| Verifying one finished match | 39 ms median, 94 ms worst on the laptop; replay 1.4 KB. On Lambda: 56 ms median, 195 ms worst | M (E11, E12a) |
| 10,000 verified matches | about $0.06 | D: Lambda, HTTP API and DynamoDB writes |
| Server round trip per action, if rules ran in Lambda | 81 ms median, 140 ms p95 | M in the previous project, from India |

Local AWS credentials work in ap-south-1, the account already serves a CloudFront site, and the Lambda concurrency limit is 1,000 (M, read-only checks).

## Decisions made during M1 and M2

- `BASELINE` holds the approved numbers plus the recycling refund (R3). `RELEASE` holds the candidate rules. Replays name a rules version, and the server accepts only released ones.
- The release uses four map types with irregular outlines: Basin, Caldera (a ring around a lake), Crossing (four headlands and a hub) and Shards (broken coast).
- The template is plain CloudFormation instead of SAM. The change was made while chasing the login fault and turned out not to be its cure; it stays because it works and needs no transform.
- Policies act on public state and a private random stream, so the server can recompute every AI turn.

## Architecture and system design

These sections moved to [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/SYSTEM_DESIGN.md](docs/SYSTEM_DESIGN.md) on 2026-12-25, so that each fact is kept in one place.

## Approaches

| | A. One TypeScript engine, runs in the browser | B. Python engine on Lambda |
|---|---|---|
| Shape | S3 and CloudFront serve the game. Rules and AI run in the page. When a match ends, the browser sends the seed and action list to Lambda, which replays them with the same engine and records the verified result in DynamoDB for a public leaderboard. | React page; every action goes through API Gateway to Lambda, with the match stored in DynamoDB. |
| Strengths | One rules implementation for browser, experiments and Lambda. No wait per action. The game stays playable if the API fails. | Familiar from the previous project. Server is authoritative from day one, which suits multiplayer. |
| Costs | Less AWS surface to write about. Multiplayer later needs the engine hosted on a server, which the replay function already demonstrates. | Two languages, a state codec, session storage and concurrency control before the first playable match. Highest deadline risk. |

**Decision: A, approved by the owner on 2026-12-25, then revised the same day.** The owner kept the single TypeScript engine but ruled out a browser that knows the seed. The approved result (M3a, amended) uses both: the TypeScript engine runs in the browser for local play and on Lambda for online play.

## Proposed answers to the open decisions (CLAUDE.md §6)

Approved as the experimental baseline, with the owner's corrections applied. Recycling was added later and approved as D2. Every number lives in `engine/config.ts`. **The table shows that first baseline (`cc-1`), not the game of today.** The live rules are `cc-4`; [docs/SYSTEM_DESIGN.md §4](docs/SYSTEM_DESIGN.md#4-game-mechanics-and-how-they-interact) describes them, and its section 3 lists what each version changed. Rows marked † were my call because neither document settled them.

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
| Robots (HP / move / range / damage / scrap / cycles), as first approved | Harvester 10/3/1/2/20/2; Raider 14/4/1/5/25/2; Mortar 8/2/2–5/6/40/3, falloff 1 per tile beyond 3, needs research; Bulwark 20/3/1/2/35/3. |
| Starting fleet | Harvester next to the HQ on the side of its home fuel; Raider and Bulwark two steps out, towards the middle †. |
| Structures | HQ 60 HP. Factory 25 HP, 50 scrap, cap 2, built by a Harvester on an adjacent free tile that is not a live deposit †. |
| Recycling | One action; removes one of your own robots anywhere, returns half its scrap price rounded down. |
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

**Map validity.** A generated map is accepted only if: all HQs share one connected component even though HQs themselves block; every HQ has at least 3 passable neighbours; HQs stay mutually reachable when every deposit is occupied; each faction has one home fuel and one home scrap deposit within 4 steps; and nearest-rival distance and deposit access are balanced within set limits. The full list, with limits, is in [docs/SYSTEM_DESIGN.md §7](docs/SYSTEM_DESIGN.md#7-map-generation-and-fairness-checks). Otherwise the generator tries the next candidate from the same seed.

**Paper check of the fuel numbers** (D, simplified: one Harvester that never stops, no action costs, no events). Home deposit 60, contested deposits 80:

| Strategy | First shortfall | Eliminated |
|---|---|---|
| 3 robots, never extracts | round 5 | round 5 |
| 5 robots, home deposit only | round 5 | round 6 |
| 3 robots, home deposit only | round 8 | round 9 |
| 5 robots, home and two contested deposits | round 9 | round 9 |
| 3 robots, home and one contested deposit | round 11 | round 11 |

Sitting at home fails well before round 15, and one contested deposit buys two more rounds. The numbers also punish larger fleets heavily, which may make expansion unattractive; E03 and E05 must check this with real play.

## Plan for the rest of today

These are latest acceptable times, not predictions. **At 22:10 IST:** the first four lines are done; publishing and submitting are left, both by the owner.

| Latest | Checkpoint |
|---|---|
| 17:00 | Owner's playtest and review of M3b |
| 19:00 | Decision on M4: what to fix, if anything |
| 20:30 | Fixes done; feature freeze |
| 21:15 | Final checks on the live site; article draft ready |
| 22:30 | Owner has published the article |
| 23:00 | Owner has submitted the form, leaving about an hour spare |

Only the owner can playtest, publish on Builder Center and submit the form.

## Limitations and open risks

- Only the owner has playtested. All balance evidence is AI against AI.
- The AI builds almost no factories (0.01 to 0.02 per match) or Bulwarks, so their value is unknown. The Warlord style is the weakest, at 18% to 21% of decided matches under `cc-4` (X9) against a fair share of 25%.
- The robot cap of 8 is untested: the AI never owned more than 7 robots.
- Safari itself, physical phones and screen readers are untested.
- Local matches keep no secrets from the device's owner, by design.
- The owner's Challenge 1 and 2 status is unknown to this record; it may affect eligibility.
