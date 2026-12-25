import assert from "node:assert/strict";
import { test } from "node:test";
import { keyed } from "../cloud/keyed.ts";
import { RELEASE } from "../engine/config.ts";
import { MAP_NAMES } from "../engine/maps.ts";
import { seeded } from "../engine/rng.ts";
import { legalActions } from "../engine/rules.ts";
import { type Action, active } from "../engine/state.ts";
import { parseAction, sameAction } from "../match/action.ts";
import { localSession } from "../match/local.ts";
import { parseReplay } from "../match/replay.ts";
import { aiAction } from "../match/match.ts";
import { CURRENT, type Seat, type SessionError, audit, isOver, open, rebuild, rulesFor, step } from "../match/session.ts";
import { playThrough, record } from "./helpers.ts";

const SOLO: Seat[] = ["warlord", "human", "tycoon", "engineer"];
const key = (n: number) => new Uint8Array(32).fill(n);

test("parseAction accepts every action in any field order and always gives the same text", () => {
  const all: Action[] = [
    { t: "move", unit: 3, to: 9 }, { t: "attack", unit: 3, target: 0 }, { t: "boost", unit: 3 }, { t: "recycle", unit: 3 }, { t: "build", site: 1, robot: "mortar" },
    { t: "construct", unit: 3, at: 7 }, { t: "dismantle", site: 5 }, { t: "research", tech: "drills" }, { t: "pass" },
  ];
  for (const a of all) {
    const shuffled = Object.fromEntries(Object.entries(a).reverse()), parsed = parseAction(shuffled);
    assert.equal(JSON.stringify(parsed), JSON.stringify(a));
    assert.ok(sameAction(parsed as Action, a));
  }
});

test("parseAction refuses unknown, missing, extra and malformed fields", () => {
  const bad: unknown[] = [
    null, 1, "pass", [], {}, { t: 1 }, { t: "fly" }, { t: "__proto__" }, { t: "constructor" }, { t: "pass", note: "text" }, { t: "move", unit: 3 }, { t: "move", unit: 3, to: 9, via: 4 },
    { t: "move", unit: 3, target: 9 }, { t: "move", unit: "3", to: 9 }, { t: "move", unit: 3.5, to: 9 }, { t: "move", unit: 3, to: -1 }, { t: "move", unit: 0, to: 1 }, { t: "move", unit: 1e9, to: 1 },
    { t: "move", unit: NaN, to: 1 }, { t: "build", site: 1, robot: "tank" }, { t: "build", site: 1, robot: ["raider"] }, { t: "research", tech: "toString" }, { t: "research", tech: null },
  ];
  for (const b of bad) assert.equal(typeof parseAction(b), "string", JSON.stringify(b));
});

test("every action the rules offer passes the parser unchanged", () => {
  let { table } = open({ v: CURRENT, map: "shards", seats: SOLO }, seeded(8));
  const kinds = new Set<string>();
  while (!isOver(table)) {
    const legal = legalActions(table.state, RELEASE);
    for (const a of legal) { kinds.add(a.t); assert.deepEqual(parseAction(JSON.parse(JSON.stringify(a))), a); }
    // Build a factory as soon as possible, so that dismantling is offered too.
    table = step(table, legal.find((a) => a.t === "construct") ?? aiAction(table.state, RELEASE, seeded(8), "tycoon"), seeded(8)).table;
  }
  assert.deepEqual([...kinds].sort(), ["attack", "boost", "build", "construct", "dismantle", "move", "pass", "recycle", "research"]);
});

