import assert from "node:assert/strict";
import { test } from "node:test";
import { RELEASE, TECH_IDS } from "../engine/config.ts";
import { attackRange, damageTo, IllegalAction, legalActions, mobility, reachable, validate, type GameEvent } from "../engine/rules.ts";
import { type Action, type GameState, active, upkeep } from "../engine/state.ts";
import { apply, at, calm, cfg, put, scene } from "./helpers.ts";

const C = cfg({ events: calm });
const OPEN = ["0.......1", ".........", ".........", ".........", "2........"];
const bot = (s: GameState, id: number) => s.robots.find((r) => r.id === id)!;
const run = (s: GameState, a: Action, c = C) => apply(s, c, a);
/** Everyone passes until `n` cycles have ended. */
function cycles(s: GameState, n: number, c = C): { state: GameState; events: GameEvent[] } {
  const events: GameEvent[] = [];
  let left = n, r = s.round, k = s.cycle;
  while (left > 0 && !s.result) {
    const out = apply(s, c, { t: "pass" });
    s = out.state; events.push(...out.events);
    if (s.round !== r || s.cycle !== k || s.result) { left--; r = s.round; k = s.cycle; }
  }
  return { state: s, events };
}

test("movement: mobility bounds the path and costs one fuel", () => {
  const s = scene(OPEN, C), u = put(s, C, 0, "raider", 0, 1);
  assert.equal(validate(s, C, { t: "move", unit: u, to: at(s, 4, 1) }), null);
  assert.match(validate(s, C, { t: "move", unit: u, to: at(s, 5, 1) })!, /reach/);
  const { state, events } = run(s, { t: "move", unit: u, to: at(s, 4, 1) });
  assert.equal(bot(state, u).pos, at(s, 4, 1));
  assert.equal(state.factions[0].fuel, 39);
  const mv = events[0] as Extract<GameEvent, { k: "move" }>;
  assert.equal(mv.path.length, 5);
  assert.equal(bot(s, u).pos, at(s, 0, 1), "input state is untouched");
});

test("occupancy: friendly robots, enemy robots and structures all block paths and stopping", () => {
  for (const owner of [0, 1]) {
    const s = scene(["0......", "^^^^^^^", ".......", "1.....2"], C);
    const u = put(s, C, 0, "raider", 1, 0);
    put(s, C, owner, "bulwark", 3, 0);
    assert.equal(reachable(s, C, bot(s, u))[at(s, 2, 0)], 1);
    assert.equal(reachable(s, C, bot(s, u))[at(s, 3, 0)], -1, "cannot stop on it");
    assert.equal(reachable(s, C, bot(s, u))[at(s, 4, 0)], -1, "cannot pass through a corridor blocker");
  }
  const s = scene(["0......", "^^^^^^^", ".......", "1.....2"], C), u = put(s, C, 0, "raider", 1, 0);
  s.sites.push({ id: 99, owner: 0, kind: "factory", pos: at(s, 2, 0), hp: 25, order: null });
  assert.ok(reachable(s, C, bot(s, u)).every((d, p) => p === bot(s, u).pos || d === -1), "own factory and HQ seal the corridor");
  assert.equal(legalActions(s, C).some((a) => a.t === "move"), false);
});

test("movement: detours around mountains, water, void and blockers count real steps", () => {
  const s = scene(["0.. ..1", ".^. .~.", "...^...", "2......"], C), u = put(s, C, 0, "raider", 2, 0);
  const d = reachable(s, C, bot(s, u), 99);
  for (const [x, y] of [[3, 0], [1, 1], [3, 1], [5, 1], [3, 2]]) assert.equal(d[at(s, x, y)], -1);
  assert.equal(d[at(s, 4, 0)], 8, "down, around and back up");
  put(s, C, 1, "raider", 3, 3);
  assert.equal(reachable(s, C, bot(s, u), 99)[at(s, 4, 0)], -1, "one blocker in the neck closes the route");
});

