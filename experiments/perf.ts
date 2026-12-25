/** E11: real engine performance on this machine. `node experiments/perf.ts`. Single process, about 15 seconds. */
import { writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { gzipSync } from "node:zlib";
import type { PolicyName } from "../ai/policy.ts";
import { RELEASE } from "../engine/config.ts";
import { MAP_NAMES, generateMap } from "../engine/maps.ts";
import { apply, legalActions } from "../engine/rules.ts";
import { seeded } from "../engine/rng.ts";
import { type Action, active, newMatch } from "../engine/state.ts";
import { aiAction, autoplay } from "../match/match.ts";
import { type Replay, verify } from "../match/replay.ts";
import type { Seat } from "../match/session.ts";

const stats = (v: number[]) => {
  const a = v.slice().sort((x, y) => x - y), q = (p: number) => +a[Math.min(a.length - 1, Math.floor(p * a.length))].toFixed(4);
  return { n: a.length, median: q(0.5), p95: q(0.95), max: q(1) };
};
const timed = <T>(into: number[], f: () => T): T => { const t = performance.now(), out = f(); into.push(performance.now() - t); return out; };

const legal: number[] = [], applied: number[] = [], branching: number[] = [], stateBytes: number[] = [], mapMs: number[] = [], matchMs: number[] = [], verifyMs: number[] = [], replayBytes: number[] = [], replayGzip: number[] = [];
const decide: Record<string, number[]> = { warlord: [], tycoon: [], engineer: [] };
const seats: PolicyName[] = ["warlord", "tycoon", "engineer", "engineer"];

for (let warm = 0; warm < 8; warm++) autoplay({ cfg: RELEASE, chance: seeded(warm), map: MAP_NAMES[warm % 4] }, seats);

for (let seed = 9000; seed < 9040; seed++) {
  const map = MAP_NAMES[seed % 4], seat = seed % 4, chance = seeded(seed), cast: Seat[] = (["warlord", "tycoon", "engineer"] as Seat[]).toSpliced(seat, 0, "human");
  timed(mapMs, () => generateMap(map, chance, RELEASE));
  const replay: Replay = { format: 2, v: RELEASE.version, seed, map, seats: cast, actions: [] };
  let s = newMatch({ cfg: RELEASE, chance, map });
  while (!s.result && s.factions[seat].alive) {
    const who = cast[active(s)], mine = who === "human", policy = mine ? "engineer" : who;
    branching.push(timed(legal, () => legalActions(s, RELEASE)).length);
    const a: Action = timed(decide[policy], () => aiAction(s, RELEASE, chance, policy));
    if (mine) replay.actions.push(a);
    s = timed(applied, () => apply(s, RELEASE, a, chance)).state;
    stateBytes.push(JSON.stringify(s).length);
  }
  const wire = JSON.stringify(replay);
  replayBytes.push(wire.length);
  replayGzip.push(gzipSync(wire).length);
  timed(verifyMs, () => verify(replay));
  timed(matchMs, () => autoplay({ cfg: RELEASE, chance, map }, seats));
}
const out = {
  experiment: "E11 engine performance", at: new Date().toISOString(), node: process.version, cpu: cpus()[0].model, rules: RELEASE.version, seeds: [9000, 9040],
  ms: { legalActions: stats(legal), apply: stats(applied), decide: Object.fromEntries(Object.entries(decide).map(([k, v]) => [k, stats(v)])), generateMap: stats(mapMs), fullMatch: stats(matchMs), verifyReplay: stats(verifyMs) },
  size: { legalActionsPerTurn: stats(branching), stateJsonBytes: stats(stateBytes), replayJsonBytes: stats(replayBytes), replayGzipBytes: stats(replayGzip) },
};
const file = `benchmarks/results/e11-perf-${out.at.replace(/[-:]|\.\d+/g, "")}.json`;
writeFileSync(file, JSON.stringify(out, null, 1), { flag: "wx" });
console.log(file); console.log(JSON.stringify(out.ms, null, 1)); console.log(JSON.stringify(out.size, null, 1));
