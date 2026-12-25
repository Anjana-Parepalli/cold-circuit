/** Headless experiment runner: `node experiments/run.ts <plan> [...plans]`. Writes one new file per plan to benchmarks/results/. */
import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import type { PolicyName } from "../ai/policy.ts";
import { type Config } from "../engine/config.ts";
import { MAP_NAMES } from "../engine/maps.ts";
import { autoplay } from "../match/match.ts";
import { PLANS } from "./plans.ts";

interface Row {
  map: string; seed: number; turn: number; seats: PolicyName[]; result: string; winner: number | null; winnerPolicy: string | null; winnerOrder: number | null;
  rounds: number; firstAttack: number; firstOut: number; outs: { f: number; policy: string; cause: string; round: number; by: number | null }[];
  home: number; field: number; mix: Record<string, number>; built: Record<string, number>; factories: number; techs: number;
  fleetMean: number; fleetMax: number; atCap: number; shortfalls: number; recoveries: number; fuelByRound: number[]; turns: number;
}

function play(cfg: Config, seed: number, map: (typeof MAP_NAMES)[number], seats: PolicyName[], turn: number): Row {
  const r: Row = { map, seed, turn, seats, result: "", winner: null, winnerPolicy: null, winnerOrder: null, rounds: 0, firstAttack: 0, firstOut: 0, outs: [], home: 0, field: 0,
    mix: {}, built: {}, factories: 0, techs: 0, fleetMean: 0, fleetMax: 0, atCap: 0, shortfalls: 0, recoveries: 0, fuelByRound: [], turns: 0 };
  let fleetSum = 0, fleetN = 0, prevRemaining: number[] | null = null;
  const starving = new Set<number>();
  const end = autoplay({ cfg, seed, map }, seats, (s, events, a) => {
    r.turns++;
    r.mix[a.t] = (r.mix[a.t] ?? 0) + 1;
    prevRemaining ??= s.map.deposits.map((d) => d.amount);
    s.map.deposits.forEach((d, i) => { const used = prevRemaining![i] - s.remaining[i]; if (used) { if (d.home === null) r.field += used; else r.home += used; } });
    prevRemaining = s.remaining;
    for (const e of events) {
      if (e.k === "attack") r.firstAttack ||= s.round;
      if (e.k === "spawn") r.built[e.robot] = (r.built[e.robot] ?? 0) + 1;
      if (e.k === "construct") r.factories++;
      if (e.k === "research") r.techs++;
      if (e.k === "eliminated") { const o = s.factions[e.f].out!; r.firstOut ||= o.round; starving.delete(e.f); r.outs.push({ f: e.f, policy: seats[e.f], cause: e.cause, round: o.round, by: e.by }); }
      if (e.k === "economy") {
        if (!e.paid) { r.shortfalls++; starving.add(e.f); }
        else if (e.starvation === 0 && starving.delete(e.f)) r.recoveries++;
        const n = s.robots.filter((q) => q.owner === e.f).length;
        fleetSum += n; fleetN++; r.fleetMax = Math.max(r.fleetMax, n);
        if (n >= cfg.robotCap) r.atCap++;
      }
      if (e.k === "round") { const live = s.factions.filter((f) => f.alive); r.fuelByRound.push(Math.round(live.reduce((n, f) => n + f.fuel, 0) / live.length)); }
    }
  });
  r.rounds = end.round; r.fleetMean = fleetSum / fleetN; r.atCap /= fleetN;
  r.result = end.result!.kind === "victory" ? "victory" : end.result!.reason;
  if (end.result!.kind === "victory") { r.winner = end.result!.winner; r.winnerPolicy = seats[r.winner]; r.winnerOrder = end.order.indexOf(r.winner); }
  return r;
}

const pct = (n: number, d: number) => (d ? Math.round((1000 * n) / d) / 10 : 0);
const median = (v: number[]) => { const a = v.slice().sort((x, y) => x - y); return a.length ? a[a.length >> 1] : 0; };
const mean = (v: number[]) => (v.length ? Math.round((100 * v.reduce((a, b) => a + b, 0)) / v.length) / 100 : 0);
const quantile = (v: number[], q: number) => { const a = v.slice().sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(q * a.length))]; };

