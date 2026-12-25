import { readFileSync, readdirSync } from "node:fs";
const dir = process.env.REPO + "/benchmarks/results/"; let maxGap = 0;
const srt = (v) => v.slice().sort((x, y) => x - y), med = (v) => { const a = srt(v), n = a.length; return n % 2 ? a[n >> 1] : (a[n / 2 - 1] + a[n / 2]) / 2; }, up = (v) => srt(v)[v.length >> 1];
for (const f of readdirSync(dir).filter((f) => /^x\d/.test(f))) { const d = JSON.parse(readFileSync(dir + f)); let changed = [], none = {};
  for (const c of d.cells) { const r = c.rows.map((x) => x.rounds), g = up(r) - med(r); if (g) { changed.push(`${c.name}:${up(r)}->${med(r)}`); maxGap = Math.max(maxGap, g); }
    const z = c.rows.filter((x) => !x.firstAttack).length; if (z) none[c.name] = `${z}/${c.rows.length} fa ${up(c.rows.map((x) => x.firstAttack))}->${med(c.rows.map((x) => x.firstAttack).filter(Boolean))}`; }
  console.log(f.slice(0, 12), "median changed:", changed.join("; ") || "none", "| no-attack rows:", JSON.stringify(none)); }
console.log("largest median shift", maxGap);
const x4 = JSON.parse(readFileSync(dir + readdirSync(dir).find((f) => f.startsWith("x4"))));
for (const c of x4.cells.filter((c) => c.name === "one turtle")) for (const m of ["basin", "caldera", "crossing", "shards"]) { const r = c.rows.filter((q) => q.map === m); console.log(m, "decided", r.filter((q) => q.winner !== null).length, "seeds", new Set(r.map((q) => q.seed)).size); }
