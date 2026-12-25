import { readFileSync } from "node:fs";
import { autoplay } from "../../match/match.ts";
const file = process.argv[2], step = Number(process.argv[3]);
const d = JSON.parse(readFileSync(new URL("../results/" + file, import.meta.url), "utf8"));
let n = 0, same = 0;
for (const c of d.cells) c.rows.forEach((r: any, i: number) => {
  if (i % step) return;
  let turns = 0; const end = autoplay({ cfg: c.config, seed: r.seed, map: r.map }, r.seats, () => { turns++; });
  n++; if (turns === r.turns && end.round === r.rounds && (end.result!.kind === "victory" ? end.result!.winner : null) === r.winner) same++;
});
console.log(file.slice(0, 12), "replayed", n, "identical", same);
