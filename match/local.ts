/** A match on this device, for one or more people. Its randomness is only a seed, so its results are never treated as verified. */
import { seeded } from "../engine/rng.ts";
import { IllegalAction } from "../engine/rules.ts";
import { newMatch } from "../engine/state.ts";
import type { Replay } from "./replay.ts";
import type { Report } from "./report.ts";
import { type Frame, type MatchSession, SessionError, audit, isOver, rebuild, rulesFor, step, viewOf } from "./session.ts";

export type LocalSession = MatchSession & { readonly kind: "local"; replay(): Replay };

/** Starts a match, or continues one by replaying the choices it already holds. */
export function localSession(replay: Replay): LocalSession {
  const { v, map, seats, seed } = replay, setup = { v, map, seats }, chance = seeded(seed);
  const first = newMatch({ cfg: rulesFor(setup), chance, map });
  const played = rebuild(setup, replay.actions, chance), opening: Frame[] = played.frames;
  let table = played.table, summary: Report | null = null;
  return {
    kind: "local", setup, map: first.map, opening, start: viewOf(first),
    now: () => ({ rev: table.actions.length, view: viewOf(table.state), over: isOver(table), report: isOver(table) ? (summary ??= audit(table, chance).report) : null }),
    async act(action) {
      try {
        const next = step(table, action, chance);
        table = next.table;
        return next.frames;
      } catch (e) {
        if (e instanceof IllegalAction) throw new SessionError("refused", e.message);
        throw e;
      }
    },
    replay: () => ({ format: 2, v, seed, map, seats, actions: table.actions }),
  };
}
