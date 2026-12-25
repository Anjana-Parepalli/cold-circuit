# Cold Circuit: a strategy game that keeps its weather secret on AWS

Four robot factions share a frozen coast, and there isn't enough fuel for all of them. You command one. The last faction standing wins.

**Play it in your browser, no account needed: https://dk8lykm3b87vq.cloudfront.net**

If you're new, press "Play the tutorial". It's a short guided match with an arrow at every step.

![Cold Circuit during a blizzard: turn order on the left, your faction in the middle, the map on the right](docs/images/blizzard.png)

I built Cold Circuit for the AWS Winter League. This article covers how it works, why the online version needs a server at all, and what 21,640 matches between AI players taught me, including where my predictions were wrong.

## The game in one minute

On your turn you take **one** action: move a robot, attack, order a new robot, research, build a factory, or one of a few others. Then each rival takes one. When everyone has acted, a cycle ends: Harvesters extract fuel and scrap, and everyone pays fuel for upkeep. Five cycles make a round, and rounds alternate between day and night.

Upkeep grows with your fleet and with time. Miss five payments and you're out. So you can't just sit at home and wait. Sooner or later you have to go out and take fuel that somebody else wants too.

Each round also draws its weather. A blizzard slows every robot, and a cold snap makes upkeep more expensive. You always see the odds for the next round, but never the result in advance.

## The problem underneath

In computing terms, this is a **finite-horizon stochastic multi-agent sequential decision problem**. Each part of that phrase shows up in play:

- **Sequential:** today's scrap spent on a Raider is scrap you don't have for research tomorrow.
- **Multi-agent:** three rivals want the same deposits.
- **Stochastic:** weather can ruin a good plan.
- **Finite horizon:** a match ends after 25 rounds at the latest, so an investment has to pay off in time.

A player has about 63 legal actions on a typical turn, and up to 219. Looking far ahead by brute force is hopeless, for people and for the AI.

## One set of rules, three places to run

The rules and the AI are about 1,300 lines of TypeScript with no dependencies. The central function takes a state and an action and returns a new state. It never changes the old one, and it never touches the clock, the network or the screen.

That makes the same files usable in three places:

![Architecture: the same rules and AI run in the browser, in AWS Lambda and on a laptop](docs/images/architecture.png)

- **In the browser** for solo, local multiplayer and spectator matches. There's no waiting, and once the page has loaded, a match doesn't need the server.
- **In AWS Lambda** for online matches, alone or with friends, where the browser can't be trusted with secrets.
- **On my laptop** for experiments. A full AI match takes about 58 ms, so thousands of matches take about a minute.

There is no second copy of the rules to keep in step.

| AWS service | Its job here |
|---|---|
| Amazon CloudFront | One address for the page and the API, HTTPS, security headers |
| Amazon S3 | The page files, in a private bucket only CloudFront can read |
| Amazon API Gateway (HTTP API) | Seven routes and rate limits |
| AWS Lambda (Node.js 24, arm64) | Runs the rules, the rivals and the randomness of online matches |
| Amazon DynamoDB | Running matches, lobbies, finished matches and public totals |
| Amazon CloudWatch Logs | Match id, revision and duration, but no secrets |

One CloudFormation template describes all of it. No server runs between two requests, so there's almost no computing to pay for while a player thinks.

## Why the weather needs a server

My first design ran every match in the browser and let the server check it afterwards by replaying it. That's cheap and simple, but it has a flaw: a browser that computes the weather also knows the weather. Anyone willing to open the developer tools could look ahead.

Hiding the seed isn't enough either. The first version derived everything from one 32-bit seed, including the map, which every player can see. So we tested an attack: try all possible seeds until one produces the same map and turn order. In one of two test matches, a script on my laptop found the seed in **6 minutes**. It then predicted all 14 of that match's weather draws correctly.

Online matches now work differently. Each match gets a random 256-bit key that never leaves the server, and every random number is computed from that key and a label:

```ts
// Shortened from cloud/keyed.ts
createHmac("sha256", key)
  .update(JSON.stringify(["cold-circuit/1", labels, block]))
  .digest();
// labels: ["weather", 7], or the map, the turn order, one rival's turn...
```

Every round's weather has its own label. Knowing the map, or the weather so far, says nothing about the next round.

I kept seeds for local matches. It's your device, so there's nothing to protect, and with the same seed a friend can play the same map and weather.

## Taking every action exactly once

Networks lose replies and people double-click. In a game where you get one action per turn, neither may cost you a turn or give you two.

Every request names the revision of the match it was made for, and DynamoDB saves the new state only if nobody else was faster:

```ts
ConditionExpression: "rev = :before AND #status = :active"
```

If a reply gets lost, the page sends the same request again. The server sees that this action was already applied and returns the same answer.

When a match ends, the server plays it again from the key, the setup and your choices. Only if it reaches the same final state can the match enter the public records. Matches between friends stay private. One DynamoDB transaction closes the match, stores it and updates the totals, so a match can't be counted twice. The replay is an integrity check. It shows that the stored history explains the result, not that the rules themselves are right. That's what the tests are for.

Testing the live system turned up two problems that my local tests had missed:

- **Transaction conflicts.** When five requests closed the same match at once, DynamoDB cancelled some of them because of a conflict, not because of a failed condition. The code had treated that as an error. Now it looks again and repeats the step.
- **Concurrency.** Bursts of 28 requests got 503 errors, because I had allowed only 10 copies of the function to run at once. The limit is now 40.