test("attack: Manhattan range, no line of sight, deterministic falloff", () => {
  const s = scene(OPEN, C), m = put(s, C, 0, "mortar", 2, 2);
  const near = put(s, C, 1, "raider", 3, 2);
  assert.match(validate(s, C, { t: "attack", unit: m, target: bot(s, near).pos })!, /range/);
  for (const [x, dmg] of [[4, 6], [5, 6], [6, 5], [7, 4]]) {
    bot(s, near).pos = at(s, x, 2);
    assert.equal(validate(s, C, { t: "attack", unit: m, target: at(s, x, 2) }), null);
    assert.equal(damageTo(s, C, bot(s, m), bot(s, near)), dmg);
  }
  bot(s, near).pos = at(s, 8, 2);
  assert.match(validate(s, C, { t: "attack", unit: m, target: at(s, 8, 2) })!, /range/);
  bot(s, near).pos = at(s, 4, 4);
  assert.equal(damageTo(s, C, bot(s, m), bot(s, near)), 5, "diagonal offsets add up: distance 4");
});

test("damage: shield, plating and rounds stack as specified, robots only, minimum 1", () => {
  const s = scene(OPEN, C), r = put(s, C, 0, "raider", 4, 2), v = put(s, C, 1, "raider", 5, 2);
  const dmg = () => damageTo(s, C, bot(s, r), bot(s, v));
  assert.equal(dmg(), 5);
  put(s, C, 1, "bulwark", 6, 2);
  assert.equal(dmg(), 3);
  put(s, C, 1, "bulwark", 5, 1);
  assert.equal(dmg(), 3, "shields do not stack");
  s.factions[1].techs = ["plating"];
  assert.equal(dmg(), 2);
  s.factions[0].techs = ["rounds"];
  assert.equal(dmg(), 3);
  const h = put(s, C, 0, "harvester", 5, 3);
  s.factions[0].techs = [];
  assert.equal(damageTo(s, C, bot(s, h), bot(s, v)), 1, "2 − 2 − 1 is raised to 1");
  const hq = s.sites.find((x) => x.owner === 1)!;
  put(s, C, 1, "bulwark", 7, 0);
  assert.equal(damageTo(s, C, bot(s, r), hq, at(s, 8, 1)), 5, "structures are not shielded or plated");
});

test("attacks need fuel, reject friends and empty tiles, and remove the dead", () => {
  const s = scene(OPEN, C), r = put(s, C, 0, "raider", 4, 2), v = put(s, C, 1, "harvester", 5, 2), f = put(s, C, 0, "raider", 3, 2);
  assert.match(validate(s, C, { t: "attack", unit: r, target: bot(s, f).pos })!, /yours/);
  assert.match(validate(s, C, { t: "attack", unit: r, target: at(s, 4, 3) })!, /Nothing/);
  s.factions[0].fuel = 0;
  assert.match(validate(s, C, { t: "attack", unit: r, target: bot(s, v).pos })!, /fuel/);
  s.factions[0].fuel = 9;
  bot(s, v).hp = 5;
  const { state } = run(s, { t: "attack", unit: r, target: bot(s, v).pos });
  assert.equal(bot(state, v), undefined);
  assert.equal(state.factions[0].fuel, 8);
});

test("invalid actions throw and change nothing", () => {
  const s = scene(OPEN, C), foe = put(s, C, 1, "raider", 5, 2), before = JSON.stringify(s);
  const bad: unknown[] = [
    { t: "move", unit: foe, to: 3 }, { t: "move", unit: 999, to: 3 }, { t: "attack", unit: foe, target: 0 }, { t: "boost", unit: foe },
    { t: "build", site: 2, robot: "raider" }, { t: "build", site: 1, robot: "mortar" }, { t: "build", site: 1, robot: "titan" },
    { t: "research", tech: "lasers" }, { t: "dismantle", site: 1 }, { t: "nuke" }, {}, null,
  ];
  for (const a of bad) assert.throws(() => apply(s, C, a as Action), IllegalAction, JSON.stringify(a));
  assert.equal(JSON.stringify(s), before);
});

