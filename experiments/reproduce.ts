/** Replays a sample of stored matches with the current code: `node experiments/reproduce.ts <file> [every nth]`. Nothing is written. */
import { readFileSync } from "node:fs";
import type { MapName } from "../engine/maps.ts";
import { seeded } from "../engine/rng.ts";
import { type Row, play } from "./metrics.ts";

const [file, nth = "20"] = process.argv.slice(2), data = JSON.parse(readFileSync(file, "utf8"));
let n = 0, same = 0;
for (const [cell, c] of data.cells.entries()) c.rows.forEach((old: Row & { firstAttack: number | null }, i: number) => {
  if (i % Number(nth)) return;
  const now = play(c.config, seeded(old.seed), { cell, map: old.map as MapName, seed: old.seed, turn: old.turn }, old.seats), of = (r: Row) =>
    JSON.stringify([r.rounds, r.turns, r.winner, r.outs, r.home, r.field, r.mix, r.built, r.factories, r.techs, r.shortfalls, r.recoveries, r.fuelByRound, r.firstAttack || null]);
  n++;
  if (of(now) === of(old)) same++;
});
console.log(`${file}: ${same} of ${n} sampled matches identical`);
process.exitCode = same === n ? 0 : 1;
