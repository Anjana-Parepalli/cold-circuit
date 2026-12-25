/**
 * Plays whole matches in real browsers, only through clicks and keys: `node tests/browser/play.ts <url> [browser...]`.
 * `ONLY=solo,multiplayer,online,controls,watch,tutorial` limits it. A finished online match enters the statistics of the server it was played on.
 * The choices come from an AI player that sees what the page shows. Exits with an error on any page error or wrong ending.
 */
import { type Browser, type Page, chromium, firefox, webkit } from "playwright-core";
import { RELEASE } from "../../engine/config.ts";
import type { GameMap } from "../../engine/grid.ts";
import { seeded } from "../../engine/rng.ts";
import { legalActions } from "../../engine/rules.ts";
import { type Action, type GameState, active } from "../../engine/state.ts";
import { aiAction } from "../../match/match.ts";
import { parseReplay } from "../../match/replay.ts";
import { fuelAlarm } from "../../web/fuel.ts";
import { LESSONS, type Lesson, pointersOf } from "../../web/tutorial.ts";
import { CURRENT, type TurnView, isOver, rebuild } from "../../match/session.ts";

const [url = "http://localhost:5173/", ...names] = process.argv.slice(2), only = process.env.ONLY?.split(","), LAUNCH = {
  chrome: () => chromium.launch({ channel: "chrome" }), chromium: () => chromium.launch(), firefox: () => firefox.launch(), webkit: () => webkit.launch(),
} as Record<string, () => Promise<Browser>>;
const check = (ok: unknown, what: string) => { if (!ok) throw new Error(what); };

/** The match as the page has stored it. */
async function local(page: Page) {
  const r = parseReplay(await page.evaluate(() => JSON.parse(localStorage.getItem("cold-circuit/local")!)));
  if (typeof r === "string") throw new Error(r);
  return { ...r, table: rebuild(r, r.actions, seeded(r.seed)).table };
}
const ready = (page: Page) => page.locator(".info:not(.off), .handoff, .result").first().waitFor({ timeout: 30000 });
const speed = async (page: Page, seconds: string) => { const box = page.locator(".speed input[inputmode]"); await box.waitFor({ timeout: 20000 }); await box.fill(seconds); await box.press("Enter"); };
/** Clicks Skip whenever it is there, so whole matches finish soon. The game itself has no instant speed. */
const fast = async (page: Page, wanted = true) => { await page.locator(".speed").waitFor({ timeout: 20000 }); await page.evaluate((go) => { const w = window as unknown as { skipper?: number }; clearInterval(w.skipper); if (go) w.skipper = window.setInterval(() => document.querySelectorAll<HTMLButtonElement>(".match button").forEach((b) => { if (b.textContent === "Skip") b.click(); }), 15); }, wanted); };
const tile = (page: Page, pos: number) => page.locator(`.field .touch[data-pos="${pos}"]`);

/** Performs one action the way a person would. */
async function perform(page: Page, s: GameState, a: Action) {
  const me = active(s), sites = s.sites.filter((x) => x.owner === me), choose = async (unit: number) => { await page.keyboard.press("Escape"); await tile(page, s.robots.find((r) => r.id === unit)!.pos).click(); await page.locator(".robotpanel").waitFor(); };
  const right = page.locator(".info"), card = async (id: number) => { await page.keyboard.press("Escape"); const x = sites.findIndex((q) => q.id === id); return right.locator(".production").nth(x); };
  switch (a.t) {
    case "move": await choose(a.unit); await tile(page, a.to).click(); break;
    case "attack": await choose(a.unit); await tile(page, a.target).click(); break;
    case "boost": await choose(a.unit); await right.getByRole("button", { name: /^Boost/ }).click(); break;
    case "recycle": await choose(a.unit); await right.getByRole("button", { name: /^Recycle/ }).click(); await right.getByRole("button", { name: /^Yes, recycle/ }).click(); break;
    case "construct": await choose(a.unit); await right.getByRole("button", { name: /^Build factory/ }).click(); await tile(page, a.at).click(); break;
    case "build": await (await card(a.site)).getByRole("button", { name: RELEASE.robots[a.robot].name }).click(); break;
    case "dismantle": { const c = await card(a.site); await c.getByRole("button", { name: /^Dismantle/ }).click(); await c.getByRole("button", { name: /^Yes, dismantle/ }).click(); break; }
    case "research": await right.getByRole("button", { name: new RegExp(`^${RELEASE.techs[a.tech]!.name}(?! ?I)`) }).click(); break;
    case "pass": await right.getByRole("button", { name: "Pass this turn" }).click(); break;
  }
}
/** An AI's choice, except that rare kinds of action are taken when they first become possible, so that every control is used. */
function decide(s: GameState, used: Set<string>, n: number): Action {
  const rare = n > 3 ? legalActions(s, RELEASE).find((a) => ["construct", "boost", "dismantle"].includes(a.t) && !used.has(a.t)) : undefined;
  const recycle = n > 25 && !used.has("recycle") ? legalActions(s, RELEASE).find((a) => a.t === "recycle") : undefined;
  return rare ?? recycle ?? aiAction(s, RELEASE, seeded(n), "engineer");
}