From my laptop in India, an online action took **100 ms** at the median and 144 ms at worst, over 40 actions and including all three rivals' turns. Starting a match took about half a second, mostly because the function was cold. By my estimate from list prices, 10,000 online matches against AI rivals cost about 3 US dollars, not counting CloudFront. A match with friends costs more, about one cent, because every browser keeps asking for news.

## Maps that are irregular but fair

Every map is generated: a snowfield, a ring around a lake, headlands joined by a hub, or a broken coast. Irregular maps are more interesting than a mirrored square, but they can easily be unfair.

So the generator proposes and a checker decides. Smooth noise draws the coastline and terrain, headquarters are spread out, and deposits go where rivals arrive at similar times. Then **breadth-first search** measures real walking distances around lakes and mountains. A map is accepted only if, among other checks:

- every rival can be reached, even with a robot standing on every deposit
- the distance to the nearest rival differs by at most 2 steps between factions
- the best access to deposits is at most 15% better than the worst

If a check fails, the generator tries again. With four identical AI players over 300 matches, no seat and no position in the turn order won more than 2.4 points above or below the fair 25%.

The same search also shows you where a robot can move, and finds routes for the rivals.

## Rivals without a language model

Each rival lists every legal action, scores each one with a formula, and takes the best. This is called utility AI. The Warlord, the Tycoon and the Engineer use the same formulas with different weights: the Warlord values attacks, the Tycoon mines first, and the Engineer researches.

A small random amount breaks near-ties, so rivals aren't perfectly predictable. A decision takes about 0.3 ms.

Rivals see exactly what you see. They get no bonus resources and no peek at the weather. You can click any of them to see their reserves and research.

![A cold snap, with a rival's reserves and technology tree open](docs/images/rival-technology.png)

Their weakness is that they look only one action ahead. They're bad at planning a siege, and they almost never build factories.

## What 21,640 AI matches taught me

For nearly every experiment, the question and the expected result were written down before the run. Rule variants then played the same seeds, maps and seats, so differences came from the rule and not from luck. Here are the four results that mattered most. The brackets are 95% intervals.

**1. Hiding at home was too strong, and moving the fuel helped.** An AI that stays at home and only defends won 42.9% of decided matches, when a fair share is 25%. I moved fuel from home deposits to contested ones. On the same seeds, its share fell to 21.7%, a drop of 21 points [10, 32]. That was a small comparison of 48 matches each. A larger run on fresh seeds gave 25.2%, almost exactly a fair share.

**2. The average hid a problem.** A later run looked at each map separately. Staying at home still won 32.5% [25, 40] on the ring-shaped map, and only 3.7% [1, 7] on the map with the central hub. One number for all maps had made the problem look solved.

**3. A longer limit didn't make matches longer.** I raised the limit from 15 rounds to 25. In 2,400 matches with the new limit, not one got past round 15, because rising upkeep ends them first. If I want longer matches, upkeep is what I have to change.

**4. I backed the wrong rival.** In the same update, Raiders became tougher and hit harder in pairs, and five technologies were added. I expected the Warlord to gain most. The Tycoon did instead, by 4.5 points [0.9, 7.9], mostly because of the new technologies.

I also learned something about method. My earliest runs started from code I hadn't committed, and two of them can't be reproduced exactly today. The experiment runner now refuses to start unless everything is committed, and it records the commit, the machine and the command with each result.

## What the experiments couldn't tell me

The simulations said that matches last about ten rounds and that seats are fair. They couldn't say that the screen was confusing. Playing it myself did.

After several rounds of playtesting, the panes were rearranged, the pieces of whoever is acting glow, a large bar says whose turn it is, and the chances for the next weather are always on screen. Technologies became a tree you read from top to bottom. And there's now a tutorial.

The game has sound now, too: short effects for moves, attacks, research and weather, with a mute button and no music. The browser computes them with the Web Audio API, so there isn't a single audio file to download.

![The tutorial, with an arrow pointing at the robot to move](docs/images/tutorial.png)

The tutorial is a normal match with a fixed seed, played against the normal AI. Because matches are deterministic, the lessons can talk about what really happens, like a blizzard arriving in round 2. An automated test plays the whole script, so if a later rule change breaks a lesson, the test fails.

## How it was built

I set the requirements, the rules and the architecture, reviewed each milestone before the next one began, and playtested. Claude Code wrote the code and the tests and ran the experiments. ChatGPT helped me review the designs. The first commit was at 12:33 on 25 December, and the version you can play now went live the same evening.

Reviewing mattered. The first proposal let the browser know the seed in public matches, and I turned it down. The secret key came out of that decision.

## What it doesn't do yet

- **Balance for people is unproven.** Nearly all my evidence comes from AI players, and I'm the only person whose feedback has shaped the game so far.
- **Combat rarely decides a match.** Only about one elimination in five comes from destroying a headquarters. Most factions run out of fuel. I was aiming for 40%.
- **Factories are untested.** The AI hardly ever builds one, so I can't say what they're worth to you.
- **Online multiplayer is brand new.** Up to four friends can meet in a private lobby with a code. I've tried it with a friend and it works, but it hasn't had more testing by real people than that. Moves take up to two seconds to appear, and there's no turn timer.
- **There has been no load test**, and phone play has only been tested in simulated phone-sized browsers.

## Try it

Play at **https://dk8lykm3b87vq.cloudfront.net**. For a first match, I suggest the tutorial and then a solo game on The Basin.

The code, every experiment and its raw results are at **https://github.com/Anjana-Parepalli/cold-circuit**.

I'd most like to know two things. Is attacking a headquarters worth the effort? And did running out of fuel feel fair?
