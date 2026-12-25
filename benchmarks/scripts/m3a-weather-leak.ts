/** Exploratory: with a weather word that nothing else uses, does watching the weather reveal the next draw? Checks all 2^32 words. */
import { randomBytes } from "node:crypto";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
const STEP = 0x6d2b79f5, unit = (w: number) => { let t = w; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const ev = (u: number, i: number) => ((i + 2) % 2 === 0 ? (u < .3 ? 1 : u < .55 ? 2 : 0) : (u < .15 ? 1 : u < .25 ? 2 : 0)), N = 14, T = 6;
if (isMainThread) {
  const t0 = performance.now(), targets = Array.from({ length: T }, () => { const w = randomBytes(4).readUInt32BE(0); return Array.from({ length: N }, (_, i) => ev(unit((w + Math.imul(i + 1, STEP)) >>> 0), i)); });
  const tot = targets.map(() => Array.from({ length: N }, () => [0, 0, 0]));
  await Promise.all(Array.from({ length: 8 }, (_, lane) => new Promise<void>((ok, no) => { const w = new Worker(new URL(import.meta.url), { workerData: { lane, targets } });
    w.on("message", (m: number[][][]) => m.forEach((a, i) => a.forEach((b, j) => b.forEach((c, k) => { tot[i][j][k] += c; })))); w.on("error", no).on("exit", (c) => (c ? no(new Error("exit")) : ok())); })));
  let worst = 0; tot.forEach((a, i) => { const dev = a.map((c, j) => { const n = c[0] + c[1] + c[2], o = (j + 2) % 2 === 0 ? [.45, .3, .25] : [.75, .15, .1]; return { n, d: Math.max(...c.map((x, k) => Math.abs(x / n - o[k]))) }; }); worst = Math.max(worst, ...dev.map((x) => x.d)); console.log("match", i, "words still possible before the last draw", dev[N - 1].n, "largest shift from the published odds at any draw", (100 * Math.max(...dev.map((x) => x.d))).toFixed(2) + " points"); });
  console.log("worst", (100 * worst).toFixed(2), "points; wall", ((performance.now() - t0) / 1000).toFixed(1), "s");
} else {
  const { lane, targets } = workerData, out = targets.map(() => Array.from({ length: N }, () => [0, 0, 0]));
  for (let w = lane; w < 4294967296; w += 8) for (let t = 0; t < targets.length; t++) { const want = targets[t]; let x = w; for (let i = 0; i < N; i++) { x = (x + STEP) >>> 0; const e = ev(unit(x), i); out[t][i][e]++; if (e !== want[i]) break; } }
  parentPort!.postMessage(out);
}