async function localMatch(page: Page, mode: "Solo" | "Local multiplayer", seed: string, factions: number) {
  await page.goto(url);
  await page.getByRole("radio", { name: mode }).check();
  await page.getByRole("radio", { name: String(factions), exact: true }).check();
  await page.locator("#seed").fill(seed);
  await page.getByRole("button", { name: "Start match" }).click();
  await fast(page);
  const used = new Set<string>(), alarms = { low: 0, out: 0 }; let n = 0, handoffs = 0, reloaded = false, api = 0;
  page.on("request", (r) => { if (r.url().includes("/api/")) api++; });
  for (;;) {
    await ready(page);
    if (await page.locator(".result").count()) break;
    if (await page.locator(".handoff").count()) { handoffs++; await page.getByRole("button", { name: "Start turn" }).click(); continue; }
    const before = await local(page), s = before.table.state;
    // The map's background and the bar warn exactly when the player's fuel is low.
    const alarm = fuelAlarm(s, RELEASE, active(s)), field = await page.locator(".field").getAttribute("class");
    check(field === (alarm ? `field fuel-${alarm.level}` : "field") && (await page.locator(".fuelalarm").allTextContents()).join() === (alarm?.text ?? ""), `fuel warning ${alarm?.text ?? "off"}, page shows ${field}`);
    if (alarm) alarms[alarm.level]++;
    if (n === 5) {
      // An impossible choice explains itself and changes nothing.
      const mine = s.robots.find((r) => r.owner === active(s))!, foe = s.sites.find((x) => x.owner !== active(s))!;
      await tile(page, mine.pos).click(); await tile(page, s.map.terrain.findIndex((t) => t === 2)).click();
      check(await page.locator(".hint.alert").count(), "an impossible move gives a reason");
      await tile(page, foe.pos).click(); await page.keyboard.press("Escape");
      check((await local(page)).actions.length === before.actions.length, "an impossible move changes nothing");
    }
    const a = decide(s, used, n);
    used.add(a.t);
    await perform(page, s, a);
    await page.waitForFunction((k) => JSON.parse(localStorage.getItem("cold-circuit/local")!).actions.length === k + 1, before.actions.length, { timeout: 5000 });
    check(JSON.stringify((await local(page)).actions.at(-1)) === JSON.stringify(a), `the page did what was clicked: ${JSON.stringify(a)}`);
    if (++n === 12) {
      await ready(page); await page.reload(); await page.getByRole("button", { name: /Continue your match/ }).click(); reloaded = true;
      check((await local(page)).actions.length === n, "a reload keeps the match"); await fast(page);
    }
  }
  const end = await local(page), title = await page.locator(".result h2").textContent();
  check(isOver(end.table) && reloaded, "the match is over");
  check(api === 0, "a match on this device never calls the server");
  check((mode === "Local multiplayer") === (handoffs > 0), "people are asked to pass the device only in local multiplayer");
  await page.getByRole("button", { name: "Watch the match again" }).click(); await page.locator(".result").waitFor({ timeout: 20000 });
  await page.locator(".result").getByRole("button", { name: "New match" }).click();
  check(await page.getByRole("button", { name: /Continue your match on/ }).count() === 0, "a finished match is not offered again");
  return `${mode.toLowerCase()}, ${factions} factions: ${n} actions (${[...used].join(", ")}), ${handoffs} handoffs, fuel low ${alarms.low} and out ${alarms.out} times, "${title}"`;
}