test("extraction: once per cycle, never beyond the deposit, then the tile is ordinary ground", () => {
  const s = scene(["0f......1", ".........", "2........"], C, { fuel: 10 }), h = put(s, C, 0, "harvester", 1, 0);
  const one = cycles(s, 1).state;
  assert.equal(one.remaining[0], 6);
  assert.equal(one.factions[0].fuel, 40 + 3 + 4 - 2);
  const three = cycles(s, 3);
  assert.equal(three.state.remaining[0], 0);
  assert.equal(three.state.factions[0].fuel, 40 + 9 + 10 - 6, "last cycle yields only the 2 that were left");
  assert.equal(three.events.filter((e) => e.k === "depleted").length, 1);
  assert.match(validate(three.state, C, { t: "boost", unit: h })!, /deposit/);
  assert.equal(cycles(three.state, 1).state.factions[0].fuel, three.state.factions[0].fuel + 3 - 2);
});

test("boost: adds 2 once, fuel only, no stacking, lost by moving", () => {
  const s = scene(["0f.s....1", ".........", "2........"], C), h = put(s, C, 0, "harvester", 1, 0);
  const boosted = run(s, { t: "boost", unit: h }).state;
  assert.equal(bot(boosted, h).boosted, true);
  const same = structuredClone(boosted); same.slot = 0;
  assert.match(validate(same, C, { t: "boost", unit: h })!, /Already/);
  let done = run(boosted, { t: "pass" }).state; done = run(done, { t: "pass" }).state;
  assert.equal(done.remaining[0], 54);
  assert.equal(bot(done, h).boosted, false);
  const moved = run(same, { t: "move", unit: h, to: at(s, 2, 0) }).state;
  assert.equal(bot(moved, h).boosted, false);
  bot(s, h).pos = at(s, 3, 0);
  assert.match(validate(s, C, { t: "boost", unit: h })!, /fuel deposit/);
});

test("resources are conserved: deposits only lose what factions gain", () => {
  const s = scene(["0f.s....1", "f........", "2........"], C, { fuel: 7, scrap: 9 });
  put(s, C, 0, "harvester", 1, 0); put(s, C, 0, "harvester", 3, 0); put(s, C, 2, "harvester", 0, 1);
  const { state, events } = cycles(s, 4);
  const income = (k: "fuel" | "scrap") => events.reduce((n, e) => n + (e.k === "economy" ? e[k] - C.passive[k] : 0), 0);
  const drained = (k: "fuel" | "scrap") => s.map.deposits.reduce((n, d, i) => n + (d.kind === k ? s.remaining[i] - state.remaining[i] : 0), 0);
  assert.equal(income("fuel"), drained("fuel"));
  assert.equal(income("scrap"), drained("scrap"));
  assert.ok(state.remaining.every((v) => v >= 0));
});

test("upkeep: robots, escalation, night, cold snap, burners and the floor", () => {
  const s = scene(OPEN, C);
  assert.equal(upkeep(s, C, 0), 1);
  put(s, C, 0, "raider", 1, 1); put(s, C, 0, "raider", 2, 1);
  assert.equal(upkeep(s, C, 0), 3);
  s.round = 2; assert.equal(upkeep(s, C, 0), 4, "night, one completed round");
  s.round = 3; assert.equal(upkeep(s, C, 0), 4, "two completed rounds");
  s.round = 6; assert.equal(upkeep(s, C, 0), 6, "five completed rounds and night");
  s.event = "coldsnap"; assert.equal(upkeep(s, C, 0), 8);
  s.factions[0].techs = ["burners"]; assert.equal(upkeep(s, C, 0), 7);
  s.round = 1; s.event = "clear"; s.robots = []; assert.equal(upkeep(s, C, 0), 1, "never below 1");
});

test("starvation: counts up, pays down by one, pauses production, and allows recovery", () => {
  const c = cfg({ events: calm, passive: { fuel: 0, scrap: 0 } });
  const s = scene(["0.f.....1", ".........", "2........"], c), h = put(s, c, 0, "harvester", 1, 0);
  s.factions[0].fuel = 0; s.factions[1].fuel = s.factions[2].fuel = 500;
  s.sites[0].order = { type: "raider", left: 2 };
  let t = cycles(s, 3, c).state;
  assert.equal(t.factions[0].starvation, 3);
  assert.equal(t.sites[0].order!.left, 2, "production paused");
  assert.equal(validate(t, c, { t: "move", unit: h, to: at(s, 2, 0) }), null, "one free step at zero fuel");
  assert.match(validate(t, c, { t: "move", unit: h, to: at(s, 3, 0) })!, /reach/);
  t = run(t, { t: "move", unit: h, to: at(s, 2, 0) }, c).state;
  assert.equal(t.factions[0].fuel, 0, "the step was free");
  t = cycles(t, 1, c).state;
  assert.equal(t.factions[0].starvation, 2, "extraction paid the bill; the counter falls by one, not to zero");
  assert.equal(t.sites[0].order!.left, 1);
  assert.equal(t.factions[0].alive, true);
});

