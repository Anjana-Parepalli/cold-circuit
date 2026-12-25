/**
 * Plays whole matches in real browsers, only through clicks and keys: `node tests/browser/play.ts <url> [browser...]`.
 * `ONLY=solo,hotseat,online,controls` limits it. A finished online match enters the statistics of the server it was played on.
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

async function localMatch(page: Page, mode: "Solo" | "Hot seat", seed: string, factions: number) {
  await page.goto(url);
  await page.getByRole("radio", { name: mode }).check();
  await page.getByRole("radio", { name: String(factions), exact: true }).check();
  await page.locator("#seed").fill(seed);
  await page.getByRole("button", { name: "Start match" }).click();
  await page.locator(".tools select").selectOption("Instant");
  const used = new Set<string>(); let n = 0, handoffs = 0, reloaded = false, api = 0;
  page.on("request", (r) => { if (r.url().includes("/api/")) api++; });
  for (;;) {
    await ready(page);
    if (await page.locator(".result").count()) break;
    if (await page.locator(".handoff").count()) { handoffs++; await page.getByRole("button", { name: "Start turn" }).click(); continue; }
    const before = await local(page), s = before.table.state;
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
      check((await local(page)).actions.length === n, "a reload keeps the match"); await page.locator(".tools select").selectOption("Instant");
    }
  }
  const end = await local(page), title = await page.locator(".result h2").textContent();
  check(isOver(end.table) && reloaded, "the match is over");
  check(api === 0, "a match on this device never calls the server");
  check((mode === "Hot seat") === (handoffs > 0), "people are asked to pass the device only in hot seat");
  await page.getByRole("button", { name: "Watch the match again" }).click(); await page.locator(".result").waitFor({ timeout: 20000 });
  await page.locator(".result").getByRole("button", { name: "New match" }).click();
  check(await page.getByRole("button", { name: /Continue your match on/ }).count() === 0, "a finished match is not offered again");
  return `${mode.toLowerCase()}, ${factions} factions: ${n} actions (${[...used].join(", ")}), ${handoffs} handoffs, "${title}"`;
}

/** Keyboard play, repeated input, skipping, an unreachable server and an expired match. */
async function controls(page: Page) {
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
  // Input while rivals play is ignored, and Skip ends the animation at once.
  await page.getByRole("button", { name: "Pass this turn" }).click({ force: true });
  check(await count() === 1, "input during rival turns is ignored");
  const t = Date.now(); await page.getByRole("button", { name: "Skip" }).click(); await ready(page);
  check(Date.now() - t < 400, "Skip is immediate");
  await page.getByRole("button", { name: "Pass this turn" }).dblclick();
  check(await count() === 2, "a double click passes once");
  // Looking at rivals: by turn order, by clicking a structure, and back.
  await ready(page);
  const info = page.locator(".info"), foe = s.sites.find((x) => x.owner !== me)!;
  await page.locator(".factions tbody tr", { hasText: "Warlord" }).click();
  check(/Warlord/.test((await info.textContent())!) && await info.locator("button.tech, .pass, .choice").count() === 0, "a rival's pane shows facts and offers no actions");
  await info.getByRole("button", { name: /^Back to/ }).click(); await info.locator(".pass").waitFor();
  await tile(page, foe.pos).click(); await info.locator(".visiting").waitFor(); await page.keyboard.press("Escape"); await info.locator(".pass").waitFor();
  // The advanced technology is locked and says why.
  await info.getByRole("button", { name: /^Ballistics II/ }).click({ force: true }); await page.locator(".hint.alert", { hasText: "Needs Ballistics I first" }).waitFor();
  check(await count() === 2 && await page.locator(".odds li").count() === 3, "odds are shown and nothing was spent");
  const leave = async (name: RegExp) => { await page.getByRole("button", { name: "Leave or restart" }).click(); await page.locator("dialog.leave").getByRole("button", { name }).click(); };
  await leave(/^Keep playing/); check(await count() === 2, "keep playing changes nothing");
  await leave(/^Restart/); await ready(page);
  const fresh = await local(page); check(fresh.actions.length === 0 && fresh.seed === 4242, "restart returns to the first turn of the same match");
  await leave(/^Save and leave/); await page.getByRole("button", { name: /Continue your match on/ }).click(); await ready(page);
  await leave(/^Abandon/); await page.getByRole("button", { name: "Start match" }).waitFor();
  check(await page.evaluate(() => localStorage.getItem("cold-circuit/local")) === null && await page.getByRole("button", { name: /Continue your match on/ }).count() === 0, "an abandoned match is gone");


  await page.getByRole("radio", { name: "Online" }).check();
  await page.getByRole("button", { name: "Start match" }).click();
  await page.locator(".tools select").selectOption("Instant", { timeout: 20000 }); await ready(page);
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
  return "controls: keyboard, repeated input, skip, rival panes, locked technology, restart, save, abandon, unreachable server, expired match";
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
  await page.getByRole("radio", { name: "Online" }).check();
  await page.getByRole("button", { name: "Start match" }).click();
  await page.locator(".tools select").selectOption("Instant", { timeout: 20000 });
  let n = 0;
  for (;;) {
    await ready(page);
    if (await page.locator(".result").count()) break;
    const s = { ...view!, map: map! } as GameState, turn = s.turn;
    await perform(page, s, aiAction(s, RELEASE, seeded(n), "engineer"));
    for (let i = 0; view!.turn === turn && i < 400; i++) await page.waitForTimeout(25);
    check(view!.turn > turn, "the server answered");
    if (++n === 7) { await ready(page); await page.reload(); await page.getByRole("button", { name: /Continue your online match/ }).click(); await page.locator(".tools select").selectOption("Instant"); }
  }
  const text = await page.locator(".result").textContent();
  check(/added it to the records/.test(text!), "the server verified the match");
  await page.locator(".result").getByRole("button", { name: "New match" }).click();
  await page.getByRole("radio", { name: "Online" }).check();
  await page.getByText(/verified online match/).waitFor();
  times.sort((a, b) => a - b);
  return `online: ${n} actions, 2 lost answers recovered, answer after ${Math.round(times[times.length >> 1])} ms (median) and ${Math.round(times.at(-1)!)} ms (slowest), "${await page.locator(".records p").textContent()}"`;
}

if (import.meta.main) {
  check(CURRENT === RELEASE.version, "current rules");
  let bad = false;
  await Promise.all((names.length ? names : ["chrome"]).map(async (name, i) => {
    const browser = await LAUNCH[name](), errors: string[] = [];
    const run = async (job: (p: Page) => Promise<string>) => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } }), page = await context.newPage();
      page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
      try { console.log(`${name}: ${await job(page)}`); } catch (e) { bad = true; console.log(`${name}: FAILED ${e instanceof Error ? e.message : e}`); await page.screenshot({ path: `.playwright-mcp/failed-${name}.png` }).catch(() => {}); }
      await context.close();
    };
    const jobs: Record<string, (p: Page) => Promise<string>> = { solo: (p) => localMatch(p, "Solo", String(4242 + i), 4), hotseat: (p) => localMatch(p, "Hot seat", String(777 + i), 3), online: onlineMatch, controls };
    await Promise.all(Object.entries(jobs).filter(([k]) => !only || only.includes(k)).map(([, job]) => run(job)));
    if (errors.length) { bad = true; console.log(`${name}: page errors: ${[...new Set(errors)].slice(0, 5).join(" | ")}`); }
    await browser.close();
  }));
  process.exitCode = bad ? 1 : 0;
}