/** Keyboard play, repeated input, skipping, an unreachable server and an expired match. */
async function controls(page: Page) {
  // Counts the sound sources the page starts, since a test cannot listen.
  await page.addInitScript(() => { const w = window as unknown as { started: number }; w.started = 0; for (const c of [OscillatorNode, AudioBufferSourceNode]) { const start = c.prototype.start; c.prototype.start = function (this: AudioScheduledSourceNode, ...a: []) { w.started++; return start.apply(this, a); }; } });
  const sounds = () => page.evaluate(() => (window as unknown as { started: number }).started), button = page.getByRole("button", { name: "Sound", exact: true });
  await page.goto(url);
  await page.locator("#seed").fill("4242");
  await page.getByRole("button", { name: "Start match" }).click();
  await ready(page);
  const s = (await local(page)).table.state, me = active(s), raider = s.robots.find((r) => r.owner === me && r.type === "raider")!, count = async () => (await local(page)).actions.length;
  // Walk the cursor from the headquarters of the first seat to the Raider, choose it, step to a free neighbour, confirm.
  await page.locator(".field .board").focus();
  const walk = async (from: number, to: number) => { const n = s.map.size, dx = (to % n) - (from % n), dy = Math.floor(to / n) - Math.floor(from / n); for (let i = 0; i < Math.abs(dy); i++) await page.keyboard.press(dy > 0 ? "ArrowDown" : "ArrowUp"); for (let i = 0; i < Math.abs(dx); i++) await page.keyboard.press(dx > 0 ? "ArrowRight" : "ArrowLeft"); };
  await walk(s.map.hqs[0], raider.pos); await page.keyboard.press("Enter");
  const move = legalActions(s, RELEASE).find((a) => a.t === "move" && a.unit === raider.id) as Extract<Action, { t: "move" }>;
  await walk(raider.pos, move.to); await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Skip" }).waitFor();
  check(await count() === 1 && JSON.stringify((await local(page)).actions[0]) === JSON.stringify(move), "keyboard play moves the Raider");
  check(await sounds() > 0, "a move can be heard");
  // Input while rivals play is ignored, and Skip ends the animation at once.
  await page.getByRole("button", { name: "Pass this turn" }).click({ force: true });
  check(await count() === 1, "input during rival turns is ignored");
  const t = Date.now(); await page.getByRole("button", { name: "Skip" }).click(); await ready(page);
  const took = Date.now() - t; check(took < 1000, `Skip ends all rival turns at once, took ${took} ms`); // unskipped, they take 4.5 seconds
  await page.getByRole("button", { name: "Pass this turn" }).dblclick();
  check(await count() === 2, "a double click passes once");
  // Sound can be turned off, stays off after a reload, and comes back.
  await ready(page); check(await button.getAttribute("aria-pressed") === "true", "sound is on at first"); await button.click();
  await page.waitForTimeout(100); const quiet = await sounds();
  await page.locator(".pass").click(); await ready(page); check(await count() === 3 && await sounds() === quiet, "nothing sounds when it is off");
  await page.reload(); await page.getByRole("button", { name: /Continue your match on/ }).click(); await ready(page);
  check(await button.getAttribute("aria-pressed") === "false" && await sounds() === 0, "it stays off after a reload");
  await button.click(); await page.waitForTimeout(150); const back = await sounds(); await page.locator(".pass").click(); await ready(page); check(back > 0 && await sounds() > back, "it comes back, also for rivals");
  // Looking at rivals: by turn order, by clicking a structure, and back.
  await ready(page);
  const info = page.locator(".info"), foe = s.sites.find((x) => x.owner !== me)!;
  await page.locator(".factions tbody tr", { hasText: "Warlord" }).click();
  check(/Warlord/.test((await info.textContent())!) && await info.locator("button.tech, .pass, .choice").count() === 0, "a rival's pane shows facts and offers no actions");
  await info.getByRole("button", { name: /^Back to/ }).click(); await info.locator(".pass").waitFor();
  await tile(page, foe.pos).click(); await info.locator(".visiting").waitFor(); await page.keyboard.press("Escape"); await info.locator(".pass").waitFor();
  // The advanced technology is locked and says why.
  await info.getByRole("button", { name: /^Ballistics II(?!I)/ }).click({ force: true }); await page.locator(".hint.alert", { hasText: "Needs Ballistics I first" }).waitFor();
  check(await count() === 4 && await page.locator(".odds li").count() === 3, "odds are shown and nothing was spent");
  const leave = async (name: RegExp) => { await page.getByRole("button", { name: "Leave or restart" }).click(); await page.locator("dialog.leave").getByRole("button", { name }).click(); };
  await leave(/^Keep playing/); check(await count() === 4, "keep playing changes nothing");
  await leave(/^Restart/); await ready(page);
  const fresh = await local(page); check(fresh.actions.length === 0 && fresh.seed === 4242, "restart returns to the first turn of the same match");
  await leave(/^Save and leave/); await page.getByRole("button", { name: /Continue your match on/ }).click(); await ready(page);
  await leave(/^Abandon/); await page.getByRole("button", { name: "Start match" }).waitFor();
  check(await page.evaluate(() => localStorage.getItem("cold-circuit/local")) === null && await page.getByRole("button", { name: /Continue your match on/ }).count() === 0, "an abandoned match is gone");


  await page.getByRole("radio", { name: "Online multiplayer" }).check();
  await page.getByRole("button", { name: "Open a lobby" }).click(); await page.getByRole("button", { name: "Start match" }).click();
  await fast(page); await ready(page);
  await page.route("**/api/**", (r) => r.abort());
  await page.getByRole("button", { name: "Pass this turn" }).click();
  await page.getByText(/not confirmed yet/).waitFor({ timeout: 15000 });
  await page.unroute("**/api/**");
  await page.getByRole("button", { name: "Send again" }).click();
  await page.waitForFunction(() => /passes/.test(document.querySelector(".log")!.textContent!)); await ready(page);
  const ticket = () => page.evaluate(() => localStorage.getItem("cold-circuit/online")), old = await ticket();
  await leave(/^Restart/); await page.waitForFunction((o) => localStorage.getItem("cold-circuit/online") !== o, old); await page.locator(".match").waitFor(); await ready(page);
  await leave(/^Abandon/); await page.getByRole("button", { name: "Start match" }).waitFor(); check(await ticket() === null, "an abandoned online match is forgotten");
  await page.evaluate(() => localStorage.setItem("cold-circuit/online", JSON.stringify({ id: "A".repeat(22), token: "x" })));
  await page.reload(); await page.getByRole("button", { name: /Continue your online match/ }).click();
  await page.getByText(/no longer exists/).waitFor();
  return "controls: keyboard, sound, repeated input, skip, rival panes, locked technology, restart, save, abandon, unreachable server, expired match";
}