export function summarise(rows: Row[]) {
  const won = rows.filter((r) => r.winner !== null), outs = rows.flatMap((r) => r.outs), n = rows.length, seats = rows[0].seats.length;
  const policies = [...new Set(rows[0].seats)].sort(), sum = (f: (r: Row) => number) => rows.reduce((a, r) => a + f(r), 0);
  const mix: Record<string, number> = {}; const turns = sum((r) => r.turns);
  for (const r of rows) for (const [k, v] of Object.entries(r.mix)) mix[k] = (mix[k] ?? 0) + v;
  return {
    matches: n,
    rounds: { median: median(rows.map((r) => r.rounds)), p10: quantile(rows.map((r) => r.rounds), 0.1), p90: quantile(rows.map((r) => r.rounds), 0.9) },
    firstAttackMedian: median(rows.map((r) => r.firstAttack)),
    firstOutBeforeRound4Pct: pct(rows.filter((r) => r.firstOut > 0 && r.firstOut < 4).length, n),
    hqSharePct: pct(outs.filter((o) => o.cause === "hq").length, outs.length),
    stalematePct: pct(rows.filter((r) => r.winner === null).length, n),
    roundLimitPct: pct(rows.filter((r) => r.result === "round limit").length, n),
    fieldSharePct: pct(sum((r) => r.field), sum((r) => r.field + r.home)),
    winPctBySeat: Array.from({ length: seats }, (_, i) => pct(won.filter((r) => r.winner === i).length, won.length)),
    winPctByOrder: Array.from({ length: seats }, (_, i) => pct(won.filter((r) => r.winnerOrder === i).length, won.length)),
    // Per seat played by that policy, so policies filling two seats compare fairly; 100/seats is par.
    winPctByPolicy: Object.fromEntries(policies.map((p) => [p, pct(won.filter((r) => r.winnerPolicy === p).length, won.length * rows[0].seats.filter((q) => q === p).length)])),
    fleetMean: mean(rows.map((r) => r.fleetMean)), fleetMax: Math.max(...rows.map((r) => r.fleetMax)), atCapPct: pct(sum((r) => r.atCap), n),
    builtPerMatch: Object.fromEntries(["harvester", "raider", "mortar", "bulwark"].map((t) => [t, mean(rows.map((r) => r.built[t] ?? 0))])),
    factoriesPerMatch: mean(rows.map((r) => r.factories)), techsPerMatch: mean(rows.map((r) => r.techs)),
    shortfallsPerMatch: mean(rows.map((r) => r.shortfalls)), recoveriesPerMatch: mean(rows.map((r) => r.recoveries)),
    actionPct: Object.fromEntries(Object.entries(mix).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, pct(v, turns)])),
    fuelByRound: Array.from({ length: 15 }, (_, i) => mean(rows.map((r) => r.fuelByRound[i]).filter((v) => v !== undefined))),
  };
}

const spin = (seats: PolicyName[], by: number) => seats.map((_, i) => seats[(i + by) % seats.length]);

if (isMainThread) {
  const t0 = performance.now(), names = process.argv.slice(2);
  for (const name of names) {
    const cells = PLANS[name]?.();
    if (!cells) throw new Error(`Unknown plan ${name}. Known: ${Object.keys(PLANS).join(", ")}`);
    const jobs = cells.flatMap((c, i) => {
      const spins = new Set(c.seats).size === 1 ? [0] : c.seats.map((_, k) => k), out: [number, number, number][] = [];
      for (let s = c.seeds[0]; s < c.seeds[1]; s++) for (const k of spins) out.push([i, s, k]);
      return out;
    });
    const rows: Row[][] = cells.map(() => []), lanes = 8;
    await Promise.all(Array.from({ length: lanes }, (_, lane) => new Promise<void>((done, fail) => {
      const w = new Worker(new URL(import.meta.url), { workerData: { name, jobs: jobs.filter((_, j) => j % lanes === lane) } });
      w.on("message", ([i, row]: [number, Row]) => rows[i].push(row));
      w.on("error", fail).on("exit", () => done());
    })));
    rows.forEach((r) => r.sort((a, b) => a.seed - b.seed || a.turn - b.turn));
    const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, ""), file = `benchmarks/results/${name}-${stamp}.json`;
    const summary = Object.fromEntries(cells.map((c, i) => [c.name, summarise(rows[i])]));
    const git = execSync("git rev-parse --short HEAD").toString().trim() + (execSync("git status --porcelain -- engine ai match experiments").toString().trim() ? "-dirty" : "");
    writeFileSync(file, JSON.stringify({ plan: name, git, node: process.version, wallSeconds: Math.round((performance.now() - t0) / 1000), cells: cells.map((c, i) => ({ name: c.name, seats: c.seats, seeds: c.seeds, config: c.cfg, summary: summary[c.name], rows: rows[i] })) }), { flag: "wx" });
    console.log(`\n== ${name} (${jobs.length} matches) → ${file}`);
    for (const [cell, s] of Object.entries(summary)) {
      console.log(`${cell.padEnd(30)} n${String(s.matches).padStart(4)} | rounds ${s.rounds.median} (${s.rounds.p10}-${s.rounds.p90}) | 1st atk r${s.firstAttackMedian} | out<r4 ${s.firstOutBeforeRound4Pct}% | HQ ${s.hqSharePct}% | stale ${s.stalematePct}% | field ${s.fieldSharePct}% | seat ${s.winPctBySeat.join("/")} | order ${s.winPctByOrder.join("/")} | ${Object.entries(s.winPctByPolicy).map(([k, v]) => `${k} ${v}`).join(" ")} | fleet ${s.fleetMean} max ${s.fleetMax} cap ${s.atCapPct}% | built ${Object.values(s.builtPerMatch).join("/")} fac ${s.factoriesPerMatch} tech ${s.techsPerMatch} | short ${s.shortfallsPerMatch} rec ${s.recoveriesPerMatch}`);
    }
  }
  console.log(`\nwall ${((performance.now() - t0) / 1000).toFixed(1)} s`);
} else {
  const { name, jobs } = workerData as { name: string; jobs: [number, number, number][] }, cells = PLANS[name]();
  for (const [i, seed, k] of jobs) parentPort!.postMessage([i, play(cells[i].cfg, seed, MAP_NAMES[seed % MAP_NAMES.length], spin(cells[i].seats, k), k)]);
}
