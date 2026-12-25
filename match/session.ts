/** The shared heart of every match, local or online: pure functions with no network, storage or clock. */
import type { RivalName } from "../ai/policy.ts";
import { CC2, CC3, type Config, RELEASE } from "../engine/config.ts";
import type { GameMap } from "../engine/grid.ts";
import type { MapName } from "../engine/maps.ts";
import type { Chance } from "../engine/rng.ts";
import { type GameEvent, IllegalAction, apply } from "../engine/rules.ts";
import { type Action, type GameState, active, newMatch } from "../engine/state.ts";
import { aiAction } from "./match.ts";
import { type Report, report } from "./report.ts";

/** Released rule sets. A match names one; it can never bring its own numbers. */
export const RULESETS: Record<string, Config> = { [CC2.version]: CC2, [CC3.version]: CC3, [RELEASE.version]: RELEASE };
export const CURRENT = RELEASE.version;

export type Seat = "human" | RivalName;
export interface Setup { v: string; map: MapName; seats: Seat[] }

/** A match in progress. `actions` holds the human choices only, in order; everything else can be recomputed. */
export interface Table { setup: Setup; state: GameState; actions: Action[] }

/** The state without the map, which never changes and is sent once. */
export type TurnView = Omit<GameState, "map">;
/** One faction's turn, ready to be shown. */
export interface Frame { f: number; action: Action; events: GameEvent[]; view: TurnView }
export interface Played { table: Table; frames: Frame[] }

export const rulesFor = (setup: Setup): Config => ({ ...RULESETS[setup.v], factions: setup.seats.length });
export const viewOf = ({ map: _map, ...view }: GameState): TurnView => view;

/** A match ends with a result, or when no human is left to play it. One without humans is only watched and runs to its result. */
export const isOver = ({ setup, state }: Table): boolean =>
  state.result !== null || (setup.seats.includes("human") && !setup.seats.some((seat, f) => seat === "human" && state.factions[f].alive));

function take(table: Table, action: Action, chance: Chance, frames: Frame[]): Table {
  const f = active(table.state), { state, events } = apply(table.state, rulesFor(table.setup), action, chance);
  frames.push({ f, action, events, view: viewOf(state) });
  return { ...table, state };
}

/** Plays rivals until a human must choose or the match is over. */
function settle(table: Table, chance: Chance, frames: Frame[]): Table {
  const cfg = rulesFor(table.setup);
  while (!isOver(table)) {
    const seat = table.setup.seats[active(table.state)];
    if (seat === "human") break;
    table = take(table, aiAction(table.state, cfg, chance, seat), chance, frames);
  }
  return table;
}

export function open(setup: Setup, chance: Chance): Played {
  const frames: Frame[] = [], state = newMatch({ cfg: rulesFor(setup), chance, map: setup.map });
  return { table: settle({ setup, state, actions: [] }, chance, frames), frames };
}

/** Applies one human action, then every rival turn up to the next human choice. Throws IllegalAction with the reason. */
export function step(table: Table, action: Action, chance: Chance): Played {
  if (isOver(table)) throw new IllegalAction("The match is over");
  const frames: Frame[] = [], next = take(table, action, chance, frames);
  return { table: settle({ ...next, actions: [...table.actions, action] }, chance, frames), frames };
}

/** Rebuilds a match from its human choices. Throws IllegalAction, naming the choice, when one does not fit. */
export function rebuild(setup: Setup, actions: Action[], chance: Chance): Played {
  let { table, frames } = open(setup, chance);
  actions.forEach((action, i) => {
    let next: Played;
    try { next = step(table, action, chance); } catch (e) { throw e instanceof IllegalAction ? new IllegalAction(`Action ${i + 1} is illegal: ${e.message}`) : e; }
    table = next.table;
    frames = frames.concat(next.frames);
  });
  return { table, frames };
}

/**
 * Replays a finished match and compares the end with the state that was reached live. This proves that the stored history
 * explains the result, not that the rules themselves are right.
 */
export function audit(table: Table, chance: Chance): { ok: boolean; report: Report } {
  const again = rebuild(table.setup, table.actions, chance);
  return {
    ok: isOver(again.table) && JSON.stringify(again.table.state) === JSON.stringify(table.state),
    report: report(table.setup, rulesFor(table.setup), again.frames, again.table.state),
  };
}

// ---------------------------------------------------------------- the boundary the interface sees

export interface Snapshot { rev: number; view: TurnView; over: boolean; report: Report | null }

/** What the interface needs from a match, wherever it runs. */
export interface MatchSession {
  readonly kind: "local" | "online";
  readonly setup: Setup;
  readonly map: GameMap;
  /** Turns played before the first human choice, or before this session was resumed if they are known. */
  readonly opening: Frame[];
  /** The view before `opening`, when the whole history is known. */
  readonly start: TurnView | null;
  now(): Snapshot;
  /** Resolves with everything that happened up to the next human choice. Rejects with a SessionError and no change. */
  act(action: Action): Promise<Frame[]>;
}

export type Trouble = "refused" | "stale" | "offline" | "gone";
export class SessionError extends Error {
  readonly kind: Trouble;
  constructor(kind: Trouble, message: string) { super(message); this.kind = kind; }
}