/** A match between AI factions: speed, pause, single turns, looking at factions, and that it leaves a person's saved match alone. */
async function watchMatch(page: Page) {
  await page.clock.install(); // runs normally until told to hurry
  await page.goto(url);
  await page.locator("#seed").fill("99"); await page.getByRole("button", { name: "Start match" }).click(); await fast(page); await ready(page); await page.locator(".pass").click(); await ready(page);
  const saved = () => page.evaluate(() => localStorage.getItem("cold-circuit/local")), mine = await saved();
  await page.getByRole("button", { name: "Leave or restart" }).click(); await page.locator("dialog.leave").getByRole("button", { name: /^Save and leave/ }).click();
  let api = 0; page.on("request", (r) => { if (r.url().includes("/api/")) api++; });
  await page.getByRole("radio", { name: "Spectator" }).check(); await page.locator("#seed").fill("31");
  check(await page.locator(".seats option[value=human]").count() === 0, "no seat for a person");
  await page.getByRole("button", { name: "Watch match" }).click();
  // The box takes exact values and keeps them between 1 and 5, so nothing is instant; the slider follows.
  await speed(page, "9"); check(await page.locator(".speed input[inputmode]").inputValue() === "5", "at most 5 seconds");
  await speed(page, "2.4"); check(await page.locator("#speed").inputValue() === "2.4", "the slider follows the box");
  await speed(page, "0"); check(await page.locator(".speed input[inputmode]").inputValue() === "1", "at least 1 second");
  const turns = () => page.locator(".log li:not(.mark)").count(), wait = (ms: number) => page.waitForTimeout(ms);
  await wait(500); const a = await turns(); await wait(3500); const b = await turns();
  check(b - a >= 3 && b - a <= 9, `three or four turns in 3.5 seconds at 1 second each, saw ${b - a} lines`);
  check(await page.locator(".turn rect").count() > 0, "the faction that plays glows");
  await page.getByRole("button", { name: "Pause", exact: true }).click(); await wait(400); const still = await page.locator(".match").textContent(); await wait(900);
  check(await page.locator(".match").textContent() === still, "a paused match stands still");
  const before = await turns(); await page.getByRole("button", { name: "Next turn" }).click(); await wait(300); check(await turns() > before || await page.locator(".match").textContent() !== still, "one turn at a time");
  await page.locator(".factions tbody tr").nth(2).click(); check(await page.locator(".info button.tech, .info .pass, .info .choice, .visiting").count() === 0, "a spectator can look but not act");
  await page.getByRole("button", { name: "Continue", exact: true }).click(); await page.locator("#speed").focus(); await page.keyboard.press("Home"); check(await page.locator(".speed input[inputmode]").inputValue() === "1", "the box follows the slider");
  await page.clock.runFor(200_000);
  await page.locator(".result").waitFor({ timeout: 40000 }); const title = await page.locator(".result h2").textContent();
  await page.getByRole("button", { name: "Watch the match again" }).click(); await speed(page, "2"); await page.getByRole("button", { name: "Skip to the end" }).click(); await page.locator(".result").waitFor({ timeout: 3000 });
  check(await page.locator(".result h2").textContent() === title, "the same match ends the same way");
  await page.locator(".result").getByRole("button", { name: "New match" }).click();
  check(await saved() === mine && await page.getByRole("button", { name: /Continue your match on/ }).count() === 1, "a person's saved match survives watching");
  check(api === 0, "watching never calls the server");
  return `spectator: speed, pause, single turns, skip, replay, "${title}"`;
}