test("keyed randomness: repeatable per key, separate per label, evenly spread", () => {
  const c = keyed(key(1)), first = (...l: (string | number)[]) => c.rand(...l)();
  assert.equal(first("ai", 4, 2), keyed(key(1)).rand("ai", 4, 2)());
  assert.notEqual(first("ai", 4, 2), keyed(key(2)).rand("ai", 4, 2)());
  const labels: (string | number)[][] = [["ai", 1, 23], ["ai", 12, 3], ["ai", 123], ["ai", "1", 23], ["ai|1", 23], ["order"], ["weather", 2], ["weather", 3], ["map", "basin", 15, 4, 0]];
  assert.equal(new Set(labels.map((l) => first(...l))).size, labels.length, "labels never collide");
  const r = c.rand("spread"), bins = Array(10).fill(0);
  for (let i = 0; i < 20000; i++) { const u = r(); assert.ok(u >= 0 && u < 1); bins[Math.floor(u * 10)]++; }
  assert.ok(bins.every((n) => Math.abs(n - 2000) < 200), bins.join());
  assert.throws(() => keyed(new Uint8Array(16)), /32 bytes/);
});

test("keyed weather keeps the published odds, and each round has its own draw", () => {
  const { day, night } = RELEASE.events, n = 4000, count = { day: [0, 0], night: [0, 0] };
  for (let k = 0; k < n; k++) {
    const k32 = new Uint8Array(32); new DataView(k32.buffer).setUint32(0, k);
    const c = keyed(k32);
    for (const [name, round, odds] of [["day", 3, day], ["night", 4, night]] as const) {
      const u = c.weather(round);
      if (u < odds.blizzard) count[name][0]++; else if (u < odds.blizzard + odds.coldsnap) count[name][1]++;
    }
  }
  for (const [name, odds] of [["day", day], ["night", night]] as const) {
    assert.ok(Math.abs(count[name][0] / n - odds.blizzard) < 0.03, `${name} blizzard ${count[name][0] / n}`);
    assert.ok(Math.abs(count[name][1] / n - odds.coldsnap) < 0.03, `${name} cold snap ${count[name][1] / n}`);
  }
  assert.equal(new Set([2, 3, 4, 5].map((r) => keyed(key(7)).weather(r))).size, 4);
});

test("keyed matches play to the end on every map and pass their audit; another key does not", () => {
  MAP_NAMES.forEach((map, i) => {
    const table = playThrough({ v: CURRENT, map, seats: SOLO }, keyed(key(i + 1)), "engineer"), wire = JSON.parse(JSON.stringify(table));
    const good = audit(wire, keyed(key(i + 1)));
    assert.equal(good.ok, true);
    assert.ok(["victory", "defeat", "stalemate"].includes(good.report.seats[1].outcome));
    wire.state.factions[1].fuel += 1;
    assert.equal(audit(wire, keyed(key(i + 1))).ok, false, "a changed state is caught");
  });
  const table = playThrough({ v: CURRENT, map: "basin", seats: SOLO }, keyed(key(1)));
  let passes = false;
  try { passes = audit(table, keyed(key(9))).ok; } catch { /* the choices may not even be legal in the other match */ }
  assert.equal(passes, false);
});

test("local multiplayer: play stops at every human, whoever they are, and goes on when one is out", () => {
  for (const seats of [["human", "human", "warlord", "engineer"], ["human", "tycoon", "human"], ["human", "human", "human", "human"]] as Seat[][]) {
    const chance = seeded(41), setup = { v: CURRENT, map: "crossing" as const, seats }, turns = seats.map(() => 0), after = { oneOut: 0 };
    let { table } = open(setup, chance);
    while (!isOver(table)) {
      const me = active(table.state);
      assert.equal(seats[me], "human", "only humans are asked");
      turns[me]++;
      if (seats.some((s, f) => s === "human" && !table.state.factions[f].alive)) after.oneOut++;
      table = step(table, aiAction(table.state, rulesFor(setup), chance, me === 0 ? "random" : "engineer"), chance).table;
    }
    assert.ok(seats.every((s, f) => (s === "human") === turns[f] > 0));
    assert.ok(after.oneOut > 0, "the match went on after a human fell");
    assert.equal(turns.reduce((a, b) => a + b), table.actions.length);
    const again = audit(table, chance);
    assert.equal(again.ok, true);
    assert.equal(again.report.seats.length, seats.length);
  }
});