test("starvation: elimination at five, no loot, entities removed, survivors play on", () => {
  const c = cfg({ events: calm, passive: { fuel: 0, scrap: 0 } }), s = scene(OPEN, c);
  put(s, c, 0, "raider", 1, 1); s.factions[0].fuel = 0;
  s.factions[1].fuel = s.factions[2].fuel = 500;
  assert.equal(cycles(s, 4, c).state.factions[0].alive, true);
  const { state, events } = cycles(s, 5, c);
  assert.equal(state.factions[0].out!.cause, "starved");
  assert.equal(state.robots.length + state.sites.filter((x) => x.owner === 0).length, 0);
  assert.equal(state.factions[1].scrap, 40);
  assert.equal(state.result, null);
  assert.equal(active(state), 1, "the dead are skipped");
  assert.ok(events.some((e) => e.k === "eliminated" && e.cause === "starved" && e.fuel === 0));
});

test("starvation: when every survivor starves together the match is a stalemate", () => {
  const c = cfg({ events: calm, passive: { fuel: 0, scrap: 0 } }), s = scene(OPEN, c);
  for (const f of s.factions) f.fuel = 0;
  assert.deepEqual(cycles(s, 5, c).state.result, { kind: "stalemate", reason: "all starved" });
  s.factions[2].fuel = 500;
  assert.deepEqual(cycles(s, 5, c).state.result, { kind: "victory", winner: 2 });
});

test("production: pays up front, counts the ordering cycle, spawns north-east-south-west", () => {
  const s = scene(["...", ".0.", "...", "1.2"], C);
  const o = run(s, { t: "build", site: s.sites[0].id, robot: "raider" });
  assert.equal(o.state.factions[0].scrap, 15);
  let t = run(o.state, { t: "pass" }).state;
  t = run(t, { t: "pass" }).state;
  assert.equal(t.sites[0].order!.left, 1);
  assert.match(validate(t, C, { t: "build", site: s.sites[0].id, robot: "harvester" })!, /busy/);
  const done = cycles(t, 1);
  assert.equal(done.state.sites[0].order, null);
  assert.equal(done.state.robots[0].pos, at(s, 1, 0), "north first");
  assert.ok(done.events.some((e) => e.k === "spawn"));
});

test("production: a blocked site waits, keeps its cap slot, and spawns when a tile frees up", () => {
  const s = scene(["^.^", "^0.", "^^^", "1.2"], C);
  const a = put(s, C, 0, "raider", 1, 0), b = put(s, C, 1, "raider", 2, 1);
  s.sites[0].order = { type: "raider", left: 1 };
  const blocked = cycles(s, 2);
  assert.equal(blocked.events.filter((e) => e.k === "spawnBlocked").length, 2);
  assert.equal(blocked.state.sites[0].order!.left, 0);
  blocked.state.robots = blocked.state.robots.filter((r) => r.id !== b);
  const free = cycles(blocked.state, 1).state;
  assert.equal(free.robots.find((r) => r.owner === 0 && r.id !== a)!.pos, at(s, 2, 1));
});

test("robot cap counts orders in progress, and losing a factory frees its slot", () => {
  const c = cfg({ events: calm, robotCap: 2 }), s = scene(OPEN, c);
  s.factions[0].scrap = 500;
  put(s, c, 0, "raider", 1, 1);
  s.sites.push({ id: 50, owner: 0, kind: "factory", pos: at(s, 3, 3), hp: 5, order: { type: "raider", left: 2 } });
  assert.match(validate(s, c, { t: "build", site: s.sites[0].id, robot: "raider" })!, /limit/);
  const gone = run(s, { t: "dismantle", site: 50 }, c).state;
  assert.equal(gone.factions[0].scrap, 525);
  gone.slot = 0;
  assert.equal(validate(gone, c, { t: "build", site: s.sites[0].id, robot: "raider" }), null);
  const e = put(s, c, 1, "raider", 3, 2); s.slot = 1;
  const razed = run(s, { t: "attack", unit: e, target: at(s, 3, 3) }, c).state;
  assert.equal(razed.sites.some((x) => x.id === 50), false);
  razed.slot = 0;
  assert.equal(validate(razed, c, { t: "build", site: s.sites[0].id, robot: "raider" }), null);
});