/** The tutorial, done by following the arrow and the frames. `shots` keeps a picture of every lesson. */
async function tutorial(page: Page) {
  const shots = process.env.SHOTS;
  await page.goto(url);
  // A match in progress must survive the tutorial.
  await page.locator("#seed").fill("99"); await page.getByRole("button", { name: "Start match" }).click(); await fast(page); await ready(page); await page.locator(".pass").click(); await ready(page);
  const saved = () => page.evaluate(() => localStorage.getItem("cold-circuit/local")), mine = await saved();
  await page.getByRole("button", { name: "Leave or restart" }).click(); await page.locator("dialog.leave").getByRole("button", { name: /^Save and leave/ }).click();
  await page.getByRole("button", { name: "Play the tutorial" }).click(); await page.locator(".coach").waitFor();
  let astray = 0;
  const follow = async () => { const target = page.locator(".board .guide rect"); let box = (await target.boundingBox())!;
    // The page may still be scrolling to the arrow, or start to a moment later on a busy computer. Then the tile itself must be on top, not hidden behind a bar.
    for (let still = 0; still < 7; ) { await page.waitForTimeout(60); const now = (await target.boundingBox())!; still = Math.abs(now.y - box.y) + Math.abs(now.x - box.x) < 0.5 ? still + 1 : 0; box = now; }
    check(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest(".board") !== null, [box.x + box.width / 2, box.y + box.height / 2]), "the arrow's tile can be clicked");
    // On a busy computer the test tool's WebKit sometimes delivers a click far from where it was aimed, even outside the window. Only then is it repeated, and the result says so.
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    for (let tries = 0; ; tries++) {
      await page.evaluate(() => { const w = window as unknown as { got: { x: number; y: number; on: string } | null }; w.got = null; const hear = (e: MouseEvent) => { if (!e.isTrusted) return; const t = e.target as Element; w.got = { x: e.clientX, y: e.clientY, on: `${t.tagName}.${t.getAttribute("class")}` }; removeEventListener("click", hear, true); }; addEventListener("click", hear, true); });
      await page.mouse.click(x, y);
      const got = () => page.evaluate(() => (window as unknown as { got: { x: number; y: number; on: string } | null }).got); let g = await got();
      for (let i = 0; i < 10 && !g; i++) { await page.waitForTimeout(50); g = await got(); }
      if (g && Math.abs(g.x - x) < 3 && Math.abs(g.y - y) < 3) { check(/touch/.test(g.on), `a click on the arrow's tile reaches it, not ${g.on}`); return; }
      astray++; check(tries < 4, `a click aimed at ${Math.round(x)},${Math.round(y)} arrives there, not ${JSON.stringify(g)}`);
    } };
  /** Every lesson shows its arrow, whole and close to what it points at. */
  const arrows = async (l: Lesson) => {
    const want = pointersOf(l);
    if (!want.length) { check(await page.locator(".board .guide path").count() === 1, `${l.title}: arrow on the map`); return; }
    for (let still = "", n = 0; n < 7; ) { await page.waitForTimeout(60); const now = JSON.stringify(await page.locator(want[0].target).first().boundingBox()); n = now === still ? n + 1 : 0; still = now; }
    const found = await page.evaluate((targets) => [...document.querySelectorAll<SVGElement>(".pointer")].map((a, i) => {
      const r = a.getBoundingClientRect(), t = document.querySelector(targets[i])!.getBoundingClientRect(), c = document.querySelector(".coach")!.getBoundingClientRect(), away = Math.max(t.left - r.right, r.left - t.right, t.top - r.bottom, r.top - t.bottom);
      return { shown: a.style.visibility === "visible", inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, away: Math.round(away), hides: r.top < c.bottom && r.bottom > c.top };
    }), want.map((w) => w.target));
    check(found.length === want.length && found.every((f) => f.shown && f.inside && f.away >= 0 && f.away < 20 && (!f.hides || l.spot === "coach")), `${l.title}: arrow beside its target, found ${JSON.stringify(found)}`);
  };
  for (let i = 0; i < LESSONS.length - 1; i++) {
    const lesson = LESSONS[i];
    await page.locator(".coach h2", { hasText: lesson.title }).waitFor({ timeout: 8000 });
    if (shots) { await page.waitForTimeout(700); await page.screenshot({ path: `${shots}${String(i + 1).padStart(2, "0")}.png` }); }
    await arrows(lesson);
    if (i === 0 || i === 4) {
      // Anything but the lesson is refused with a reason and changes nothing.
      await page.locator(".pass").click(); await page.locator(".hint.alert", { hasText: i ? "asks for something else" : "press Next" }).waitFor();
      check(await page.locator(".coach h2").textContent() === lesson.title, "a wrong action does not advance the tutorial");
    }
    if (!lesson.want && !lesson.look) await page.locator(".coach").getByRole("button", { name: "Next", exact: true }).click();
    else if (lesson.look) { check(await page.locator(".turnbar.yours").count() === 1, "still the player's turn"); await page.locator(".factions tbody tr", { hasText: "Moss" }).click(); }
    else if (lesson.want!.t === "move" || lesson.want!.t === "attack") { await follow(); await page.locator(".robotpanel").waitFor(); await follow(); }
    else await page.locator(".info button.guide").click();
  }
  await page.locator(".coach h2", { hasText: LESSONS.at(-1)!.title }).waitFor(); await arrows(LESSONS.at(-1)!); if (shots) { await page.waitForTimeout(500); await page.screenshot({ path: `${shots}${LESSONS.length}.png` }); }
  check(await page.locator(".visiting").count() === 0, "back at the player's own pane");
  await page.getByRole("button", { name: "Keep playing this match" }).click(); check(await page.locator(".coach, .guide").count() === 0 && await page.locator(".pointer").count() === 0, "the tutorial is over");
  await fast(page, false); await speed(page, "1"); await page.locator(".pass").click(); await page.locator(".turnbar.rival", { hasText: /Moss's turn|Cobalt's turn/ }).waitFor(); await page.locator(".turnbar.yours", { hasText: "Your turn" }).waitFor({ timeout: 10000 }); await fast(page);
  await page.getByRole("button", { name: "Start over" }).click(); await page.locator(".coach h2", { hasText: LESSONS[0].title }).waitFor();
  await page.getByRole("button", { name: "Skip tutorial" }).click(); await page.locator(".pass").click(); await ready(page);
  await page.getByRole("button", { name: "Leave", exact: true }).click(); await page.getByRole("button", { name: /Continue your match on/ }).waitFor();
  check(await saved() === mine, "the tutorial leaves the saved match alone");
  return `tutorial: ${LESSONS.length} lessons, wrong actions refused, played on, started over, skipped${astray ? ` (the test tool misplaced ${astray} clicks, repeated)` : ""}`;
}

