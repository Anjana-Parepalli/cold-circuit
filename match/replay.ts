import { RIVALS, type RivalName } from "../ai/policy.ts";
import { type Config, RELEASE } from "../engine/config.ts";
import { MAP_NAMES, type MapName } from "../engine/maps.ts";
import { apply, validate } from "../engine/rules.ts";
import { type Action, type GameState, active, newMatch } from "../engine/state.ts";
import { aiAction } from "./match.ts";

/** Released rule sets. A replay names one; it can never carry its own numbers. */
export const RULESETS: Record<string, Config> = { [RELEASE.version]: RELEASE };
export const CURRENT: Config = RELEASE;

/** Everything needed to rebuild a match: only the human's actions are recorded. */
export interface Replay {
  v: string;
  seed: number;
  map: MapName;
  /** The human's seat. */
  seat: number;
  /** Policies of the other seats, in seat order. */
  rivals: RivalName[];
  actions: Action[];
}

export type Outcome = "victory" | "defeat" | "stalemate";
export interface Verified {
  outcome: Outcome;
  score: number;
  rounds: number;
  hqs: number;
  destroyed: number;
  damage: number;
  /** How the human was eliminated, if they were. */
  cause: "hq" | "starved" | null;
}

export const policyFor = (r: Pick<Replay, "seat" | "rivals">, seat: number): RivalName => r.rivals[seat < r.seat ? seat : seat - 1];

export function scoreOf(outcome: Outcome, rounds: number, hqs: number, destroyed: number, cfg: Config): number {
  const base = outcome === "victory" ? 1000 + 40 * (cfg.maxRounds - rounds) : outcome === "stalemate" ? 400 : 0;
  return base + 30 * rounds + 150 * hqs + 10 * destroyed;
}

/** Checks the shape of untrusted input. Returns a clean replay, or the reason it was refused. */
export function parseReplay(input: unknown): Replay | string {
  const int = (v: unknown, lo: number, hi: number): v is number => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
  if (typeof input !== "object" || input === null) return "Not a replay";
  const r = input as Record<string, unknown>;
  if (typeof r.v !== "string" || !Object.hasOwn(RULESETS, r.v)) return "Unknown rules version";
  const cfg = RULESETS[r.v];
  if (!int(r.seed, 0, 0xffffffff)) return "Bad seed";
  if (!MAP_NAMES.includes(r.map as MapName)) return "Unknown map";
  if (!int(r.seat, 0, cfg.factions - 1)) return "Bad seat";
  if (!Array.isArray(r.rivals) || r.rivals.length !== cfg.factions - 1 || !r.rivals.every((x) => RIVALS.includes(x))) return "Bad rivals";
  if (!Array.isArray(r.actions) || r.actions.length > cfg.maxRounds * cfg.cyclesPerRound) return "Bad action list";
  const actions: Action[] = [];
  for (const a of r.actions) {
    if (typeof a !== "object" || a === null || typeof (a as Action).t !== "string") return "Bad action";
    actions.push(a as Action); // field values are checked by the rules engine's validate()
  }
  return { v: r.v, seed: r.seed, map: r.map as MapName, seat: r.seat, rivals: r.rivals as RivalName[], actions };
}

/** Replays a match from its seed, recomputing every AI turn. Throws when the record is not a complete, legal match. */
export function verify(r: Replay): { summary: Verified; state: GameState } {
  const cfg = RULESETS[r.v];
  let state = newMatch({ cfg, seed: r.seed, map: r.map }), used = 0;
  const tally = { hqs: 0, destroyed: 0, damage: 0 };
  while (!state.result && state.factions[r.seat].alive) {
    let action: Action;
    if (active(state) === r.seat) {
      if (used >= r.actions.length) throw new Error("The match is not finished");
      action = r.actions[used++];
      const why = validate(state, cfg, action);
      if (why) throw new Error(`Action ${used} is illegal: ${why}`);
    } else action = aiAction(state, cfg, r.seed, policyFor(r, active(state)));
    const next = apply(state, cfg, action);
    for (const e of next.events) {
      if (e.k !== "attack" || e.f !== r.seat) continue;
      tally.damage += e.damage;
      if (e.destroyed) { if (e.target === "hq") tally.hqs++; else tally.destroyed++; }
    }
    state = next.state;
  }
  if (used !== r.actions.length) throw new Error("Actions continue after the match ended");
  return { summary: summarise(state, r.seat, cfg, tally), state };
}

export function summarise(state: GameState, seat: number, cfg: Config, tally: { hqs: number; destroyed: number; damage: number }): Verified {
  const out = state.factions[seat].out;
  const outcome: Outcome = state.result?.kind === "victory" && state.result.winner === seat ? "victory" : state.result?.kind === "stalemate" ? "stalemate" : "defeat";
  const rounds = out ? out.round : state.round;
  return { outcome, rounds, cause: out?.cause ?? null, ...tally, score: scoreOf(outcome, rounds, tally.hqs, tally.destroyed, cfg) };
}
