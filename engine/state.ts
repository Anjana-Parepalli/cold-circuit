import type { Config, EventId, RobotType, TechId } from "./config.ts";
import { type GameMap, SNOW, distances, neighbours } from "./grid.ts";
import { type MapName, generateMap } from "./maps.ts";
import { type Chance, shuffle } from "./rng.ts";

export interface Faction {
  id: number;
  alive: boolean;
  fuel: number;
  scrap: number;
  techs: TechId[];
  /** Unpaid-upkeep counter. The faction is out when it reaches the limit. */
  starvation: number;
  /** Set once when the faction is out. */
  out: { cause: "hq" | "starved"; by: number | null; round: number; turn: number } | null;
}
export interface Robot { id: number; owner: number; type: RobotType; pos: number; hp: number; boosted: boolean }
export interface Order { type: RobotType; left: number }
export interface Site { id: number; owner: number; kind: "hq" | "factory"; pos: number; hp: number; order: Order | null }
export type Result = { kind: "victory"; winner: number } | { kind: "stalemate"; reason: "round limit" | "all starved" };

export interface GameState {
  map: GameMap;
  /** Units left in each of map.deposits, by index. */
  remaining: number[];
  factions: Faction[];
  robots: Robot[];
  sites: Site[];
  order: number[];
  /** Index into `order` of the faction to act. */
  slot: number;
  /** 1-based. */
  round: number;
  /** 0-based cycle within the round. */
  cycle: number;
  /** Actions taken so far in the match. */
  turn: number;
  event: EventId;
  nextId: number;
  result: Result | null;
}
/** What players and policies may see. The state holds no randomness, so today that is all of it; fog of war would narrow it here. */
export type PublicState = GameState;

export type Action =
  | { t: "move"; unit: number; to: number }
  | { t: "attack"; unit: number; target: number }
  | { t: "boost"; unit: number }
  | { t: "build"; site: number; robot: RobotType }
  | { t: "construct"; unit: number; at: number }
  | { t: "dismantle"; site: number }
  | { t: "recycle"; unit: number }
  | { t: "research"; tech: TechId }
  | { t: "pass" };

export const active = (s: Pick<PublicState, "order" | "slot">): number => s.order[s.slot];
export const isNight = (s: PublicState): boolean => s.round % 2 === 0;
export const hqOf = (s: PublicState, f: number): Site | undefined => s.sites.find((x) => x.owner === f && x.kind === "hq");
export const robotAt = (s: PublicState, pos: number): Robot | undefined => s.robots.find((r) => r.pos === pos);
export const siteAt = (s: PublicState, pos: number): Site | undefined => s.sites.find((x) => x.pos === pos);
export const occupied = (s: PublicState, pos: number): boolean => s.robots.some((r) => r.pos === pos) || s.sites.some((x) => x.pos === pos);
export const has = (s: PublicState, f: number, tech: TechId): boolean => s.factions[f].techs.includes(tech);
/** Index of the live deposit on a tile, or -1. */
export const liveDeposit = (s: PublicState, pos: number): number => s.map.deposits.findIndex((d, i) => d.pos === pos && s.remaining[i] > 0);
export const pending = (s: PublicState, f: number): number => s.sites.filter((x) => x.owner === f && x.order).length;
export const fleetSize = (s: PublicState, f: number): number => s.robots.reduce((n, r) => n + (r.owner === f ? 1 : 0), 0);

/** What a faction owes at the end of a cycle, item by item. The total is never below the minimum. */
export function upkeepParts(s: PublicState, cfg: Config, f: number) {
  const u = cfg.upkeep;
  return {
    hq: u.hq, robots: u.perRobot * fleetSize(s, f), time: u.escalationPer2Rounds * Math.floor((s.round - 1) / 2),
    night: isNight(s) ? u.night : 0, coldsnap: s.event === "coldsnap" && !has(s, f, "winter") ? cfg.coldsnapUpkeep : 0, burners: has(s, f, "burners") ? -1 : 0,
  };
}
export const upkeep = (s: PublicState, cfg: Config, f: number): number =>
  Math.max(cfg.upkeep.min, Object.values(upkeepParts(s, cfg, f)).reduce((a, b) => a + b, 0));