test("factories: Harvester only, adjacent, free, off live deposits, within the cap", () => {
  const s = scene(["0.f.....1", "..^......", "2........"], C), h = put(s, C, 0, "harvester", 1, 0), r = put(s, C, 0, "raider", 5, 1);
  assert.match(validate(s, C, { t: "construct", unit: h, at: at(s, 1, 1) })!, /Needs 50/);
  s.factions[0].scrap = 200;
  assert.match(validate(s, C, { t: "construct", unit: r, at: at(s, 5, 2) })!, /Harvester/);
  assert.match(validate(s, C, { t: "construct", unit: h, at: at(s, 2, 0) })!, /deposit/);
  assert.match(validate(s, C, { t: "construct", unit: h, at: at(s, 0, 0) })!, /occupied/);
  assert.match(validate(s, C, { t: "construct", unit: h, at: at(s, 3, 0) })!, /beside/);
  const built = run(s, { t: "construct", unit: h, at: at(s, 1, 1) }).state;
  assert.equal(built.factions[0].scrap, 150);
  built.slot = 0;
  const fac = built.sites.at(-1)!;
  assert.equal(validate(built, C, { t: "build", site: fac.id, robot: "raider" }), null);
  built.sites.push({ ...fac, id: 98, pos: at(s, 7, 2) });
  bot(built, h).pos = at(s, 3, 2);
  assert.match(validate(built, C, { t: "construct", unit: h, at: at(s, 4, 2) })!, /limit/);
});

test("recycling: one action, half the price back, lower upkeep, own robots only, can be switched off", () => {
  const s = scene(OPEN, C), r = put(s, C, 0, "raider", 1, 1), foe = put(s, C, 1, "raider", 5, 2);
  assert.match(validate(s, C, { t: "recycle", unit: foe })!, /Not your/);
  const t = run(s, { t: "recycle", unit: r }).state;
  assert.equal(bot(t, r), undefined);
  assert.equal(t.factions[0].scrap, 40 + 12);
  assert.equal(upkeep(t, C, 0), upkeep(s, C, 0) - 1);
  assert.match(validate(s, { ...C, recycleRefund: null }, { t: "recycle", unit: r })!, /cannot/);
});

test("research: instant, once each, unlocks the Mortar and changes stats", () => {
  const s = scene(OPEN, C), r = put(s, C, 0, "raider", 1, 1);
  s.factions[0].scrap = 500;
  assert.match(validate(s, C, { t: "build", site: s.sites[0].id, robot: "mortar" })!, /Ballistics/);
  let t = s;
  for (const tech of TECH_IDS.filter((x) => C.techs[x])) { t = run(t, { t: "research", tech }).state; t.slot = 0; assert.match(validate(t, C, { t: "research", tech })!, /Already/); }
  assert.equal(validate(t, C, { t: "build", site: s.sites[0].id, robot: "mortar" }), null);
  assert.equal(mobility(t, C, bot(t, r)), 5);
  t.event = "blizzard";
  assert.equal(mobility(t, C, bot(t, r)), 4);
  const m = put(t, C, 0, "mortar", 4, 2), v = put(t, C, 1, "raider", 4, 4);
  bot(t, v).pos = at(t, 8, 1);
  assert.match(validate(t, C, { t: "attack", unit: m, target: at(t, 8, 1) })!, /range/, "blizzard cuts Mortar range to 4");
});

