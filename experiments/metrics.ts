/** What the experiments measure, and how certain it is. Pure functions, tested on made-up rows. */
import type { PolicyName } from "../ai/policy.ts";
import { type Config, ROBOT_TYPES, TECH_IDS } from "../engine/config.ts";
import { type MapName } from "../engine/maps.ts";
import { type Chance } from "../engine/rng.ts";
import { fleetSize, pending } from "../engine/state.ts";
import { autoplay } from "../match/match.ts";

export interface Job { cell: number; map: MapName; seed: number; turn: number }
export interface Row {
  map: string; seed: number; turn: number; seats: PolicyName[]; result: string; winner: number | null; winnerPolicy: string | null; winnerOrder: number | null; rounds: number;
  /** Round of the first attack or elimination; null when there was none. */
  firstAttack: number | null; firstOut: number | null;
  outs: { f: number; policy: string; cause: string; round: number; by: number | null }[];
  home: number; field: number; mix: Record<string, number>; built: Record<string, number>; factories: number; factoriesLost: number; techs: number;
  /** Times each technology was researched, and robots destroyed in attacks. */
  learned: Record<string, number>; robotsLost: number;
  /** Counted at the end of every cycle, for every faction still alive: how many counts, robots, the largest fleet, and counts at the cap including orders. */
  fleet: { n: number; robots: number; max: number; atCap: number };
  shortfalls: number; recoveries: number; fuelByRound: number[]; turns: number;
}

export function play(cfg: Config, chance: Chance, job: Job, seats: PolicyName[]): Row {
  const r: Row = { map: job.map, seed: job.seed, turn: job.turn, seats, result: "", winner: null, winnerPolicy: null, winnerOrder: null, rounds: 0, firstAttack: null, firstOut: null, outs: [], home: 0, field: 0,
    mix: {}, built: {}, factories: 0, factoriesLost: 0, techs: 0, learned: {}, robotsLost: 0, fleet: { n: 0, robots: 0, max: 0, atCap: 0 }, shortfalls: 0, recoveries: 0, fuelByRound: [], turns: 0 };
  let before: number[] | null = null;
  const starving = new Set<number>();
  const end = autoplay({ cfg, chance, map: job.map }, seats, (s, events, a) => {
    r.turns++;
    r.mix[a.t] = (r.mix[a.t] ?? 0) + 1;
    before ??= s.map.deposits.map((d) => d.amount);
    s.map.deposits.forEach((d, i) => { const used = before![i] - s.remaining[i]; if (used) { if (d.home === null) r.field += used; else r.home += used; } });
    before = s.remaining;
    let cycleEnded = false;
    for (const e of events) {
      if (e.k === "attack") { r.firstAttack ??= s.round; if (e.destroyed && e.target === "factory") r.factoriesLost++; if (e.destroyed && e.target !== "factory" && e.target !== "hq") r.robotsLost++; }
      if (e.k === "spawn") r.built[e.robot] = (r.built[e.robot] ?? 0) + 1;
      if (e.k === "construct") r.factories++;
      if (e.k === "research") { r.techs++; r.learned[e.tech] = (r.learned[e.tech] ?? 0) + 1; }
      if (e.k === "eliminated") { const o = s.factions[e.f].out!; r.firstOut ??= o.round; starving.delete(e.f); r.outs.push({ f: e.f, policy: seats[e.f], cause: e.cause, round: o.round, by: e.by }); }
      if (e.k === "economy") {
        cycleEnded = true;
        if (!e.paid) { r.shortfalls++; starving.add(e.f); } else if (e.starvation === 0 && starving.delete(e.f)) r.recoveries++;
      }
      if (e.k === "round") { const live = s.factions.filter((f) => f.alive); r.fuelByRound.push(Math.round(live.reduce((n, f) => n + f.fuel, 0) / live.length)); }
    }
    if (cycleEnded) for (const f of s.factions) {
      if (!f.alive) continue;
      const n = fleetSize(s, f.id);
      r.fleet.n++; r.fleet.robots += n; r.fleet.max = Math.max(r.fleet.max, n);
      if (n + pending(s, f.id) >= cfg.robotCap) r.fleet.atCap++;
    }
  });
  r.rounds = end.round;
  r.result = end.result!.kind === "victory" ? "victory" : end.result!.reason;
  if (end.result!.kind === "victory") { r.winner = end.result!.winner; r.winnerPolicy = seats[r.winner]; r.winnerOrder = end.order.indexOf(r.winner); }
  return r;
}

// ---------------------------------------------------------------- statistics. "null" always means "no data", never zero.

