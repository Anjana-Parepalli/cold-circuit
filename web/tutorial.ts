/**
 * The guided practice match: a normal match with a fixed seed. Every lesson that asks for an action asks for exactly one,
 * so the match always unfolds the same way. `tests/tutorial.test.ts` plays it and checks what the texts promise.
 */
import type { Config } from "../engine/config.ts";
import { type Action, type GameState, forecast } from "../engine/state.ts";
import type { Replay } from "../match/replay.ts";
import { CURRENT } from "../match/session.ts";

export const PRACTICE: Replay = { format: 2, v: CURRENT, seed: 577, map: "basin", seats: ["human", "tycoon", "engineer"], actions: [] };

/** Parts of the page a lesson can point at. */
export type Spot = "turn" | "reserves" | "weather" | "factions" | "info" | "rules" | "coach";
/** A pink arrow beside a part of the page. `along` is where it stands on the edge, from 0 to 1; `narrow` the same on small screens. */
export interface Pointer { target: string; from: "above" | "below" | "left" | "right"; along?: number; narrow?: number }
export interface Lesson {
  title: string; text: string | ((s: GameState, cfg: Config) => string);
  spot?: Spot;
  /** The one action that completes this lesson. */
  want?: Action;
  /** Completed by looking at any rival. */
  look?: true;
  /** Shown while the rivals answer. */
  after?: string;
}

const HARVESTER = 4, RAIDER = 5, NEW_HARVESTER = 13, HQ = 1;
export const LESSONS: Lesson[] = [
  { title: "Welcome to Cold Circuit", spot: "coach", text: "You lead Rust, the orange faction, against two AI rivals. Be the last faction standing: destroy their headquarters (HQ), or stay fuelled until the others run dry. The pink arrows show you where to look or click." },
  { title: "One action per turn", spot: "turn", text: "The bar above the map says whose turn it is. When it is yours, your pieces glow and you choose one action: move, attack, order a robot, research and so on. Then every rival does the same." },
  { title: "Fuel keeps you alive", spot: "reserves", text: (s, cfg) => { const next = forecast(s, cfg, 0); return `At the end of this cycle you gain ${next.fuel} fuel and pay ${next.upkeep} for upkeep, so you are slowly running dry. A faction that has missed ${cfg.starvationLimit} payments is out.`; } },
  { title: "Mine some fuel", want: { t: "move", unit: HARVESTER, to: 86 }, text: (_, cfg) => `Click your Harvester (H), then the fuel deposit with the orange drop. It extracts ${cfg.extraction.rate} fuel at the end of every cycle it stands there.`,
    after: "Now each rival takes one action. That completes a cycle, and your Harvester delivers its first fuel." },
  { title: "Order a second Harvester", want: { t: "build", site: HQ, robot: "harvester" }, text: (_, cfg) => `Press Harvester under Headquarters. It costs ${cfg.robots.harvester.scrap} scrap and is ready in ${cfg.robots.harvester.cycles} cycles. Every robot also adds 1 fuel to your upkeep.`,
    after: "Your order is under way. The number on your HQ counts the cycles left." },
  { title: "Send out your Raider", want: { t: "move", unit: RAIDER, to: 23 }, text: (_, cfg) => `Click your Raider (R), then the tile under the arrow, next to Cobalt's Harvester. Every move and every attack costs ${cfg.fuelCost.move} fuel.`,
    after: "Your new Harvester appears beside your HQ at the end of this cycle." },
  { title: "Attack", want: { t: "attack", unit: RAIDER, target: 22 }, text: "Click your Raider, then Cobalt's Harvester. The number beside a target is the damage it will take. Nothing hits back at once, but its owner may answer in its own turn." },
  { title: "Finish the job", want: { t: "attack", unit: RAIDER, target: 22 }, text: "Attack the same Harvester again. Destroying a robot pays you a quarter of its scrap price, and Cobalt loses its fuel supply.",
    after: "Cobalt's Harvester is destroyed, and you salvaged some scrap." },
  { title: "A blizzard rolls in", spot: "weather", text: (_, cfg) => `${cfg.cyclesPerRound} cycles make a round, and every round has its own weather. This blizzard slows all robots by 1 tile. The coloured bar shows the chances for the next round, so you can plan ahead.` },
  { title: "Collect scrap", want: { t: "move", unit: NEW_HARVESTER, to: 73 }, text: "Scrap pays for robots and technology. Click your new Harvester, then the scrap deposit with the grey gear.",
    after: "From now on this Harvester brings in scrap every cycle." },
  { title: "Research", want: { t: "research", tech: "drills" }, text: (_, cfg) => `The technology tree starts at the top, and arrows lead down to what each one unlocks. Choose Deep Drills for ${cfg.techs.drills!.cost} scrap: all your Harvesters then extract 1 more.`,
    after: "Research takes effect at once." },
  { title: "Study your rivals", spot: "factions", look: true, text: "Click Cobalt or Moss in the turn order, or any of their pieces on the map." },
  { title: "Nothing is hidden", spot: "info", text: "You can see every rival's reserves, orders and technology. A rival that is low on fuel is close to falling." },
  { title: "You are ready", spot: "rules", text: "Upkeep keeps growing, so keep finding fuel. Later you can build factories, boost a Harvester, or recycle a robot you cannot feed. \"How to play\" lists every rule. This practice match is not saved." },
];

const POINTERS: Record<Spot | "build" | "research", Pointer[]> = {
  turn: [{ target: ".turnbar .who", from: "below" }],
  reserves: [{ target: ".reserves", from: "right" }],
  weather: [{ target: ".weather", from: "above", along: 0.9 }, { target: ".odds ul", from: "above", along: 0.2 }],
  factions: [{ target: ".factions tbody tr:not(.shown)", from: "right" }],
  info: [{ target: ".info .reserves", from: "right", narrow: 0.56 }],
  coach: [{ target: ".coach", from: "below", along: 0.42, narrow: 0.5 }],
  rules: [{ target: ".howto", from: "below", along: 0.15 }],
  build: [{ target: ".info button.guide", from: "left" }],
  research: [{ target: ".info button.guide", from: "right" }],
};
const NONE: Pointer[] = [];
/** The arrows of a lesson outside the map. A lesson without any asks for a click on the map, where the board draws the arrow. */
export const pointersOf = (l: Lesson): Pointer[] => (l.spot ? POINTERS[l.spot] : l.want?.t === "build" || l.want?.t === "research" ? POINTERS[l.want.t] : NONE);

/** The tile the arrow points at: first the robot to choose, then where it should go. */
export function arrowAt(want: Action | undefined, picked: number | null, s: GameState): number | null {
  if (want?.t !== "move" && want?.t !== "attack") return null;
  if (picked !== want.unit) return s.robots.find((r) => r.id === want.unit)?.pos ?? null;
  return want.t === "move" ? want.to : want.target;
}
