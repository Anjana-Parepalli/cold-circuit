import type { Config, EventId } from "../engine/config.ts";
import type { PublicState } from "../engine/state.ts";
import { WEATHER } from "./text.ts";

/** The published chances for the coming round. The draw itself happens only when that round starts. */
export function Odds({ state, cfg }: { state: PublicState; cfg: Config }) {
  const round = state.round + 1, night = round % 2 === 0;
  if (state.result || round > cfg.maxRounds) return <div className="odds"><p>{state.result ? "The match is over" : "This is the last round"}</p></div>;
  const o = night ? cfg.events.night : cfg.events.day;
  const parts: [EventId, number][] = [["clear", 1 - o.blizzard - o.coldsnap], ["blizzard", o.blizzard], ["coldsnap", o.coldsnap]], pct = (v: number) => `${Math.round(v * 100)}%`;
  return <div className="odds">
    <p>Chances for <b>round {round}</b>, {night ? "night" : "day"}</p>
    <div className="bar" aria-hidden="true">{parts.map(([e, v]) => <i key={e} className={e} style={{ flexGrow: v }}>{pct(v)}</i>)}</div>
    <ul>{parts.map(([e, v]) => <li key={e} style={{ flexGrow: v }}><i className={e} aria-hidden="true" />{WEATHER[e].name}<span className="sr"> {pct(v)}</span></li>)}</ul>
  </div>;
}
