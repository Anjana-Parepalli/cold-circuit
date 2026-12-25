import { POLICIES, type PolicyName } from "../ai/policy.ts";
import type { Config } from "../engine/config.ts";
import { randFrom, stream } from "../engine/rng.ts";
import { type GameEvent, apply } from "../engine/rules.ts";
import { type Action, type GameState, type MatchSetup, active, newMatch, observe } from "../engine/state.ts";

/** The AI's move for the active faction. A pure function of the state and the match seed, so a server can recompute it. */
export function aiAction(state: GameState, cfg: Config, seed: number, policy: PolicyName): Action {
  const me = active(state);
  return POLICIES[policy](observe(state), cfg, me, randFrom(stream(seed, "ai", state.turn, me)));
}

export type Watch = (state: GameState, events: GameEvent[], action: Action) => void;

/** Plays a whole match headlessly, one policy per seat. */
export function autoplay(setup: MatchSetup, seats: PolicyName[], watch?: Watch): GameState {
  let state = newMatch(setup);
  while (!state.result) {
    const action = aiAction(state, setup.cfg, setup.seed, seats[active(state)]);
    const next = apply(state, setup.cfg, action);
    watch?.(next.state, next.events, action);
    state = next.state;
  }
  return state;
}
