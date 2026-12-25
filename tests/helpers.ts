import { BASELINE, type Config, type RobotType } from "../engine/config.ts";
import type { Deposit, GameMap, Terrain } from "../engine/grid.ts";
import type { RivalName } from "../ai/policy.ts";
import type { MapName } from "../engine/maps.ts";
import { apply } from "../engine/rules.ts";
import { type GameState, active, newMatch } from "../engine/state.ts";
import { aiAction } from "../match/match.ts";
import { CURRENT, type Replay, policyFor } from "../match/replay.ts";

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
  const s = newMatch({ cfg: { ...c, start: { ...c.start, fleet: [] } }, seed: 1, map: draw(rows, amounts) });
  s.order = s.factions.map((f) => f.id);
  return s;
}

export function put(s: GameState, c: Config, owner: number, type: RobotType, x: number, y: number): number {
  const id = s.nextId++;
  s.robots.push({ id, owner, type, pos: at(s, x, y), hp: c.robots[type].hp, boosted: false });
  return id;
}

export const calm = { day: { blizzard: 0, coldsnap: 0 }, night: { blizzard: 0, coldsnap: 0 } };

/** Plays one seat with a stand-in policy and records it the way the browser does. */
export function record(seed: number, map: MapName, seat: number, stand: "warlord" | "random" = "warlord"): { replay: Replay; end: GameState } {
  const rivals: RivalName[] = ["warlord", "tycoon", "engineer"], replay: Replay = { v: CURRENT.version, seed, map, seat, rivals, actions: [] };
  let s = newMatch({ cfg: CURRENT, seed, map });
  while (!s.result && s.factions[seat].alive) {
    const mine = active(s) === seat, a = aiAction(s, CURRENT, seed, mine ? stand : policyFor(replay, active(s)));
    if (mine) replay.actions.push(a);
    s = apply(s, CURRENT, a).state;
  }
  return { replay, end: s };
}
