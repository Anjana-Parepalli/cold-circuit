import { useRef } from "react";
import { type Config, ROBOT_TYPES, TECH_IDS } from "../engine/config.ts";
import { RobotIcon } from "./Board.tsx";
import { ROLE } from "./text.ts";

/** Every number here comes from the rules themselves. */
export function Rules({ cfg, f = 0 }: { cfg: Config; f?: number }) {
  const ref = useRef<HTMLDialogElement>(null), pct = (v: number) => `${Math.round(v * 100)}%`;
  return <>
    <button type="button" className="howto" onClick={() => ref.current!.showModal()}>How to play</button>
    <dialog ref={ref} className="rules" aria-label="How to play" onClick={(e) => { if (e.target === ref.current) ref.current!.close(); }}>
      <div>
        <header><h2>How to play</h2><button type="button" onClick={() => ref.current!.close()}>Close</button></header>
        <p><b>Goal.</b> Be the last faction standing. A faction is out when its headquarters is destroyed or when it has missed {cfg.starvationLimit} fuel payments. If several are left after round {cfg.maxRounds}, or the last ones starve together, nobody wins.</p>
        <p><b>Your turn.</b> Take one action: move, attack, build, research, boost, construct, recycle, dismantle or pass. When every faction has acted, the cycle ends. {cfg.cyclesPerRound} cycles make a round.</p>
        <p><b>End of a cycle.</b> You receive {cfg.passive.fuel} fuel and {cfg.passive.scrap} scrap, plus {cfg.extraction.rate} from each deposit with your Harvester on it. Then you pay upkeep in fuel: {cfg.upkeep.hq} for the headquarters, {cfg.upkeep.perRobot} per robot, 1 more for every two rounds played, {cfg.upkeep.night} at night and {cfg.coldsnapUpkeep} in a cold snap.</p>
        <p><b>Running dry.</b> If you cannot pay, production stops and a missed payment is counted. Each payment you make takes one off again. Without fuel, a robot can still move one tile per action but cannot attack.</p>
        <p><b>Moving and fighting.</b> A move or an attack costs {cfg.fuelCost.move} fuel. Robots and structures block everyone. Nothing hits back, and damage is never random.{cfg.pack > 0 && ` A Raider beside another of your Raiders does ${cfg.pack} more damage.`}{cfg.salvage > 0 && ` Destroying a robot gives you ${pct(cfg.salvage)} of its scrap price.`}</p>
        <p><b>Conquest.</b> Destroying a headquarters removes that faction and gives you half of its reserves.</p>
        <p><b>Factories.</b> A Harvester can build one on a free tile beside it for {cfg.factory.scrap} scrap, up to {cfg.factory.cap}. Each one produces robots like the headquarters does. You can have {cfg.robotCap} robots, orders included.</p>
        <p><b>Weather.</b> It is drawn when a round starts. By day: {pct(cfg.events.day.blizzard)} blizzard, {pct(cfg.events.day.coldsnap)} cold snap. At night: {pct(cfg.events.night.blizzard)} and {pct(cfg.events.night.coldsnap)}. In a blizzard robots move {cfg.blizzard.mobility} tile less and Mortars reach {cfg.blizzard.range} tile less.</p>
        <table><thead><tr><th colSpan={2}>Robot</th><th>Health</th><th>Moves</th><th>Range</th><th>Damage</th><th>Scrap</th><th>Cycles</th></tr></thead><tbody>
          {ROBOT_TYPES.map((t) => { const d = cfg.robots[t]; return <tr key={t}><td><RobotIcon type={t} f={f} /></td><td><b>{d.name}</b> {ROLE[t]}{d.needs && ` Needs ${cfg.techs[d.needs]!.name}.`}</td><td>{d.hp}</td><td>{d.move}</td><td>{d.minRange === d.maxRange ? d.minRange : `${d.minRange} to ${d.maxRange}`}</td><td>{d.damage}</td><td>{d.scrap}</td><td>{d.cycles}</td></tr>; })}
        </tbody></table>
        <table><thead><tr><th>Technology</th><th>Effect</th><th>Needs</th><th>Scrap</th></tr></thead><tbody>{TECH_IDS.map((t) => { const d = cfg.techs[t]; return d && <tr key={t}><td><b>{d.name}</b></td><td>{d.blurb}</td><td>{d.needs ? d.needs.map((n) => cfg.techs[n]!.name).join(" and ") : "Nothing"}</td><td>{d.cost}</td></tr>; })}</tbody></table>
        <p><b>Keyboard.</b> Focus the map, move the cursor with the arrow keys, press Enter to choose and Escape to let go.</p>
      </div>
    </dialog>
  </>;
}