async function onlineMatch(page: Page) {
  const times: number[] = []; let map: GameMap | undefined, view: TurnView | undefined, drop = 0;
  page.on("response", async (r) => {
    if (!r.url().includes("/api/sessions")) return;
    const b = await r.json().catch(() => null);
    if (b?.map) map = b.map;
    if (b?.frames?.length || b?.view) view = b.frames?.at(-1)?.view ?? b.view;
    const t = r.request().timing(); if (r.request().method() === "POST" && t.responseStart > 0) times.push(t.responseStart);
  });
  // Twice, the request reaches the server but its answer is lost on the way back.
  await page.route("**/api/sessions/*/actions", async (route) => { if (++drop === 4 || drop === 9) { await route.fetch(); await route.abort(); } else await route.continue(); });
  await page.goto(url);
  await page.getByRole("radio", { name: "Online multiplayer" }).check();
  await page.getByRole("button", { name: "Open a lobby" }).click(); await page.getByRole("button", { name: "Start match" }).click();
  await fast(page);
  let n = 0;
  for (;;) {
    await ready(page);
    if (await page.locator(".result").count()) break;
    const s = { ...view!, map: map! } as GameState, turn = s.turn;
    await perform(page, s, aiAction(s, RELEASE, seeded(n), "engineer"));
    for (let i = 0; view!.turn === turn && i < 400; i++) await page.waitForTimeout(25);
    check(view!.turn > turn, "the server answered");
    if (++n === 7) { await ready(page); await page.reload(); await page.getByRole("button", { name: /Continue your online match/ }).click(); await fast(page); }
  }
  const text = await page.locator(".result").textContent();
  check(/added it to the records/.test(text!), "the server verified the match");
  await page.locator(".result").getByRole("button", { name: "New match" }).click();
  await page.getByRole("radio", { name: "Online multiplayer" }).check();
  await page.getByText(/verified online match(es)? against AI/).waitFor();
  times.sort((a, b) => a - b);
  return `online: ${n} actions, 2 lost answers recovered, answer after ${Math.round(times[times.length >> 1])} ms (median) and ${Math.round(times.at(-1)!)} ms (slowest), "${await page.locator(".records p").textContent()}"`;
}

