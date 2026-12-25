import { BASELINE, type Config, type RobotType } from "../engine/config.ts";
import type { Deposit, GameMap, Terrain } from "../engine/grid.ts";
import type { RivalName } from "../ai/policy.ts";
import type { MapName } from "../engine/maps.ts";
import { type Chance, seeded } from "../engine/rng.ts";
import { apply as applyWith } from "../engine/rules.ts";
import { type Action, type GameState, newMatch } from "../engine/state.ts";
import { aiAction } from "../match/match.ts";
import type { Replay } from "../match/replay.ts";
import { CURRENT, type Seat, type Setup, type Table, isOver, open, rulesFor, step } from "../match/session.ts";

/** Draws a map: digits are HQ seats, "." snow, "^" mountain, "~" water, space void, f/s a live fuel/scrap deposit. */
export function draw(rows: string[], amounts: { fuel?: number; scrap?: number } = {}): GameMap {
  const size = Math.max(rows.length, ...rows.map((r) => r.length));
  const terrain: Terrain[] = new Array(size * size).fill(0), hqs: number[] = [], deposits: Deposit[] = [];
  rows.forEach((row, y) => [...row].forEach((ch, x) => {
    const p = y * size + x;
    terrain[p] = ch === " " ? 0 : ch === "^" ? 2 : ch === "~" ? 3 : 1;
    if (/\d/.test(ch)) hqs[Number(ch)] = p;
    if (ch === "f") deposits.push({ pos: p, kind: "fuel", amount: amounts.fuel ?? 60, home: null });
    if (ch === "s") deposits.push({ pos: p, kind: "scrap", amount: amounts.scrap ?? 60, home: null });
  }));
  return { name: "test", size, terrain, hqs, deposits };
}

export const cfg = (patch: Partial<Config> = {}): Config => ({ ...structuredClone(BASELINE), ...patch });
export const at = (s: { map: GameMap }, x: number, y: number): number => y * s.map.size + x;

/** A match on a drawn map with no starting robots, seats acting in order 0, 1, 2… and no random events. */
export function scene(rows: string[], c: Config, amounts?: { fuel?: number; scrap?: number }): GameState {
  const s = newMatch({ cfg: { ...c, start: { ...c.start, fleet: [] } }, chance: seeded(1), map: draw(rows, amounts) });
  s.order = s.factions.map((f) => f.id);
  return s;
}

export function put(s: GameState, c: Config, owner: number, type: RobotType, x: number, y: number): number {
  const id = s.nextId++;
  s.robots.push({ id, owner, type, pos: at(s, x, y), hp: c.robots[type].hp, boosted: false });
  return id;
}

export const calm = { day: { blizzard: 0, coldsnap: 0 }, night: { blizzard: 0, coldsnap: 0 } };

/** `apply` for drawn scenes, which all use seed 1. */
export const apply = (s: GameState, c: Config, a: Action) => applyWith(s, c, a, seeded(1));

/** Plays every human seat with a stand-in policy, through the same `open` and `step` as a real match. */
export function playThrough(setup: Setup, chance: Chance, stand: "warlord" | "random" | "engineer" = "warlord"): Table {
  let { table } = open(setup, chance);
  while (!isOver(table)) table = step(table, aiAction(table.state, rulesFor(setup), chance, stand), chance).table;
  return table;
}

/** A finished local match and its replay. */
export function record(seed: number, map: MapName, seat: number, stand: "warlord" | "random" = "warlord"): { replay: Replay; end: GameState } {
  const rivals: RivalName[] = ["warlord", "tycoon", "engineer"], seats: Seat[] = rivals.toSpliced(seat, 0, "human" as never);
  const table = playThrough({ v: CURRENT, map, seats }, seeded(seed), stand);
  return { replay: { format: 2, v: CURRENT, seed, map, seats, actions: table.actions }, end: table.state };
}
