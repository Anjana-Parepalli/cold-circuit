import type { Config } from "./config.ts";
import { type Deposit, type GameMap, MOUNTAIN, SNOW, type Terrain, VOID, WATER, distances, manhattan, neighbours, xOf, yOf } from "./grid.ts";
import { type Rand, randFrom, shuffle, stream } from "./rng.ts";

export type MapName = "basin" | "caldera" | "crossing" | "shards";
export const MAP_NAMES: MapName[] = ["basin", "caldera", "crossing", "shards"];
export const MAP_INFO: Record<MapName, { title: string; blurb: string }> = {
  basin: { title: "The Basin", blurb: "Open snowfield with scattered peaks. Rivals can come from anywhere." },
  caldera: { title: "Caldera", blurb: "A ring around a frozen-over lake. Two neighbours, and no way through the middle." },
  crossing: { title: "The Crossing", blurb: "Four headlands that meet at one contested hub." },
  shards: { title: "Shards", blurb: "A broken coast of inlets and narrow necks. Blockades matter." },
};

/** Smooth noise in [-1, 1], sampled from a small random lattice. */
function noise(rand: Rand, size: number, cell: number): (x: number, y: number) => number {
  const n = Math.ceil(size / cell) + 2;
  const lattice = Array.from({ length: n * n }, () => rand() * 2 - 1);
  const ease = (t: number) => t * t * (3 - 2 * t);
  return (x, y) => {
    const gx = x / cell, gy = y / cell, ix = Math.floor(gx), iy = Math.floor(gy);
    const tx = ease(gx - ix), ty = ease(gy - iy);
    const at = (a: number, b: number) => lattice[b * n + a];
    const top = at(ix, iy) * (1 - tx) + at(ix + 1, iy) * tx;
    const bottom = at(ix, iy + 1) * (1 - tx) + at(ix + 1, iy + 1) * tx;
    return top * (1 - ty) + bottom * ty;
  };
}

function footprint(name: MapName, size: number, rand: Rand): Terrain[] {
  const c = (size - 1) / 2, edge = noise(rand, size, 3), relief = noise(rand, size, 2);
  const spin = rand() * Math.PI, out: Terrain[] = [];
  for (let p = 0; p < size * size; p++) {
    const dx = (xOf(p, size) - c) / c, dy = (yOf(p, size) - c) / c;
    const r = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
    const e = edge(xOf(p, size), yOf(p, size)), h = relief(xOf(p, size), yOf(p, size));
    let t: Terrain = SNOW;
    if (name === "basin") {
      if (r > 1.02 + 0.22 * e) t = VOID;
      else if (h > 0.62) t = MOUNTAIN;
      else if (h < -0.72) t = WATER;
    } else if (name === "caldera") {
      if (r > 1.08 + 0.16 * e) t = VOID;
      else if (r < 0.34 + 0.12 * e) t = WATER;
      else if (h > 0.66) t = MOUNTAIN;
    } else if (name === "crossing") {
      const lobe = Math.cos(2 * (a - Math.PI / 4)) ** 2; // 1 on the diagonals, 0 on the axes
      if (r > 0.52 + 0.72 * (1 - lobe * 0.18) * lobe + 0.14 * e) t = VOID;
      else if (h > 0.68) t = MOUNTAIN;
    } else {
      if (r > 1.12 + 0.3 * e || e < -0.6) t = VOID;
      else if (Math.abs(Math.sin(1.5 * (dx * Math.cos(spin) + dy * Math.sin(spin)) * Math.PI)) < 0.13 && h > -0.25) t = WATER;
      else if (h > 0.6) t = MOUNTAIN;
    }
    out.push(t);
  }
  return out;
}