/** Follows what the server tells one page, and makes it ask for news without pause instead of every two seconds. */
async function listener(page: Page) {
  const heard: { map?: GameMap; view?: TurnView; me?: number; over: boolean } = { over: false };
  page.on("response", async (r) => {
    if (!r.url().includes("/api/sessions")) return;
    const b = await r.json().catch(() => null); if (!b) return;
    if (b.map) heard.map = b.map;
    if (b.me !== undefined) heard.me = b.me;
    const v = b.frames?.at(-1)?.view ?? b.view; if (v && v.turn >= (heard.view?.turn ?? 0)) heard.view = v;
    if (b.status === "finished") heard.over = true;
  });
  // On the live site, POLL=500 keeps within the rate limit.
  await page.addInitScript((ms) => setInterval(() => document.dispatchEvent(new Event("visibilitychange")), ms), Number(process.env.POLL ?? 60));
  return heard;
}
const lobbyOf = async (page: Page, factions: number) => {
  await page.goto(url); await page.getByRole("radio", { name: "Online multiplayer" }).check(); await page.getByRole("radio", { name: String(factions), exact: true }).check();
  await page.getByRole("button", { name: "Open a lobby" }).click(); return (await page.locator(".lobby .code b").textContent())!;
};
/** Two people and an AI faction, from the lobby to the end: code, settings, a reload, a lost answer, the result. */
async function friendsMatch(page: Page) {
  const guest = await (await page.context().browser()!.newContext({ viewport: { width: 1280, height: 800 } })).newPage(), pages = [page, guest], heard = [await listener(page), await listener(guest)];
  const code = await lobbyOf(page, 4); check(/^[2-9A-Z]{4}-[2-9A-Z]{4}$/.test(code), `a code to share, not ${code}`);
  check(await page.locator(".lobby .seats .open").count() === 3, "three open seats with four factions");
  await page.getByRole("radio", { name: "3", exact: true }).click(); await page.waitForFunction(() => document.querySelectorAll(".lobby .seats .open").length === 2);
  await guest.goto(url); await guest.getByRole("radio", { name: "Online multiplayer" }).check();
  await guest.locator("#code").fill("0000-1111"); check(await guest.getByRole("button", { name: "Join lobby" }).isDisabled(), "an impossible code");
  await guest.locator("#code").fill("abcd-2345"); await guest.getByRole("button", { name: "Join lobby" }).click(); await guest.locator(".trouble", { hasText: "No lobby has this code" }).waitFor();
  await guest.locator("#code").fill(` ${code.toLowerCase()} `); await guest.locator("#code").press("Enter"); await guest.locator(".lobby").waitFor();
  await page.locator(".lobby .seats .friend", { hasText: "Cobalt" }).waitFor();
  check(await guest.getByRole("button", { name: "Start match" }).count() === 0 && await guest.getByRole("radio", { name: "Shards" }).isDisabled(), "only the host decides");
  await page.getByRole("radio", { name: "Shards" }).click(); await guest.waitForFunction(() => /Shards/.test(document.querySelector("figcaption")!.textContent!));
  await guest.reload(); await guest.getByRole("button", { name: "Return to your lobby" }).click(); await guest.locator(".lobby .seats", { hasText: "Cobalt" }).waitFor();
  await page.getByRole("button", { name: "Start match" }).click();
  await Promise.all(pages.map(async (p) => { await fast(p); }));
  check(heard[0].me === 0 && heard[1].me === 1, "each plays their own faction");
  let n = 0, dropped = false;
  await guest.route("**/api/sessions/*/actions", async (route) => { if (!dropped && n > 8) { dropped = true; await route.fetch(); await route.abort(); } else await route.continue(); });
  while (!heard[0].over) {
    const s = { ...heard[0].view!, map: heard[0].map! } as GameState, me = active(s), p = pages[me], other = pages[1 - me];
    await p.locator(".info:not(.off)").waitFor({ timeout: 20000 });
    if (n < 6) { await other.locator(".turnbar.rival", { hasText: `${me ? "Cobalt" : "Rust"}'s turn` }).waitFor({ timeout: 20000 }); check(await other.locator(".info.off").count() === 1 && await other.locator(".handoff").count() === 0, "the other waits"); await other.locator(".pass").click({ force: true }); }
    await perform(p, s, aiAction(s, { ...RELEASE, factions: 3 }, seeded(n), me ? "warlord" : "engineer"));
    for (let i = 0; !heard.every((h) => h.view!.turn > s.turn) && i < 800; i++) await page.waitForTimeout(25);
    check(heard.every((h) => h.view!.turn > s.turn), `both heard of turn ${s.turn}`);
    if (++n === 7) { await guest.reload(); await guest.getByRole("button", { name: /Continue your online match/ }).click(); await fast(guest); }
  }
  for (const p of pages) { await p.locator(".result").waitFor({ timeout: 20000 }); check(/stay private/.test((await p.locator(".result").textContent())!), "the result stays private"); }
  const ends = await Promise.all(pages.map((p) => p.locator(".result h2").textContent()));
  check(dropped, "a lost answer was tried"); await guest.context().close();
  return `friends: ${n} actions by two people in their own browsers, "${ends[0]}" / "${ends[1]}"`;
}
/** Three people by link; one closes the page and comes back. The server's patience is set by PATIENCE seconds in tests. */
async function awayMatch(page: Page) {
  const patience = Number(process.env.PATIENCE ?? 60), room = await Promise.all([1, 2].map(() => page.context().browser()!.newContext({ viewport: { width: 1280, height: 800 } })));
  const [a, b] = await Promise.all(room.map((r) => r.newPage())), pages = [page, a, b], heard = await Promise.all(pages.map(listener)), code = await lobbyOf(page, 4);
  for (const p of [a, b]) { await p.goto(`${new URL("/", url).href}#join=${code.replace("-", "")}`); await p.locator(".lobby").waitFor(); check(!p.url().includes("join"), "the code leaves the address bar"); }
  await page.waitForFunction(() => document.querySelectorAll(".lobby .seats .friend").length === 2);
  await page.getByRole("button", { name: "Start match" }).click(); await Promise.all(pages.map((p) => fast(p)));
  const stateOf = () => { const h = heard.reduce((x, y) => (y.view!.turn > x.view!.turn ? y : x)); return { ...h.view!, map: h.map! } as GameState; };
  await b.close(); const left = Date.now(); let stood = 0, waited = 0;
  while (stood < 2 && Date.now() - left < (3 * patience + 60) * 1000) {
    const s = stateOf(), me = active(s);
    if (me === 2) { const t = Date.now(); while (stateOf().turn === s.turn) { await page.waitForTimeout(100); check(Date.now() - t < (patience + 15) * 1000, "an AI takes over"); } waited ||= Date.now() - left; stood++; continue; }
    await pages[me].locator(".info:not(.off)").waitFor({ timeout: 20000 }); await pages[me].locator(".pass").click();
    for (let i = 0; stateOf().turn === s.turn && i < 400; i++) await page.waitForTimeout(25);
  }
  check(stood === 2, "the AI played twice for the friend who left");
  const back = await room[1].newPage(); heard[2] = await listener(back); pages[2] = back; await back.goto(url); await back.getByRole("button", { name: /Continue your online match/ }).click(); await fast(back);
  for (let i = 0; i < 12; i++) { const s = stateOf(), me = active(s); if (me === 2) { await back.locator(".info:not(.off)").waitFor({ timeout: 20000 }); await back.locator(".pass").click(); break; } await pages[me].locator(".info:not(.off)").waitFor({ timeout: 20000 }); await pages[me].locator(".pass").click(); for (let k = 0; stateOf().turn === s.turn && k < 400; k++) await page.waitForTimeout(25); }
  await back.locator(".log", { hasText: "Moss passes" }).waitFor({ timeout: 10000 });
  await Promise.all(room.map((r) => r.close()));
  return `away: a friend closed the page, an AI took over after ${Math.round(waited / 1000)} s, and the friend came back and played`;
}

