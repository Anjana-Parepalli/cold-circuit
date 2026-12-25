import assert from "node:assert/strict";
import { test } from "node:test";
import { seeded } from "../engine/rng.ts";
import { CC2, RELEASE } from "../engine/config.ts";
import { type Job, type Row, STATS, assertCoverage, difference, estimate, median, play, quantile, share, summarise, winRate } from "../experiments/metrics.ts";
import { PLANS } from "../experiments/plans.ts";
import { jobsFor } from "../experiments/run.ts";

const rand = () => seeded(3).rand("test");
const row = (p: Partial<Row> = {}): Row => ({
  map: "basin", seed: 1, turn: 0, seats: ["turtle", "warlord", "tycoon", "engineer"], result: "victory", winner: 0, winnerPolicy: "turtle", winnerOrder: 0, rounds: 10, firstAttack: 2, firstOut: 5,
  outs: [], home: 0, field: 0, mix: { pass: 1 }, built: {}, factories: 0, factoriesLost: 0, techs: 0, learned: {}, robotsLost: 0, fleet: { n: 10, robots: 30, max: 4, atCap: 0 }, shortfalls: 0, recoveries: 0, fuelByRound: [], turns: 1, ...p,
});

test("medians and quantiles are the textbook ones, and no data is null", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 10]), 2.5);
  assert.equal(quantile([0, 10], 0.1), 1);
  assert.equal(median([]), null);
  assert.equal(share(0, 0), null);
  assert.equal(share(0, 4), 0);
});

test("an empty set of rows gives no data everywhere, not zeros", () => {
  const s = summarise([], RELEASE);
  assert.equal(s.matches, 0);
  for (const k of Object.keys(STATS) as (keyof typeof STATS)[]) assert.equal(s[k], null, k);
  assert.equal(s.fuelByRound.length, RELEASE.maxRounds - 1);
  assert.ok(s.fuelByRound.every((x) => x.n === 0 && x.mean === null));
});

test("no eliminations is not zero percent, and matches without an attack do not pull the median down", () => {
  assert.equal(STATS.hqSharePct([row()]), null);
  assert.equal(STATS.hqSharePct([row({ outs: [{ f: 1, policy: "x", cause: "starved", round: 3, by: null }] })]), 0);
  const rows = [row({ firstAttack: null }), row({ firstAttack: null }), row({ firstAttack: 3 }), row({ firstAttack: 5 })];
  assert.equal(STATS.firstAttackMedian(rows), 4);
  assert.equal(STATS.noAttackPct(rows), 50);
});

test("win rates say whether stalemates count", () => {
  const draw = { winner: null, winnerPolicy: null, winnerOrder: null, result: "round limit" }, rows = [row(), row(draw), row(draw), row({ winner: 1, winnerPolicy: "warlord" })];
  assert.equal(winRate("turtle", "decided")(rows), 50);
  assert.equal(winRate("turtle", "all")(rows), 25);
  assert.equal(winRate("turtle", "decided")([row(draw)]), null, "all stalemates");
  assert.equal(winRate("turtle", "all")([row(draw)]), 0);
  assert.equal(winRate("engineer", "all")([row({ seats: ["engineer", "engineer", "tycoon", "warlord"], winnerPolicy: "engineer" })]), 50, "per seat played");
});

test("time at the robot cap is weighted by faction-cycles, not by match", () => {
  assert.equal(STATS.atCapPct([row({ fleet: { n: 10, robots: 80, max: 8, atCap: 10 } }), row({ fleet: { n: 90, robots: 90, max: 2, atCap: 0 } })]), 10);
});

test("intervals resample whole seeds", () => {
  const four = (seed: number, win: boolean) => [0, 1, 2, 3].map((turn) => row({ seed, turn, winnerPolicy: win ? "turtle" : "warlord" }));
  const rows = Array.from({ length: 20 }, (_, s) => four(s, s % 2 === 0)).flat(), e = estimate(rows, winRate("turtle", "decided"), rand());
  assert.equal(e.value, 50);
  assert.equal(e.seeds, 20);
  // Treating the 80 rows as independent would give about ±11; the 20 seeds give about ±22.
  assert.ok(e.low! < 34 && e.high! > 66, `${e.low} to ${e.high}`);
  const one = estimate(four(1, true), winRate("turtle", "decided"), rand());
  assert.deepEqual([one.value, one.low, one.high], [100, null, null], "one seed has no interval");
});

test("paired differences need the same matches in both arms and vanish for equal arms", () => {
  const a = [1, 2, 3].map((seed) => row({ seed, rounds: 8 + seed })), d = difference(a, a, STATS.meanRounds, rand());
  assert.deepEqual([d.value, d.low, d.high], [0, 0, 0]);
  const up = difference(a, a.map((r) => ({ ...r, rounds: r.rounds + 2 })), STATS.meanRounds, rand());
  assert.deepEqual([up.value, up.low, up.high], [2, 2, 2]);
  assert.throws(() => difference(a, a.slice(1), STATS.meanRounds, rand()), /different matches/);
  assert.throws(() => difference(a, a.map((r) => ({ ...r, map: "shards" })), STATS.meanRounds, rand()), /different matches/);
});

test("coverage check catches missing, repeated and unexpected matches", () => {
  const jobs: Job[] = [0, 1, 2].map((seed) => ({ cell: 0, map: "basin", seed, turn: 0 }));
  assertCoverage(jobs, jobs.toReversed());
  assert.throws(() => assertCoverage(jobs, jobs.slice(1)), /1 missing/);
  assert.throws(() => assertCoverage(jobs, [...jobs, jobs[0]]), /1 repeated/);
  assert.throws(() => assertCoverage(jobs, [...jobs, { ...jobs[0], seed: 9 }]), /1 unexpected/);
  assert.throws(() => assertCoverage([...jobs, jobs[0]], jobs), /twice/);
});

test("X5 plays the same matches in every arm, every seed on every map, and changes only the factory limit", () => {
  const cells = PLANS["x5-factories"](), jobs = jobsFor(cells), of = (c: number) => jobs.filter((j) => j.cell === c).map(({ cell: _c, ...j }) => JSON.stringify(j)).join();
  assert.equal(jobs.length, 4 * 50 * 4 * 4);
  assert.ok([1, 2, 3].every((c) => of(c) === of(0)));
  for (const [on, off] of [[0, 1], [2, 3]]) assert.deepEqual({ ...cells[off].cfg, factory: { ...cells[off].cfg.factory, cap: 2 } }, cells[on].cfg);
  assert.deepEqual(cells[0].cfg, CC2);
});

test("switching factories off removes them for everyone", () => {
  const cfg = { ...RELEASE, factory: { ...RELEASE.factory, cap: 0 } };
  for (let seed = 1; seed <= 6; seed++) { const r = play(cfg, seeded(seed), { cell: 0, map: "basin", seed, turn: 0 }, ["random", "random", "random", "random"]); assert.equal(r.factories, 0); assert.equal(r.mix.construct, undefined); }
});
