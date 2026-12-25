/** Paired comparison of two arms in a results file: `node experiments/analyse.ts <file> "<arm A>" "<arm B>" [...]`. Writes the estimates next to the file. */
import { readFileSync, writeFileSync } from "node:fs";
import { MAP_NAMES } from "../engine/maps.ts";
import { seeded } from "../engine/rng.ts";
import { type Row, STATS, type Statistic, difference, estimate, winRate } from "./metrics.ts";

const [file, ...arms] = process.argv.slice(2), data = JSON.parse(readFileSync(file, "utf8")) as { plan: string; commit: string; cells: { name: string; rows: Row[] }[] };
const rowsOf = (name: string) => { const c = data.cells.find((x) => x.name === name); if (!c) throw new Error(`No arm "${name}". There are: ${data.cells.map((x) => x.name).join("; ")}`); return c.rows; };
if (!arms.length || arms.length % 2) throw new Error("Name the arms in pairs");
const DRAWS = 1000, out = [];
for (let i = 0; i < arms.length; i += 2) {
  const A = rowsOf(arms[i]), B = rowsOf(arms[i + 1]), policies = [...new Set(A.flatMap((r) => r.seats))].sort();
  const stats: Record<string, Statistic> = { ...STATS };
  for (const p of policies) { stats[`${p} wins, % of decided`] = winRate(p, "decided"); stats[`${p} wins, % of all`] = winRate(p, "all"); }
  const same = (a: Row, b: Row) => a.rounds === b.rounds && a.winner === b.winner && a.turns === b.turns, key = (r: Row) => `${r.map}|${r.seed}|${r.turn}`, inB = new Map(B.map((r) => [key(r), r]));
  const changed = A.filter((r) => !same(r, inB.get(key(r))!)).length;
  console.log(`\n${arms[i]}  against  ${arms[i + 1]}: ${changed} of ${A.length} matches ended differently`);
  const table: Record<string, unknown> = {};
  for (const where of ["all maps", ...MAP_NAMES]) {
    const pick = (rows: Row[]) => (where === "all maps" ? rows : rows.filter((r) => r.map === where)), a = pick(A), b = pick(B), rows: Record<string, unknown> = {};
    if (!a.length) continue;
    for (const [name, stat] of Object.entries(stats)) {
      const seed = (k: string) => seeded(1).rand("bootstrap", where, name, k); // fixed, so the intervals can be reproduced
      const x = estimate(a, stat, seed("a"), DRAWS), y = estimate(b, stat, seed("b"), DRAWS), d = difference(a, b, stat, seed("d"), DRAWS);
      rows[name] = { a: x, b: y, difference: d };
      if (where === "all maps" || /wins|medianRounds|hqShare/.test(name)) console.log(`  ${where.padEnd(9)} ${name.padEnd(28)} ${x.value} [${x.low}, ${x.high}]  →  ${y.value} [${y.low}, ${y.high}]   difference ${d.value} [${d.low}, ${d.high}]`);
    }
    table[where] = rows;
  }
  out.push({ a: arms[i], b: arms[i + 1], matches: A.length, endedDifferently: changed, table });
}
const target = file.replace(/\.json$/, "-analysis.json");
writeFileSync(target, JSON.stringify({ source: file, commit: data.commit, method: `95% percentile bootstrap over whole seeds, ${DRAWS} resamples`, comparisons: out }, null, 1), { flag: "wx" });
console.log(`\n${target}`);