if (import.meta.main) {
  check(CURRENT === RELEASE.version, "current rules");
  let bad = false;
  await Promise.all((names.length ? names : ["chrome"]).map(async (name, i) => {
    const browser = await LAUNCH[name](), errors: string[] = [];
    const run = async (job: (p: Page) => Promise<string>) => {
      const context = await browser.newContext({ viewport: { width: Number(process.env.W ?? 1440), height: Number(process.env.H ?? 900) } }), page = await context.newPage();
      page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
      try { console.log(`${name}: ${await job(page)}`); } catch (e) { bad = true; console.log(`${name}: FAILED ${e instanceof Error ? e.message : e}`); await page.screenshot({ path: `.playwright-mcp/failed-${name}.png` }).catch(() => {}); }
      await context.close();
    };
    const jobs: Record<string, (p: Page) => Promise<string>> = { solo: (p) => localMatch(p, "Solo", String(4242 + i), 4), multiplayer: (p) => localMatch(p, "Local multiplayer", String(777 + i), 3), online: onlineMatch, friends: friendsMatch, away: awayMatch, controls, watch: watchMatch, tutorial };
    await Promise.all(Object.entries(jobs).filter(([k]) => !only || only.includes(k)).map(([, job]) => run(job)));
    if (errors.length) { bad = true; console.log(`${name}: page errors: ${[...new Set(errors)].slice(0, 5).join(" | ")}`); }
    await browser.close();
  }));
  process.exitCode = bad ? 1 : 0;
}
