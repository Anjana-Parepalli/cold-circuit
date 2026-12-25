import { POLICIES, type PolicyName } from "../ai/policy.ts";
import type { Config } from "../engine/config.ts";
import type { Chance } from "../engine/rng.ts";
import { type GameEvent, apply } from "../engine/rules.ts";
import { type Action, type GameState, type MatchSetup, active, newMatch } from "../engine/state.ts";

/** The AI's move for the active faction. A pure function of the state and the match's source of chance, so a replay recomputes it exactly. */
export function aiAction(state: GameState, cfg: Config, chance: Chance, policy: PolicyName): Action {
  const me = active(state);
  return POLICIES[policy](state, cfg, me, chance.rand("ai", state.turn, me));
}

export type Watch = (state: GameState, events: GameEvent[], action: Action) => void;

/** Plays a whole match headlessly, one policy per seat. */
export function autoplay(setup: MatchSetup, seats: PolicyName[], watch?: Watch): GameState {
  let state = newMatch(setup);
  while (!state.result) {
    const action = aiAction(state, setup.cfg, setup.chance, seats[active(state)]);
    const next = apply(state, setup.cfg, action, setup.chance);
    watch?.(next.state, next.events, action);
    state = next.state;
  }
  return state;
}