/** Keeps only the largest connected landmass; smaller islands become void so nothing unreachable looks playable. */
function largestLandmass(map: GameMap): number[] {
  const seen = new Set<number>();
  let best: number[] = [];
  for (let p = 0; p < map.terrain.length; p++) {
    if (map.terrain[p] !== SNOW || seen.has(p)) continue;
    const d = distances(map, p), part: number[] = [];
    d.forEach((v, q) => { if (v >= 0) { part.push(q); seen.add(q); } });
    if (part.length > best.length) best = part;
  }
  const keep = new Set(best);
  for (let p = 0; p < map.terrain.length; p++) if (map.terrain[p] === SNOW && !keep.has(p)) map.terrain[p] = VOID;
  return best;
}

export interface MapReport { ok: boolean; reasons: string[]; nearestRival: number[]; access: number[]; tiles: number }

/** Value of the deposits a seat can reach first: amount discounted by distance. */
function depositAccess(map: GameMap, seat: number, dist: Int16Array[]): number {
  return map.deposits.reduce((sum, d) => sum + d.amount / (2 + dist[seat][d.pos]), 0);
}

/** Checks a map against the validity rules in DEVELOPMENT.md. */
export function checkMap(map: GameMap): MapReport {
  const reasons: string[] = [], hqs = new Set(map.hqs), live = new Set(map.deposits.map((d) => d.pos));
  const otherHq = (self: number) => (p: number) => hqs.has(p) && p !== self;
  const beside = (field: Int16Array, target: number) =>
    Math.min(...neighbours(target, map.size).map((n) => field[n]).filter((v) => v >= 0), Infinity);
  const dist = map.hqs.map((h) => distances(map, h, otherHq(h)));
  const crowded = map.hqs.map((h) => distances(map, h, (p) => (hqs.has(p) || live.has(p)) && p !== h));
  const nearestRival: number[] = [];
  map.hqs.forEach((h, s) => {
    if (neighbours(h, map.size).filter((n) => map.terrain[n] === SNOW).length < 3) reasons.push(`seat ${s}: HQ has fewer than 3 approach tiles`);
    const steps = map.hqs.map((o, i) => (i === s ? Infinity : beside(dist[s], o) + 1));
    if (steps.some((v, i) => i !== s && !Number.isFinite(v))) reasons.push(`seat ${s}: a rival HQ is unreachable`);
    if (map.hqs.some((o, i) => i !== s && !Number.isFinite(beside(crowded[s], o)))) reasons.push(`seat ${s}: occupied deposits cut it off`);
    nearestRival.push(Math.min(...steps));
    for (const kind of ["fuel", "scrap"] as const) {
      const home = map.deposits.find((d) => d.home === s && d.kind === kind);
      if (!home || dist[s][home.pos] < 0 || dist[s][home.pos] > 4) reasons.push(`seat ${s}: no home ${kind} within 4 steps`);
    }
    if (map.deposits.some((d) => dist[s][d.pos] < 0)) reasons.push(`seat ${s}: a deposit is unreachable`);
  });
  const access = map.hqs.map((_, s) => depositAccess(map, s, dist));
  if (Math.max(...nearestRival) - Math.min(...nearestRival) > 2) reasons.push("nearest-rival distances differ by more than 2");
  if (Math.min(...nearestRival) < 5) reasons.push("two HQs are closer than 5 steps");
  if (Math.max(...access) / Math.min(...access) > 1.15) reasons.push("deposit access differs by more than 15%");
  return { ok: reasons.length === 0, reasons, nearestRival, access, tiles: map.terrain.filter((t) => t === SNOW).length };
}

