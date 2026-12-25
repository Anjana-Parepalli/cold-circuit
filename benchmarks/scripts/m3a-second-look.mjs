import { readFileSync, readdirSync } from "node:fs";
const dir = process.env.REPO + "/benchmarks/results/";
const files = readdirSync(dir).filter((f) => /^x\d/.test(f));
const med = (v) => { const a = v.slice().sort((x, y) => x - y), n = a.length; return n ? (n % 2 ? a[n >> 1] : (a[n / 2 - 1] + a[n / 2]) / 2) : null; };
const up = (v) => { const a = v.slice().sort((x, y) => x - y); return a[a.length >> 1]; };
let seed = 12345; const rnd = () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
export function boot(rows, stat, B = 4000) { // cluster bootstrap by seed
  const g = new Map(); for (const r of rows) { if (!g.has(r.seed)) g.set(r.seed, []); g.get(r.seed).push(r); }
  const c = [...g.values()], out = [];
  for (let b = 0; b < B; b++) { const s = []; for (let i = 0; i < c.length; i++) s.push(...c[Math.floor(rnd() * c.length)]); const v = stat(s); if (v !== null) out.push(v); }
  out.sort((a, b) => a - b); return [out[Math.floor(.025 * out.length)], out[Math.floor(.975 * out.length)], c.length];
}
let medDiff = 0, faDiff = 0, cells = 0, fac = 0, total = 0, noAtk = 0, noOut = 0;
for (const f of files) {
  const d = JSON.parse(readFileSync(dir + f)); let bad = 0, rowsN = 0, dup = 0;
  for (const c of d.cells) {
    cells++; const spins = new Set(c.seats).size === 1 ? 1 : c.seats.length, want = (c.seeds[1] - c.seeds[0]) * spins, keys = new Set(c.rows.map((r) => r.seed + "|" + r.turn));
    if (c.rows.length !== want || keys.size !== want) bad++; dup += c.rows.length - keys.size; rowsN += c.rows.length;
    if (med(c.rows.map((r) => r.rounds)) !== up(c.rows.map((r) => r.rounds))) medDiff++;
    const fa = c.rows.map((r) => r.firstAttack); noAtk += fa.filter((x) => !x).length; noOut += c.rows.filter((r) => !r.outs.length).length;
    if (med(fa.filter(Boolean)) !== up(fa)) { faDiff++; }
    total += c.rows.length; fac += c.rows.filter((r) => r.factories > 0).length;
  }
  console.log(f, "git", d.git, "cells", d.cells.length, "rows", rowsN, "cells with wrong coverage", bad, "dups", dup);
}
console.log({ cells, total, medDiff, faDiff, noAtk, noOut, matchesWithFactories: fac });
const turtle = (rows) => { const w = rows.filter((r) => r.winner !== null); return w.length ? 100 * w.filter((r) => r.winnerPolicy === "turtle").length / w.length : null; };
const turtleU = (rows) => 100 * rows.filter((r) => r.winnerPolicy === "turtle").length / rows.length;
const x3 = JSON.parse(readFileSync(dir + files.find((f) => f.startsWith("x3")))), x4 = JSON.parse(readFileSync(dir + files.find((f) => f.startsWith("x4"))));
const pick = (n) => x3.cells.find((c) => c.name === n).rows;
const A = pick("field 80 home 60 passive 3 HQ 50 +turtle"), B = pick("field 160 home 40 passive 3 HQ 50 +turtle"), C = x4.cells.find((c) => c.name === "one turtle").rows;
const f1 = (x) => x.toFixed(1);
for (const [n, r] of [["X3 80/60", A], ["X3 160/40", B], ["X4 turtle", C]]) console.log(n, "cond", f1(turtle(r)), "CI", boot(r, turtle).map((x) => +f1(x)), "uncond", f1(turtleU(r)), "CI", boot(r, turtleU).map((x) => +f1(x)), "n", r.length, "decided", r.filter((q) => q.winner !== null).length);
// paired difference by seed
const all = A.map((r) => ({ ...r, arm: 0 })).concat(B.map((r) => ({ ...r, arm: 1 })));
const diff = (rows) => { const a = turtle(rows.filter((r) => !r.arm)), b = turtle(rows.filter((r) => r.arm)); return a === null || b === null ? null : b - a; };
console.log("X3 paired diff", f1(diff(all)), "CI", boot(all, diff).map((x) => +f1(x)));
// pooled over passive and HQ levels: 80/60 vs 160/40
const pool = (fuel, home, arm) => x3.cells.filter((c) => c.name.startsWith(`field ${fuel} home ${home} `) && c.name.endsWith("+turtle")).flatMap((c) => c.rows.map((r) => ({ ...r, arm })));
const P = pool(80, 60, 0).concat(pool(160, 40, 1)); console.log("X3 pooled 6 cells each:", f1(turtle(P.filter((r) => !r.arm))), f1(turtle(P.filter((r) => r.arm))), "diff", f1(diff(P)), "CI", boot(P, diff).map((x) => +f1(x)));
for (const m of ["basin", "caldera", "crossing", "shards"]) { const r = C.filter((q) => q.map === m); console.log("X4 turtle", m, f1(turtle(r)), "CI", boot(r, turtle).map((x) => +f1(x)), "n", r.length); }
for (const c of x4.cells) { const hq = (rows) => { const o = rows.flatMap((r) => r.outs); return o.length ? 100 * o.filter((x) => x.cause === "hq").length / o.length : null; }; console.log("X4", c.name, "HQ share", f1(hq(c.rows)), "CI", boot(c.rows, hq).map((x) => +f1(x)), "factories in", c.rows.filter((r) => r.factories > 0).length, "/", c.rows.length, "fa=0:", c.rows.filter((r) => !r.firstAttack).length, "median fa reported", up(c.rows.map((r) => r.firstAttack)), "excl", med(c.rows.map((r) => r.firstAttack).filter(Boolean)), "atCap", c.summary.atCapPct, "recov", c.summary.recoveriesPerMatch); }
const E = x4.cells.find((c) => c.name === "identical engineers").rows;
for (let s = 0; s < 4; s++) { const st = (rows) => { const w = rows.filter((r) => r.winner !== null); return 100 * w.filter((r) => r.winner === s).length / w.length; }; console.log("engineers seat", s, f1(st(E)), boot(E, st, 2000).map((x) => +f1(x))); }