const round = (v: number, places = 1) => +v.toFixed(places);
export const share = (part: number, whole: number): number | null => (whole ? (100 * part) / whole : null);
export function quantile(v: number[], q: number): number | null {
  if (!v.length) return null;
  const a = v.slice().sort((x, y) => x - y), at = (a.length - 1) * q, lo = Math.floor(at);
  return a[lo] + (a[Math.min(lo + 1, a.length - 1)] - a[lo]) * (at - lo);
}
export const median = (v: number[]): number | null => quantile(v, 0.5);
export const mean = (v: number[]): number | null => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);

export type Statistic = (rows: Row[]) => number | null;
export interface Estimate { value: number | null; low: number | null; high: number | null; seeds: number; n: number }

/** Matches sharing a seed are related, so whole seeds are resampled. Percentile interval, 95%. */
function resample<T>(groups: T[], stat: (picked: T[]) => number | null, draws: number, rand: () => number): [number | null, number | null] {
  const out: number[] = [];
  if (groups.length > 1) for (let b = 0; b < draws; b++) {
    const v = stat(groups.map(() => groups[Math.floor(rand() * groups.length)]));
    if (v !== null) out.push(v);
  }
  return [quantile(out, 0.025), quantile(out, 0.975)];
}
const bySeed = (rows: Row[]): Map<number, Row[]> => { const m = new Map<number, Row[]>(); for (const r of rows) m.set(r.seed, [...(m.get(r.seed) ?? []), r]); return m; };
const tidy = (value: number | null, [low, high]: [number | null, number | null], seeds: number, n: number): Estimate =>
  ({ value: value === null ? null : round(value, 2), low: low === null ? null : round(low, 2), high: high === null ? null : round(high, 2), seeds, n });

export function estimate(rows: Row[], stat: Statistic, rand: () => number, draws = 2000): Estimate {
  const groups = [...bySeed(rows).values()];
  return tidy(stat(rows), resample(groups, (g) => stat(g.flat()), draws, rand), groups.length, rows.length);
}
/** B minus A on the same seeds. Refuses arms that do not hold the same matches. */
export function difference(a: Row[], b: Row[], stat: Statistic, rand: () => number, draws = 2000): Estimate {
  const id = (r: Row) => `${r.map}|${r.seed}|${r.turn}`;
  if (a.length !== b.length || a.map(id).sort().join() !== b.map(id).sort().join()) throw new Error("The two arms hold different matches");
  const A = bySeed(a), B = bySeed(b), pairs = [...A.keys()].map((s) => [A.get(s)!, B.get(s)!] as const);
  const gap = (x: Row[], y: Row[]) => { const p = stat(x), q = stat(y); return p === null || q === null ? null : q - p; };
  return tidy(gap(a, b), resample(pairs, (g) => gap(g.flatMap((p) => p[0]), g.flatMap((p) => p[1])), draws, rand), pairs.length, a.length);
}

const outs = (rows: Row[]) => rows.flatMap((r) => r.outs), sum = (rows: Row[], f: (r: Row) => number) => rows.reduce((n, r) => n + f(r), 0);
export const STATS = {
  medianRounds: (rows) => median(rows.map((r) => r.rounds)),
  meanRounds: (rows) => mean(rows.map((r) => r.rounds)),
  hqSharePct: (rows) => share(outs(rows).filter((o) => o.cause === "hq").length, outs(rows).length),
  stalematePct: (rows) => share(rows.filter((r) => r.winner === null).length, rows.length),
  roundLimitPct: (rows) => share(rows.filter((r) => r.result === "round limit").length, rows.length),
  firstOutBeforeRound4Pct: (rows) => share(rows.filter((r) => r.firstOut !== null && r.firstOut < 4).length, rows.length),
  firstAttackMedian: (rows) => median(rows.flatMap((r) => (r.firstAttack === null ? [] : [r.firstAttack]))),
  noAttackPct: (rows) => share(rows.filter((r) => r.firstAttack === null).length, rows.length),
  fieldSharePct: (rows) => share(sum(rows, (r) => r.field), sum(rows, (r) => r.field + r.home)),
  extractedPerMatch: (rows) => mean(rows.map((r) => r.field + r.home)),
  robotsPerFaction: (rows) => { const n = sum(rows, (r) => r.fleet.n); return n ? sum(rows, (r) => r.fleet.robots) / n : null; },
  atCapPct: (rows) => share(sum(rows, (r) => r.fleet.atCap), sum(rows, (r) => r.fleet.n)),
  shortfallsPerMatch: (rows) => mean(rows.map((r) => r.shortfalls)),
  recoveriesPerMatch: (rows) => mean(rows.map((r) => r.recoveries)),
  factoriesPerMatch: (rows) => mean(rows.map((r) => r.factories)),
  matchesWithFactoryPct: (rows) => share(rows.filter((r) => r.factories > 0).length, rows.length),
  robotsLostPerMatch: (rows) => mean(rows.map((r) => r.robotsLost)),
  techsPerMatch: (rows) => mean(rows.map((r) => r.techs)),
  robotsBuiltPerMatch: (rows) => mean(rows.map((r) => ROBOT_TYPES.reduce((n, t) => n + (r.built[t] ?? 0), 0))),
} satisfies Record<string, Statistic>;

