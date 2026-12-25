import type { Resource } from "./config.ts";

export const VOID = 0, SNOW = 1, MOUNTAIN = 2, WATER = 3;
export type Terrain = 0 | 1 | 2 | 3;

export interface Deposit { pos: number; kind: Resource; amount: number; home: number | null }

/** Static map. Tiles are indexed row by row in a size × size backing array; the playable shape is whatever is SNOW. */
export interface GameMap {
  name: string;
  size: number;
  terrain: Terrain[];
  /** HQ tile per seat. */
  hqs: number[];
  deposits: Deposit[];
}

export const xOf = (pos: number, size: number): number => pos % size;
export const yOf = (pos: number, size: number): number => (pos - (pos % size)) / size;

export function manhattan(a: number, b: number, size: number): number {
  return Math.abs(xOf(a, size) - xOf(b, size)) + Math.abs(yOf(a, size) - yOf(b, size));
}

const cache = new Map<number, number[][]>();
/** Four-directional neighbours inside the backing array, always in the order north, east, south, west. */
export function neighbours(pos: number, size: number): number[] {
  let table = cache.get(size);
  if (!table) {
    table = [];
    for (let p = 0; p < size * size; p++) {
      const x = xOf(p, size), y = yOf(p, size), out: number[] = [];
      if (y > 0) out.push(p - size);
      if (x < size - 1) out.push(p + 1);
      if (y < size - 1) out.push(p + size);
      if (x > 0) out.push(p - 1);
      table.push(out);
    }
    cache.set(size, table);
  }
  return table[pos];
}

export const passable = (map: GameMap, pos: number): boolean => map.terrain[pos] === SNOW;

/** Steps from `from` to every tile (-1 when unreachable). `blocked` tiles cannot be entered; the start may be blocked. */
export function distances(map: GameMap, from: number, blocked?: (pos: number) => boolean, limit = Infinity): Int16Array {
  const dist = new Int16Array(map.size * map.size).fill(-1);
  dist[from] = 0;
  const queue = [from];
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    if (dist[cur] >= limit) continue;
    for (const n of neighbours(cur, map.size)) {
      if (dist[n] !== -1 || map.terrain[n] !== SNOW || (blocked && blocked(n))) continue;
      dist[n] = dist[cur] + 1;
      queue.push(n);
    }
  }
  return dist;
}

/** One shortest path (excluding the start) through a distance field produced by `distances`. */
export function pathTo(map: GameMap, dist: Int16Array, to: number): number[] {
  if (dist[to] < 0) return [];
  const path = [to];
  while (dist[path[0]] > 1) {
    const prev = neighbours(path[0], map.size).find((n) => dist[n] === dist[path[0]] - 1);
    if (prev === undefined) return [];
    path.unshift(prev);
  }
  return dist[to] === 0 ? [] : path;
}
