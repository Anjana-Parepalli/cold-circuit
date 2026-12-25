import type { PolicyName } from "../ai/policy.ts";
import { BASELINE, CC2, CC3, type Config, RELEASE } from "../engine/config.ts";

export interface Cell {
  name: string; cfg: Config; seats: PolicyName[]; seeds: [number, number];
  /** "every" plays each seed on all four maps. Without it the map is the seed modulo 4, as in X1 to X4. */
  maps?: "every";
  /** "keyed" draws randomness the way the server does, from a key made of the seed. */
  chance?: "keyed";
}
export type Patch = (c: Config) => void;

const MIXED: PolicyName[] = ["warlord", "tycoon", "engineer", "engineer"];
export function cell(name: string, patch: Patch, seeds: [number, number] = [1000, 1024], seats = MIXED, base = BASELINE): Cell {
  const cfg = structuredClone(base);
  patch(cfg);
  return { name, cfg, seats, seeds };
}
const fuel = (home: number, passive: number, start = 40): Patch => (c) => { c.deposits.homeFuel = home; c.passive.fuel = passive; c.start.fuel = start; };

const noFactories: Patch = (c) => { c.factory.cap = 0; };
const everyMap = (c: Cell): Cell => ({ ...c, maps: "every" });
const TURTLE: PolicyName[] = ["turtle", "warlord", "tycoon", "engineer"];

export const PLANS: Record<string, () => Cell[]> = {
  // Factory ablation. The "off" cells exist for this measurement only; no released rules switch factories off.
  "x5-factories": () => [
    everyMap(cell("mixed, factories on", () => {}, [6000, 6050], MIXED, CC2)),
    everyMap(cell("mixed, factories off", noFactories, [6000, 6050], MIXED, CC2)),
    everyMap(cell("one turtle, factories on", () => {}, [6000, 6050], TURTLE, CC2)),
    everyMap(cell("one turtle, factories off", noFactories, [6000, 6050], TURTLE, CC2)),
  ],
  // Linked technologies: cc-3 against cc-2, with the same AI weights and research wishes.
  "x8-techtree": () => [
    everyMap(cell("mixed, cc-2", () => {}, [8000, 8050], MIXED, CC2)),
    everyMap(cell("mixed, cc-3", () => {}, [8000, 8050], MIXED, CC3)),
    everyMap(cell("one turtle, cc-2", () => {}, [8000, 8050], TURTLE, CC2)),
    everyMap(cell("one turtle, cc-3", () => {}, [8000, 8050], TURTLE, CC3)),
  ],
  // The second playtest's rule changes together: cc-4 against cc-3.
  "x9-bundle": () => [
    everyMap(cell("mixed, cc-3", () => {}, [10000, 10050], MIXED, CC3)),
    everyMap(cell("mixed, cc-4", () => {}, [10000, 10050], MIXED, RELEASE)),
    everyMap(cell("one turtle, cc-3", () => {}, [10000, 10050], TURTLE, CC3)),
    everyMap(cell("one turtle, cc-4", () => {}, [10000, 10050], TURTLE, RELEASE)),
  ],
  // The same changes one at a time, on the same seeds as the first arm of x9-bundle.
  "x9-single": () => [
    everyMap(cell("only 25 rounds", (c) => { c.maxRounds = RELEASE.maxRounds; }, [10000, 10050], MIXED, CC3)),
    everyMap(cell("only raiders", (c) => { c.robots.raider.hp = RELEASE.robots.raider.hp; c.pack = RELEASE.pack; }, [10000, 10050], MIXED, CC3)),
    everyMap(cell("only salvage", (c) => { c.salvage = RELEASE.salvage; }, [10000, 10050], MIXED, CC3)),
    everyMap(cell("only technologies", (c) => { c.techs = RELEASE.techs; }, [10000, 10050], MIXED, CC3)),
  ],
  // Randomness migration: the same rules and players, seeded against keyed.
  "k1-keyed": () => [
    everyMap(cell("seeded", () => {}, [7000, 7050], MIXED, CC2)),
    everyMap({ ...cell("keyed", () => {}, [7000, 7050], MIXED, CC2), chance: "keyed" }),
  ],
  "x1-economy": () => [
    cell("baseline", () => {}),
    cell("home fuel 100", fuel(100, 3)),
    cell("passive fuel 4", fuel(60, 4)),
    cell("passive fuel 4, start 60", fuel(60, 4, 60)),
    cell("passive fuel 5", fuel(60, 5)),
    cell("night upkeep 0", (c) => { c.upkeep.night = 0; }),
    cell("no escalation", (c) => { c.upkeep.escalationPer2Rounds = 0; }),
  ],
  "x1-siege": () => [
    ...[30, 45, 60, 80].map((hp) => cell(`HQ ${hp}`, (c) => { c.hqHp = hp; })),
    cell("raider damage 4", (c) => { c.robots.raider.damage = 4; }),
    cell("raider move 3", (c) => { c.robots.raider.move = 3; }),
  ],
  "x1-map": () => [13, 15, 17, 19].map((size) => cell(`size ${size}`, (c) => { c.size = size; })),
  "x1-cap": () => [4, 6, 8, 12].map((cap) => cell(`cap ${cap}`, (c) => { c.robotCap = cap; })),
  // Confirmation of the released rules on seeds that no tuning run has used.
  "x4-confirm": () => [
    cell("mixed", () => {}, [5000, 5100], MIXED, CC2),
    cell("one turtle", () => {}, [5000, 5100], ["turtle", "warlord", "tycoon", "engineer"], CC2),
    cell("four turtles", () => {}, [5000, 5060], ["turtle", "turtle", "turtle", "turtle"], CC2),
    cell("identical engineers", () => {}, [5000, 5300], ["engineer", "engineer", "engineer", "engineer"], CC2),
  ],
  // Fuel placement × passive fuel × HQ health, each with a mixed table and a table holding one turtle.
  "x3-grid": () => [80, 120, 160].flatMap((field) => [40, 60].flatMap((home) => [3, 4, 5].flatMap((passive) => [40, 50].flatMap((hp) => {
    const patch: Patch = (c) => { fuel(home, passive)(c); c.deposits.fieldFuel = field; c.hqHp = hp; };
    const name = `field ${field} home ${home} passive ${passive} HQ ${hp}`;
    return [cell(name, patch, [1100, 1112]), cell(name + " +turtle", patch, [1100, 1112], ["turtle", "warlord", "tycoon", "engineer"])];
  })))),
  "x2-recycle": () => [
    cell("no recycling", (c) => { c.recycleRefund = null; }),
    cell("recycling", () => {}),
    cell("no recycling, passive fuel 5", (c) => { fuel(60, 5)(c); c.recycleRefund = null; }),
    cell("recycling, passive fuel 5", fuel(60, 5)),
  ],
  "x1-turtle": () => [
    cell("one turtle, baseline", () => {}, [1000, 1024], ["turtle", "warlord", "tycoon", "engineer"]),
    cell("one turtle, passive fuel 5", fuel(60, 5), [1000, 1024], ["turtle", "warlord", "tycoon", "engineer"]),
    cell("four turtles, baseline", () => {}, [1000, 1016], ["turtle", "turtle", "turtle", "turtle"]),
    cell("four turtles, passive fuel 5", fuel(60, 5), [1000, 1016], ["turtle", "turtle", "turtle", "turtle"]),
  ],
};
