import { type Config, TECH_IDS, type TechId } from "../engine/config.ts";
import type { Faction } from "../engine/state.ts";
import { TECH_EFFECT } from "./text.ts";

interface Props { cfg: Config; me: Faction; own: boolean; onResearch: (t: TechId) => void }

/** Technologies from starters at the top to advanced ones below. The links come from the rules, not from this file. */
export function TechTree({ cfg, me, own, onResearch }: Props) {
  const below = (t: TechId | undefined) => TECH_IDS.filter((x) => cfg.techs[x].needs === t);
  const linked = TECH_IDS.some((t) => cfg.techs[t].needs);
  const branch = (t: TechId): React.ReactNode => {
    const d = cfg.techs[t], known = me.techs.includes(t), locked = !known && d.needs !== undefined && !me.techs.includes(d.needs), poor = me.scrap < d.cost, next = below(t);
    const status = known ? "Known" : locked ? `Needs ${cfg.techs[d.needs!].name}` : `${d.cost} scrap`;
    const inside = <><b>{d.name}</b><small>{TECH_EFFECT[t]}</small><span className="status">{status}{locked && <small>{d.cost} scrap</small>}</span></>;
    const look = `tech ${known ? "known" : locked ? "locked" : poor ? "poor" : "open"}`;
    return <li key={t}>
      {own && !known ? <button type="button" className={look} aria-disabled={locked || poor} title={d.blurb} onClick={() => onResearch(t)}>{inside}</button> : <div className={look} title={d.blurb}>{inside}</div>}
      {next.length > 0 && <><svg className={known ? "link lit" : "link"} viewBox="0 0 16 26" aria-label="leads to" role="img"><path d="M8 0v18" /><path className="tip" d="M2 16h12L8 26z" /></svg><ul>{next.map(branch)}</ul></>}
    </li>;
  };
  return <section className="techtree"><h2>Technology</h2>{linked && <p className="tier">Starters lead down to advanced technologies.</p>}<ul className="roots">{below(undefined).map(branch)}</ul></section>;
}