test("human and AI factions are offered exactly the same actions", () => {
  const cast = (seats: Seat[]) => ({ v: CURRENT, map: "basin" as const, seats }), chance = seeded(6);
  const a = playThrough(cast(["human", "human", "human", "human"]), chance, "engineer"), b = playThrough(cast(["human", "engineer", "engineer", "engineer"]), chance, "engineer");
  assert.equal(JSON.stringify(a.state), JSON.stringify(b.state), "who sits in a seat changes nothing about the rules");
});

test("local sessions refuse illegal actions without changing, and resume from their replay", async () => {
  const start = { format: 2 as const, v: CURRENT, seed: 77, map: "caldera" as const, seats: SOLO, actions: [] };
  const live = localSession(start), before = JSON.stringify(live.now());
  await assert.rejects(live.act({ t: "move", unit: 9999, to: 3 }), (e: SessionError) => e.kind === "refused" && /Not your robot/.test(e.message));
  assert.equal(JSON.stringify(live.now()), before);
  for (let i = 0; i < 12; i++) {
    const { view } = live.now();
    await live.act(aiAction({ ...view, map: live.map }, RELEASE, seeded(77), "engineer"));
  }
  const saved = JSON.parse(JSON.stringify(live.replay())), back = localSession(saved);
  assert.equal(JSON.stringify(back.now()), JSON.stringify(live.now()));
  assert.equal(back.now().rev, 12);
  assert.ok(back.opening.length >= 12, "the whole history can be watched again");
});

test("the report counts what happened and never contains a score", () => {
  const { replay, end } = record(500, "basin", 1), { frames } = rebuild({ v: replay.v, map: replay.map, seats: replay.seats }, replay.actions, seeded(500));
  const events = frames.flatMap((f) => f.events), table = { setup: { v: replay.v, map: replay.map, seats: replay.seats }, state: end, actions: replay.actions };
  const { report } = audit(table, seeded(500)), all = (k: "robotsBuilt" | "damage" | "robotsDestroyed" | "recycled" | "factoriesBuilt") => report.seats.reduce((n, s) => n + s[k], 0);
  assert.equal(all("robotsBuilt"), events.filter((e) => e.k === "spawn").length);
  assert.equal(all("damage"), events.reduce((n, e) => n + (e.k === "attack" ? e.damage : 0), 0));
  assert.equal(all("recycled"), events.filter((e) => e.k === "recycle").length);
  assert.equal(report.seats.reduce((n, s) => n + s.fuelExtracted + s.scrapExtracted, 0), end.map.deposits.reduce((n, d, i) => n + d.amount - end.remaining[i], 0), "every unit extracted came from a deposit");
  assert.equal(report.course.length, end.round + 1);
  assert.doesNotMatch(JSON.stringify(report), /score/i);
});

test("a match without people runs to its result, repeats exactly, and is reported", () => {
  const start = { format: 2 as const, v: CURRENT, seed: 5, map: "basin" as const, seats: ["warlord", "tycoon", "engineer"] as Seat[], actions: [] };
  const a = localSession(start), b = localSession(start), now = a.now();
  assert.ok(now.over && now.view.result, "it plays on until somebody wins or nobody can");
  assert.ok(a.opening.length > 50 && a.start!.turn === 0);
  assert.deepEqual(b.opening, a.opening);
  assert.ok(now.report!.seats.every((s) => s.outcome !== "undecided"));
  assert.equal(a.now().report, now.report, "the report is made once");
  assert.equal(typeof parseReplay(start), "string", "it is never stored as somebody's match");
});

test("matches begun under older rules still play by them", () => {
  for (const [v, rounds] of [["cc-2", 15], ["cc-3", 15], ["cc-4", 25]] as const) {
    const setup = { v, map: "shards" as const, seats: SOLO }, table = playThrough(setup, seeded(9));
    assert.equal(rulesFor(setup).maxRounds, rounds);
    assert.equal(audit(table, seeded(9)).ok, true);
    assert.equal(typeof parseReplay({ format: 2, seed: 9, ...setup, actions: table.actions }), "object");
  }
});