test("HQ destruction: loot rounds down, entities go, and play continues mid-cycle", () => {
  const s = scene(OPEN, C), r = put(s, C, 0, "raider", 7, 0);
  put(s, C, 1, "raider", 8, 2);
  const hq = s.sites.find((x) => x.owner === 1)!;
  hq.hp = 5; hq.order = { type: "raider", left: 2 };
  s.factions[1].fuel = 21; s.factions[1].scrap = 7;
  const { state, events } = run(s, { t: "attack", unit: r, target: hq.pos });
  assert.equal(state.factions[1].alive, false);
  assert.equal(state.factions[0].fuel, 40 - 1 + 10);
  assert.equal(state.factions[0].scrap, 40 + 3);
  assert.equal(state.robots.some((x) => x.owner === 1) || state.sites.some((x) => x.owner === 1), false);
  assert.equal(active(state), 2, "the dead faction's turn is skipped");
  assert.equal(state.cycle, 0);
  assert.ok(!events.some((e) => e.k === "economy"));
  assert.equal(run(state, { t: "pass" }).state.cycle, 1, "the cycle closes after the last survivor");
});

test("HQ destruction by the second-to-last faction closes the cycle when the victim was last", () => {
  const s = scene(OPEN, C), r = put(s, C, 1, "raider", 0, 3);
  s.sites.find((x) => x.owner === 2)!.hp = 1; s.slot = 1;
  const { state, events } = run(s, { t: "attack", unit: r, target: at(s, 0, 4) });
  assert.equal(state.cycle, 1);
  assert.equal(active(state), 0);
  assert.equal(events.filter((e) => e.k === "economy").length, 2);
});

test("last survivor wins at once, without another cycle end", () => {
  const s = scene(OPEN, C), r = put(s, C, 0, "raider", 7, 0);
  s.factions[2].alive = false; s.sites = s.sites.filter((x) => x.owner !== 2);
  s.sites.find((x) => x.owner === 1)!.hp = 1;
  const { state, events } = run(s, { t: "attack", unit: r, target: at(s, 8, 0) });
  assert.deepEqual(state.result, { kind: "victory", winner: 0 });
  assert.ok(!events.some((e) => e.k === "economy"));
  assert.deepEqual(legalActions(state, C), []);
  assert.throws(() => apply(state, C, { t: "pass" }), IllegalAction);
});

test("rounds: five cycles each, day and night alternate, round limit is a stalemate after passive effects", () => {
  const c = cfg({ events: calm, maxRounds: 3, passive: { fuel: 50, scrap: 2 } }), s = scene(OPEN, c);
  assert.equal(cycles(s, 4, c).state.round, 1);
  const two = cycles(s, 5, c);
  assert.equal(two.state.round, 2);
  assert.ok(two.events.some((e) => e.k === "round" && e.night));
  const end = cycles(s, 15, c);
  assert.deepEqual(end.state.result, { kind: "stalemate", reason: "round limit" });
  assert.equal(end.events.filter((e) => e.k === "round").length, 2, "no event is drawn for a round that is not played");
  assert.equal(end.state.factions[0].scrap, 40 + 15 * 2, "the final cycle still paid out");
});

test("events: seeded, reproducible, and more likely at night", () => {
  const c = cfg({ maxRounds: 4001, passive: { fuel: 9e6, scrap: 0 }, cyclesPerRound: 1 });
  let s = scene(["0.1.2"], c);
  const seen = { day: 0, night: 0 };
  const first: string[] = [];
  while (!s.result) {
    const o = apply(s, c, { t: "pass" }); s = o.state;
    for (const e of o.events) if (e.k === "round") { if (e.event !== "clear") seen[e.night ? "night" : "day"]++; if (first.length < 50) first.push(e.event); }
  }
  assert.ok(Math.abs(seen.day / 2000 - 0.25) < 0.04, `day ${seen.day}`);
  assert.ok(Math.abs(seen.night / 2000 - 0.55) < 0.04, `night ${seen.night}`);
  let again = scene(["0.1.2"], c); const second: string[] = [];
  while (second.length < 50) { const o = apply(again, c, { t: "pass" }); again = o.state; for (const e of o.events) if (e.k === "round") second.push(e.event); }
  assert.deepEqual(second, first);
});

test("the state carries no source of randomness", () => {
  assert.deepEqual(Object.keys(scene(OPEN, C)).sort(), ["cycle", "event", "factions", "map", "nextId", "order", "remaining", "result", "robots", "round", "sites", "slot", "turn"]);
});

// ---------------------------------------------------------------- rules added in cc-4

const R = { ...structuredClone(RELEASE), events: calm };