function placeHqs(map: GameMap, land: number[], count: number, rand: Rand): number[] | null {
  const roomy = land.filter((p) => neighbours(p, map.size).filter((n) => map.terrain[n] === SNOW).length >= 3);
  if (roomy.length < count) return null;
  let best: number[] | null = null, bestScore = -Infinity;
  for (let attempt = 0; attempt < 6; attempt++) {
    const picked = [roomy[Math.floor(rand() * roomy.length)]];
    // Farthest-point placement, then one pass that re-seats the random first pick.
    for (let i = 0; i < count; i++) {
      const fields = picked.map((p) => distances(map, p));
      const next = roomy.reduce((a, p) => {
        const near = Math.min(...fields.map((f) => f[p]));
        return near > a.near ? { p, near } : a;
      }, { p: -1, near: -1 });
      if (next.p < 0) return null;
      if (i === count - 1) picked.shift();
      picked.push(next.p);
    }
    const fields = picked.map((p) => distances(map, p));
    const near = picked.map((_, i) => Math.min(...picked.map((q, j) => (i === j ? Infinity : fields[i][q]))));
    const score = Math.min(...near) * 2 - (Math.max(...near) - Math.min(...near)) * 3;
    if (score > bestScore) { bestScore = score; best = picked; }
  }
  return best;
}

function placeDeposits(map: GameMap, land: number[], cfg: Config, rand: Rand): Deposit[] | null {
  const dist = map.hqs.map((h) => distances(map, h)), taken = new Set(map.hqs), out: Deposit[] = [];
  const touching = (p: number) => neighbours(p, map.size).some((n) => taken.has(n));
  for (let s = 0; s < map.hqs.length; s++) {
    for (const kind of ["fuel", "scrap"] as const) {
      const want = kind === "fuel" ? 2 : 3;
      const spot = shuffle(land, rand).find((p) => dist[s][p] === want && !taken.has(p) && !out.some((d) => d.home === s && manhattan(d.pos, p, map.size) < 2)
        && dist.every((f, o) => o === s || f[p] > want + 1));
      if (spot === undefined) return null;
      taken.add(spot);
      out.push({ pos: spot, kind, amount: kind === "fuel" ? cfg.deposits.homeFuel : cfg.deposits.homeScrap, home: s });
    }
  }
  // Field deposits: prefer tiles that the two nearest factions reach in similar time, away from every HQ.
  const near = (p: number) => dist.map((f) => f[p]).sort((a, b) => a - b);
  for (const [kind, count, amount] of [["fuel", cfg.deposits.fieldFuelCount, cfg.deposits.fieldFuel], ["scrap", cfg.deposits.fieldScrapCount, cfg.deposits.fieldScrap]] as const) {
    for (let i = 0; i < count; i++) {
      const credit = map.hqs.map((_, s) => out.filter((d) => d.home === null).reduce((v, d) => v + 1 / (2 + dist[s][d.pos]), 0));
      const poorest = credit.indexOf(Math.min(...credit));
      let best = -1, bestScore = -Infinity;
      for (const p of land) {
        if (taken.has(p) || touching(p)) continue;
        const d = near(p);
        if (d[0] < 4) continue;
        const crowd = out.some((q) => q.home === null && manhattan(q.pos, p, map.size) < 3) ? 4 : 0;
        const score = -(d[1] - d[0]) * 1.5 - dist[poorest][p] * 0.7 - crowd + rand();
        if (score > bestScore) { bestScore = score; best = p; }
      }
      if (best < 0) return null;
      taken.add(best);
      out.push({ pos: best, kind, amount, home: null });
    }
  }
  return out;
}

/** Deterministic: the same name, seed and configuration always produce the same accepted map. */
export function generateMap(name: MapName, seed: number, cfg: Config): GameMap {
  for (let attempt = 0; attempt < 4000; attempt++) {
    const rand = randFrom(stream(seed, "map", name, cfg.size, cfg.factions, attempt));
    const map: GameMap = { name, size: cfg.size, terrain: footprint(name, cfg.size, rand), hqs: [], deposits: [] };
    const land = largestLandmass(map);
    if (land.length < cfg.size * cfg.size * 0.38) continue;
    const hqs = placeHqs(map, land, cfg.factions, rand);
    if (!hqs) continue;
    map.hqs = shuffle(hqs, rand);
    const deposits = placeDeposits(map, land, cfg, rand);
    if (!deposits) continue;
    map.deposits = deposits;
    if (checkMap(map).ok) return map;
  }
  throw new Error(`No valid ${name} map for seed ${seed}`);
}
