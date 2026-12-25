/** Words for things the rules only number. */
import type { EventId, RobotType, TechId } from "../engine/config.ts";
import type { GameEvent } from "../engine/rules.ts";
import type { Config } from "../engine/config.ts";
import type { Seat } from "../match/session.ts";

export const FACTIONS = ["Rust", "Cobalt", "Moss", "Plum"] as const;
export const SEATS: Record<Seat, { name: string; blurb: string }> = {
  human: { name: "Person", blurb: "Someone at this device" },
  warlord: { name: "Warlord", blurb: "Attacks early and often" },
  tycoon: { name: "Tycoon", blurb: "Mines first, fights later" },
  engineer: { name: "Engineer", blurb: "Researches, then brings Mortars" },
};
export const ROLE: Record<RobotType, string> = {
  harvester: "Extracts from the deposit it stands on. Builds factories.",
  raider: "Fast and strong next to its target.",
  mortar: "Hits from 2 to 5 tiles away, weaker beyond 3.",
  bulwark: "Tough. Shields itself and robots beside it.",
};
/** Short enough for a node of the technology tree. */
export const TECH_EFFECT: Record<TechId, string> = {
  mortar: "Unlocks the Mortar", rounds: "Attacks do 1 more damage", drills: "Harvesters extract 1 more", burners: "Upkeep costs 1 less fuel",
  treads: "Robots move 1 tile further", plating: "Robots take 1 less damage",
  pack: "Paired Raiders do 1 more damage", winter: "Weather cannot hurt you", longrange: "Mortars reach 1 tile further", walls: "Structures take 1 less damage", assembly: "Orders finish 1 cycle sooner",
};
export const WEATHER: Record<EventId, { name: string; effect: string }> = {
  clear: { name: "Clear", effect: "No effect" },
  blizzard: { name: "Blizzard", effect: "Robots move 1 tile less, Mortars reach 1 tile less" },
  coldsnap: { name: "Cold snap", effect: "Upkeep costs 2 more fuel" },
};

/** One line of the log, or null for things not worth a line. */
export function describe(e: GameEvent, cfg: Config): string | null {
  const who = (f: number) => FACTIONS[f], robot = (t: RobotType) => cfg.robots[t].name;
  switch (e.k) {
    case "move": return `${who(e.f)} moves a ${robot(e.robot)}${e.emergency ? " one tile without fuel" : ""}`;
    case "attack": {
      const target = e.target === "hq" ? "headquarters" : e.target === "factory" ? "factory" : robot(e.target);
      return `${who(e.f)}'s ${robot(e.robot)} ${e.destroyed ? "destroys" : "hits"} ${who(e.victim)}'s ${target} for ${e.damage}${e.shielded ? ", shielded" : ""}${e.salvage ? ` and salvages ${e.salvage} scrap` : ""}`;
    }
    case "boost": return `${who(e.f)} boosts a Harvester`;
    case "order": return `${who(e.f)} orders a ${robot(e.robot)}`;
    case "construct": return `${who(e.f)} builds a factory`;
    case "dismantle": return `${who(e.f)} dismantles a factory for ${e.refund} scrap`;
    case "recycle": return `${who(e.f)} recycles a ${robot(e.robot)} for ${e.refund} scrap`;
    case "research": return `${who(e.f)} researches ${cfg.techs[e.tech]!.name}`;
    case "pass": return `${who(e.f)} passes`;
    case "economy": return e.paid ? null : `${who(e.f)} cannot pay ${e.upkeep} fuel. Missed payments: ${e.starvation} of ${cfg.starvationLimit}`;
    case "depleted": return "A deposit runs dry";
    case "spawn": return `${who(e.f)}'s ${robot(e.robot)} is ready`;
    case "spawnBlocked": return `${who(e.f)}'s ${robot(e.robot)} waits for a free tile`;
    case "eliminated": return e.cause === "hq" ? `${who(e.f)} is out: headquarters destroyed. ${who(e.by!)} takes ${e.fuel} fuel and ${e.scrap} scrap` : `${who(e.f)} is out of fuel and out of the match`;
    case "round": return `Round ${e.round}, ${e.night ? "night" : "day"}. ${WEATHER[e.event].name}${e.event === "clear" ? "" : `: ${WEATHER[e.event].effect.toLowerCase()}`}`;
    case "result": return e.result.kind === "victory" ? `${who(e.result.winner)} is the last faction standing` : e.result.reason === "round limit" ? "The last round is over. Nobody wins" : "Everyone left ran out of fuel together. Nobody wins";
  }
}
