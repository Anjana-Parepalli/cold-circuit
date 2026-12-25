/** Exploratory: can the 32-bit match seed be recovered from what a player legitimately sees? Attacker code uses only the public view. */
import { randomBytes } from "node:crypto";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
const R = process.env.REPO!;
const { RELEASE } = await import(R + "/engine/config.ts");
const { MAP_NAMES, generateMap } = await import(R + "/engine/maps.ts");
const { newMatch } = await import(R + "/engine/state.ts");
const { stream, unit, nextWord, randFrom, shuffle } = await import(R + "/engine/rng.ts");
const SIZE = 15, STEP = 0x6d2b79f5;
const ease = (t: number) => t * t * (3 - 2 * t);
const thr: Record<string, number> = { basin: 0.62, caldera: 0.66, crossing: 0.68, shards: 0.6 };
const weather = (w: number) => Array.from({ length: 14 }, (_, i) => { w = nextWord(w); const u = unit(w), o = (i + 2) % 2 === 0 ? RELEASE.events.night : RELEASE.events.day; return u < o.blizzard ? "B" : u < o.blizzard + o.coldsnap ? "C" : "-"; }).join("");

if (isMainThread) {
  // Accepted-attempt distribution, to know how many generator attempts an attacker must try.
  const targets = [], kinds = (process.argv[2] ?? "basin,crossing").split(",");
  for (const name of kinds) {
    const seed = randomBytes(4).readUInt32BE(0), s = newMatch({ cfg: RELEASE, seed, map: name });
    targets.push({ name, seed, terrain: s.map.terrain, hqs: s.map.hqs, order: s.order, weather: weather(s.rng) });
  }
  const t0 = performance.now(), lanes = 8, ATT = Number(process.argv[3] ?? 24);
  const pub = targets.map(({ name, terrain, hqs, order }) => ({ name, terrain, hqs, order })); // no seed, no weather
  const stop = new Int32Array(new SharedArrayBuffer(4 * (targets.length + 1)));
  await Promise.all(Array.from({ length: lanes }, (_, lane) => new Promise<void>((ok, no) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { pub, lane, lanes, ATT, stop }, env: process.env });
    w.on("message", (m: any) => {
      const t = targets[m.i];
      console.log(`${t.name}: recovered ${m.seed === t.seed ? "the right seed" : "a DIFFERENT seed"} after ${((performance.now() - t0) / 1000).toFixed(1)} s (generator attempt ${m.att}); weather forecast ${weather(stream(m.seed, "events"))} actual ${t.weather} ${weather(stream(m.seed, "events")) === t.weather ? "ALL 14 CORRECT" : ""}`);
    });
    w.on("error", no).on("exit", (c) => (c ? no(new Error("exit " + c)) : ok()));
  })));
  for (let i = 0; i < targets.length; i++) if (!stop[i]) console.log(`${targets[i].name}: not found within ${ATT} attempts`);
  console.log(`wall ${((performance.now() - t0) / 1000).toFixed(1)} s`);
} else {
  const { pub, lane, lanes, ATT, stop } = workerData as any;
  const nR = Math.ceil(SIZE / 2) + 2, off = 49; // relief lattice starts after the 7x7 edge lattice
  const prep = pub.map((p: any) => {
    const tiles: any[] = [];
    p.terrain.forEach((t: number, q: number) => { if (t !== 2) return; const x = q % SIZE, y = Math.floor(q / SIZE), ix = x >> 1, iy = y >> 1; tiles.push([iy * nR + ix, ease(x / 2 - ix), ease(y / 2 - iy)]); });
    return { tiles: tiles.slice(0, 8), n: tiles.length, code: p.order.join("") };
  });
  const lat = (w: number, k: number) => unit((w + Math.imul(off + k + 1, STEP)) >>> 0) * 2 - 1;
  const labels = pub.map((p: any) => Array.from({ length: ATT }, (_, a) => ["map", p.name, SIZE, 4, a].join("|")));
  const arr = [0, 1, 2, 3];
  for (let seed = lane; seed < 4294967296; seed += lanes) {
    let w = stream(seed, "order"); arr[0] = 0; arr[1] = 1; arr[2] = 2; arr[3] = 3;
    for (let i = 3; i > 0; i--) { w = nextWord(w); const j = Math.floor(unit(w) * (i + 1)), t = arr[i]; arr[i] = arr[j]; arr[j] = t; }
    for (let i = 0; i < pub.length; i++) {
      const o = pub[i].order;
      if (arr[0] !== o[0] || arr[1] !== o[1] || arr[2] !== o[2] || stop[i]) continue;
      const pr = prep[i], th = thr[pub[i].name];
      next: for (let a = 0; a < ATT; a++) {
        const m = stream(seed, labels[i][a]);
        for (const [k, tx, ty] of pr.tiles) {
          const top = lat(m, k) * (1 - tx) + lat(m, k + 1) * tx, bot = lat(m, k + nR) * (1 - tx) + lat(m, k + nR + 1) * tx;
          if (!(top * (1 - ty) + bot * ty > th)) continue next;
        }
        let g; try { g = generateMap(pub[i].name, seed, RELEASE); } catch { continue; }
        if (g.terrain.every((t: number, q: number) => t === pub[i].terrain[q]) && g.hqs.every((h: number, q: number) => h === pub[i].hqs[q])) { stop[i] = 1; parentPort!.postMessage({ i, seed, att: a }); break; }
      }
    }
    if ((seed & 0xfffff) === lane && pub.every((_: any, i: number) => stop[i])) break;
  }
}
