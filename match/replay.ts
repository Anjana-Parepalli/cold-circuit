/** Seed-based replays: complete and repeatable, but anyone holding one knows the match's randomness. Never accepted as proof. */
import { RIVALS, type RivalName } from "../ai/policy.ts";
import { MAP_NAMES, type MapName } from "../engine/maps.ts";
import { seeded } from "../engine/rng.ts";
import type { Action, GameState } from "../engine/state.ts";
import { parseAction } from "./action.ts";
import { type Report, report } from "./report.ts";
import { RULESETS, type Seat, isOver, rebuild, rulesFor } from "./session.ts";

/** Everything needed to rebuild a local match. Only human choices are recorded. */
export interface Replay { format: 2; v: string; seed: number; map: MapName; seats: Seat[]; actions: Action[] }

/** Checks untrusted input and returns a clean replay, or the reason it was refused. Also reads format 1 (one human `seat` plus `rivals`). */
export function parseReplay(input: unknown): Replay | string {
  if (typeof input !== "object" || input === null) return "Not a replay";
  const r = input as Record<string, unknown>, int = (v: unknown, hi: number): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= hi;
  if (typeof r.v !== "string" || !Object.hasOwn(RULESETS, r.v)) return "Unknown rules version";
  const cfg = RULESETS[r.v];
  if (!int(r.seed, 0xffffffff)) return "Bad seed";
  if (!MAP_NAMES.includes(r.map as MapName)) return "Unknown map";
  let seats: unknown = r.seats;
  if (r.format === undefined) {
    if (!int(r.seat, cfg.factions - 1)) return "Bad seat";
    if (!Array.isArray(r.rivals) || r.rivals.length !== cfg.factions - 1) return "Bad rivals";
    seats = r.rivals.toSpliced(r.seat, 0, "human");
  } else if (r.format !== 2) return "Unknown replay format";
  if (!Array.isArray(seats) || seats.length < 3 || seats.length > 4 || !seats.includes("human") || !seats.every((s) => s === "human" || RIVALS.includes(s as RivalName))) return "Bad seats";
  const humans = seats.filter((s) => s === "human").length;
  if (!Array.isArray(r.actions) || r.actions.length > humans * cfg.maxRounds * cfg.cyclesPerRound) return "Bad action list";
  const actions: Action[] = [];
  for (const raw of r.actions) {
    const a = parseAction(raw);
    if (typeof a === "string") return a;
    actions.push(a);
  }
  return { format: 2, v: r.v, seed: r.seed, map: r.map as MapName, seats: seats as Seat[], actions };
}

/** Replays a finished match. Throws when an action is illegal, missing or left over. */
export function verify(r: Replay): { state: GameState; report: Report } {
  const setup = { v: r.v, map: r.map, seats: r.seats }, { table, frames } = rebuild(setup, r.actions, seeded(r.seed));
  if (!isOver(table)) throw new Error("The match is not finished");
  return { state: table.state, report: report(setup, rulesFor(setup), frames, table.state) };
}