/** Wins per seat played by a policy: a fair share is 100 / seats. "Of all" counts stalemates as not won. */
export const winRate = (policy: string, of: "decided" | "all"): Statistic => (rows) => {
  const base = of === "all" ? rows : rows.filter((r) => r.winner !== null);
  return share(base.filter((r) => r.winnerPolicy === policy).length, sum(base, (r) => r.seats.filter((p) => p === policy).length));
};
export const seatRate = (key: "winner" | "winnerOrder", i: number): Statistic => (rows) => { const won = rows.filter((r) => r.winner !== null); return share(won.filter((r) => r[key] === i).length, won.length); };

/** Plain figures for one set of rows. */
export function summarise(rows: Row[], cfg: Pick<Config, "maxRounds">) {
  const r1 = (v: number | null) => (v === null ? null : round(v, 2)), policies = [...new Set(rows.flatMap((r) => r.seats))].sort(), seats = rows[0]?.seats.length ?? 0, turns = sum(rows, (r) => r.turns), mix: Record<string, number> = {};
  for (const r of rows) for (const [k, v] of Object.entries(r.mix)) mix[k] = (mix[k] ?? 0) + v;
  return {
    matches: rows.length, decided: rows.filter((r) => r.winner !== null).length, eliminations: outs(rows).length,
    ...Object.fromEntries(Object.entries(STATS).map(([k, f]) => [k, r1(f(rows))])) as Record<keyof typeof STATS, number | null>,
    roundsP10: r1(quantile(rows.map((r) => r.rounds), 0.1)), roundsP90: r1(quantile(rows.map((r) => r.rounds), 0.9)), fleetMax: rows.length ? Math.max(...rows.map((r) => r.fleet.max)) : null,
    winPctBySeat: Array.from({ length: seats }, (_, i) => r1(seatRate("winner", i)(rows))), winPctByOrder: Array.from({ length: seats }, (_, i) => r1(seatRate("winnerOrder", i)(rows))),
    winPctOfDecided: Object.fromEntries(policies.map((p) => [p, r1(winRate(p, "decided")(rows))])), winPctOfAll: Object.fromEntries(policies.map((p) => [p, r1(winRate(p, "all")(rows))])),
    builtPerMatch: Object.fromEntries(ROBOT_TYPES.map((t) => [t, r1(mean(rows.map((r) => r.built[t] ?? 0)))])),
    learnedPerMatch: Object.fromEntries(TECH_IDS.map((t) => [t, r1(mean(rows.map((r) => r.learned[t] ?? 0)))])),
    actionPct: Object.fromEntries(Object.entries(mix).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, r1(share(v, turns))])),
    // Only matches still running are averaged, so late rounds describe the survivors. `n` says how many there were.
    fuelByRound: Array.from({ length: cfg.maxRounds - 1 }, (_, i) => { const v = rows.flatMap((r) => (r.fuelByRound[i] === undefined ? [] : [r.fuelByRound[i]])); return { round: i + 2, n: v.length, mean: r1(mean(v)) }; }),
  };
}

/** Every job must have come back exactly once. */
export function assertCoverage(jobs: Job[], done: Job[]): void {
  const id = (j: Job) => `${j.cell}|${j.map}|${j.seed}|${j.turn}`, want = new Set(jobs.map(id)), got = new Map<string, number>();
  if (want.size !== jobs.length) throw new Error("The plan lists a match twice");
  for (const j of done) got.set(id(j), (got.get(id(j)) ?? 0) + 1);
  const missing = [...want].filter((k) => !got.has(k)), twice = [...got].filter(([, n]) => n > 1).map(([k]) => k), extra = [...got.keys()].filter((k) => !want.has(k));
  if (missing.length || twice.length || extra.length) throw new Error(`Incomplete run: ${missing.length} missing, ${twice.length} repeated, ${extra.length} unexpected (first: ${missing[0] ?? twice[0] ?? extra[0]})`);
}