/** Cycles until a robot ordered now is ready. The cycle of the order counts. */
export const buildCycles = (s: PublicState, cfg: Config, f: number, type: RobotType): number => Math.max(1, cfg.robots[type].cycles - (has(s, f, "assembly") ? 1 : 0));

export function extractionFor(s: PublicState, cfg: Config, robot: Robot): number {
  if (!cfg.robots[robot.type].extracts) return 0;
  const i = liveDeposit(s, robot.pos);
  if (i < 0) return 0;
  const bonus = robot.boosted && s.map.deposits[i].kind === "fuel" ? cfg.extraction.boost : 0;
  return Math.min(s.remaining[i], cfg.extraction.rate + (has(s, robot.owner, "drills") ? 1 : 0) + bonus);
}

/** What the next cycle end would bring if nothing changed. For the UI and AI. */
export function forecast(s: PublicState, cfg: Config, f: number): { fuel: number; scrap: number; upkeep: number } {
  let { fuel, scrap } = cfg.passive;
  for (const r of s.robots) {
    if (r.owner !== f) continue;
    const got = extractionFor(s, cfg, r);
    if (got > 0) { if (s.map.deposits[liveDeposit(s, r.pos)].kind === "fuel") fuel += got; else scrap += got; }
  }
  return { fuel, scrap, upkeep: upkeep(s, cfg, f) };
}

export interface MatchSetup { cfg: Config; chance: Chance; map: MapName | GameMap }

/** Starting tiles: Harvester beside the HQ towards its home fuel, everyone else two steps out towards the middle. */
function startTiles(map: GameMap, seat: number, count: number, taken: Set<number>): number[] {
  const hq = map.hqs[seat], fromHq = distances(map, hq), centre = (map.size - 1) / 2;
  const fuel = map.deposits.find((d) => d.home === seat && d.kind === "fuel");
  const toFuel = fuel ? distances(map, fuel.pos) : fromHq;
  const middle = (p: number) => Math.abs((p % map.size) - centre) + Math.abs(Math.floor(p / map.size) - centre);
  const free = (p: number) => map.terrain[p] === SNOW && !taken.has(p) && !map.hqs.includes(p) && !map.deposits.some((d) => d.pos === p);
  const tiles = Array.from({ length: map.terrain.length }, (_, p) => p).filter(free);
  const out: number[] = [];
  const beside = neighbours(hq, map.size).filter(free).sort((a, b) => toFuel[a] - toFuel[b] || a - b)[0];
  if (beside !== undefined) out.push(beside);
  for (const p of tiles.filter((q) => fromHq[q] >= 2 && !out.includes(q)).sort((a, b) => fromHq[a] - fromHq[b] || middle(a) - middle(b) || a - b)) {
    if (out.length >= count) break;
    out.push(p);
  }
  return out;
}

export function newMatch({ cfg, chance, map: spec }: MatchSetup): GameState {
  const map = typeof spec === "string" ? generateMap(spec, chance, cfg) : spec;
  const n = map.hqs.length, taken = new Set<number>(map.hqs);
  let nextId = 1;
  const sites: Site[] = map.hqs.map((pos, owner) => ({ id: nextId++, owner, kind: "hq", pos, hp: cfg.hqHp, order: null }));
  const robots: Robot[] = [];
  for (let f = 0; f < n; f++) {
    const spots = startTiles(map, f, cfg.start.fleet.length, taken);
    cfg.start.fleet.forEach((type, i) => {
      taken.add(spots[i]);
      robots.push({ id: nextId++, owner: f, type, pos: spots[i], hp: cfg.robots[type].hp, boosted: false });
    });
  }
  return {
    map, sites, robots, nextId,
    remaining: map.deposits.map((d) => d.amount),
    factions: map.hqs.map((_, id) => ({ id, alive: true, fuel: cfg.start.fuel, scrap: cfg.start.scrap, techs: [], starvation: 0, out: null })),
    order: shuffle(map.hqs.map((_, i) => i), chance.rand("order")),
    slot: 0, round: 1, cycle: 0, turn: 0, event: "clear", result: null,
  };
}