test("raiders side by side: 1 more damage each, once, only raiders, only one's own", () => {
  const s = scene(OPEN, R), a = put(s, R, 0, "raider", 3, 1), foe = put(s, R, 1, "bulwark", 4, 1), hit = () => damageTo(s, R, bot(s, a), bot(s, foe));
  bot(s, foe).type = "raider";
  assert.equal(R.robots.raider.hp, 15);
  assert.equal(hit(), 5, "alone, and a rival's raider beside it does not count");
  const h = put(s, R, 0, "harvester", 3, 0); assert.equal(hit(), 5, "a Harvester does not help");
  const b = put(s, R, 0, "raider", 3, 2); assert.equal(hit(), 6);
  assert.equal(damageTo(s, R, bot(s, b), bot(s, foe)), 6, "it works both ways");
  bot(s, h).type = "raider"; assert.equal(hit(), 6, "a third raider adds nothing");
  s.factions[0].techs = ["pack"]; assert.equal(hit(), 7);
  bot(s, h).type = "harvester"; bot(s, b).pos = at(s, 2, 2); assert.equal(hit(), 5, "diagonal is not beside");
  assert.equal(damageTo(s, C, bot(s, a), bot(s, foe)), 5, "older rules have no bonus");
});

test("destroying a robot in an attack pays a quarter of its price, rounded down; hitting it does not", () => {
  for (const [type, pay] of [["harvester", 5], ["raider", 6], ["mortar", 10], ["bulwark", 8]] as const) {
    const s = scene(OPEN, R), a = put(s, R, 0, "raider", 3, 1), foe = put(s, R, 1, type, 4, 1), had = s.factions[0].scrap;
    bot(s, foe).hp = R.robots[type].hp;
    const hit = run(s, { t: "attack", unit: a, target: at(s, 4, 1) }, R); assert.equal(hit.state.factions[0].scrap, had, type);
    bot(s, foe).hp = 1;
    const kill = run(s, { t: "attack", unit: a, target: at(s, 4, 1) }, R), e = kill.events.find((x) => x.k === "attack")!;
    assert.equal(kill.state.factions[0].scrap, had + pay, type);
    assert.ok(e.k === "attack" && e.salvage === pay && e.destroyed);
    assert.equal(run(s, { t: "attack", unit: a, target: at(s, 4, 1) }, C).state.factions[0].scrap, had, "older rules pay nothing");
  }
});

test("the five new technologies do what they say", () => {
  const s = scene(OPEN, R), m = put(s, R, 0, "mortar", 1, 1), r = put(s, R, 0, "raider", 6, 1), foe = put(s, R, 1, "raider", 7, 1), hq = s.sites.find((x) => x.owner === 1)!, me = s.factions[0];
  assert.deepEqual(attackRange(s, R, bot(s, m)), [2, 5]);
  me.techs = ["longrange"]; assert.deepEqual(attackRange(s, R, bot(s, m)), [2, 6]);
  s.event = "blizzard"; assert.deepEqual(attackRange(s, R, bot(s, m)), [2, 5]); assert.equal(mobility(s, R, bot(s, r)), 3);
  me.techs = ["longrange", "winter"]; assert.deepEqual(attackRange(s, R, bot(s, m)), [2, 6]); assert.equal(mobility(s, R, bot(s, r)), 4);
  s.event = "coldsnap"; const cold = upkeep(s, R, 0); s.event = "clear"; assert.equal(cold, upkeep(s, R, 0));
  s.event = "coldsnap"; me.techs = []; assert.equal(upkeep(s, R, 0), cold + 2); s.event = "clear";
  const open = damageTo(s, R, bot(s, r), hq); s.factions[1].techs = ["walls"];
  assert.equal(damageTo(s, R, bot(s, r), hq), open - 1); assert.equal(damageTo(s, R, bot(s, r), bot(s, foe)), 5, "walls protect no robots");
  s.factions[1].techs = ["plating"]; assert.equal(damageTo(s, R, bot(s, r), hq), open, "plating protects no structures");
  const site = s.sites.find((x) => x.owner === 0)!.id; me.scrap = 100;
  const left = () => run(s, { t: "build", site, robot: "raider" }, R).state.sites.find((x) => x.id === site)!.order!.left;
  assert.equal(left(), 2); me.techs = ["assembly"]; assert.equal(left(), 1);
});
