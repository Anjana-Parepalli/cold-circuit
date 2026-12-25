/** All tunable numbers live here. They are provisional baselines (see DEVELOPMENT.md), not permanent rules. */
export type RobotType = "harvester" | "raider" | "mortar" | "bulwark";
export type TechId = "mortar" | "treads" | "drills" | "rounds" | "plating" | "burners" | "longrange" | "pack" | "walls" | "winter" | "assembly";
export type EventId = "clear" | "blizzard" | "coldsnap";
export type Resource = "fuel" | "scrap";

export interface RobotDef {
  name: string;
  hp: number;
  move: number;
  minRange: number;
  maxRange: number;
  damage: number;
  /** Damage drops by 1 per tile beyond this distance. */
  falloffFrom: number;
  scrap: number;
  cycles: number;
  extracts: boolean;
  shields: boolean;
  /** Technology that must be researched before this robot can be built. */
  needs: TechId | null;
}

export interface TechDef {
  name: string; cost: number; blurb: string;
  /** Technologies that must all be researched first. Rules before cc-3 have none. */
  needs?: TechId[];
}

export interface Config {
  version: string;
  size: number;
  factions: number;
  cyclesPerRound: number;
  maxRounds: number;
  start: { fuel: number; scrap: number; fleet: RobotType[] };
  passive: { fuel: number; scrap: number };
  upkeep: { hq: number; perRobot: number; escalationPer2Rounds: number; night: number; min: number };
  extraction: { rate: number; boost: number };
  fuelCost: { move: number; attack: number };
  starvationLimit: number;
  robotCap: number;
  robots: Record<RobotType, RobotDef>;
  hqHp: number;
  factory: { hp: number; scrap: number; cap: number; refund: number };
  shield: number;
  shieldCoversStructures: boolean;
  /** Technologies that exist under these rules. Older rules have fewer. */
  techs: Partial<Record<TechId, TechDef>>;
  /** Extra damage of a Raider that stands beside another Raider of its faction. It does not add up with more neighbours. */
  pack: number;
  /** Fraction of a robot's scrap price that goes to whoever destroys it in an attack. */
  salvage: number;
  /** Chance of each event for the coming round. The remainder is clear weather. */
  events: { day: { blizzard: number; coldsnap: number }; night: { blizzard: number; coldsnap: number } };
  blizzard: { mobility: number; range: number };
  coldsnapUpkeep: number;
  lootFraction: number;
  /** Fraction of its scrap price returned for taking apart one of your own robots; null forbids it. */
  recycleRefund: number | null;
  deposits: { homeFuel: number; homeScrap: number; fieldFuel: number; fieldScrap: number; fieldFuelCount: number; fieldScrapCount: number };
}

export const ROBOT_TYPES: RobotType[] = ["harvester", "raider", "mortar", "bulwark"];
export const TECH_IDS: TechId[] = ["mortar", "treads", "drills", "rounds", "plating", "burners", "pack", "winter", "longrange", "walls", "assembly"];

/** Rules cc-1: the first approved baseline, plus the recycling refund added after experiment X1. Kept unchanged as a reference point. */
export const BASELINE: Config = {
  version: "cc-1",
  size: 15,
  factions: 4,
  cyclesPerRound: 5,
  maxRounds: 15,
  start: { fuel: 40, scrap: 40, fleet: ["harvester", "raider", "bulwark"] },
  passive: { fuel: 3, scrap: 2 },
  upkeep: { hq: 1, perRobot: 1, escalationPer2Rounds: 1, night: 1, min: 1 },
  extraction: { rate: 4, boost: 2 },
  fuelCost: { move: 1, attack: 1 },
  starvationLimit: 5,
  robotCap: 8,
  robots: {
    harvester: { name: "Harvester", hp: 10, move: 3, minRange: 1, maxRange: 1, damage: 2, falloffFrom: 3, scrap: 20, cycles: 2, extracts: true, shields: false, needs: null },
    raider: { name: "Raider", hp: 14, move: 4, minRange: 1, maxRange: 1, damage: 5, falloffFrom: 3, scrap: 25, cycles: 2, extracts: false, shields: false, needs: null },
    mortar: { name: "Mortar", hp: 8, move: 2, minRange: 2, maxRange: 5, damage: 6, falloffFrom: 3, scrap: 40, cycles: 3, extracts: false, shields: false, needs: "mortar" },
    bulwark: { name: "Bulwark", hp: 20, move: 3, minRange: 1, maxRange: 1, damage: 2, falloffFrom: 3, scrap: 35, cycles: 3, extracts: false, shields: true, needs: null },
  },
  hqHp: 60,
  factory: { hp: 25, scrap: 50, cap: 2, refund: 0.5 },
  shield: 2,
  shieldCoversStructures: false,
  techs: {
    mortar: { name: "Ballistics", cost: 30, blurb: "Unlocks the Mortar, which hits from up to 5 tiles away." },
    treads: { name: "Ice Treads", cost: 30, blurb: "Every robot moves 1 tile further." },
    drills: { name: "Deep Drills", cost: 30, blurb: "Harvesters extract 1 more per cycle." },
    rounds: { name: "Heavy Rounds", cost: 35, blurb: "Every attack does 1 more damage." },
    plating: { name: "Plating", cost: 35, blurb: "Your robots take 1 less damage." },
    burners: { name: "Lean Burners", cost: 25, blurb: "Upkeep costs 1 less fuel per cycle." },
  },
  pack: 0,
  salvage: 0,
  events: { day: { blizzard: 0.15, coldsnap: 0.1 }, night: { blizzard: 0.3, coldsnap: 0.25 } },
  blizzard: { mobility: 1, range: 1 },
  coldsnapUpkeep: 2,
  lootFraction: 0.5,
  recycleRefund: 0.5,
  deposits: { homeFuel: 60, homeScrap: 60, fieldFuel: 80, fieldScrap: 60, fieldFuelCount: 4, fieldScrapCount: 3 },
};

/** Rules cc-2 (experiment X3, owner decision D1). Kept unchanged: earlier experiments, stored matches and records name it. */
export const CC2: Config = {
  ...BASELINE,
  version: "cc-2",
  hqHp: 50,
  deposits: { ...BASELINE.deposits, homeFuel: 40, fieldFuel: 160 },
};

/** Rules cc-3 (owner decision after the first playtest): the six technologies of cc-2, linked in three pairs. Kept unchanged. */
export const CC3: Config = {
  ...CC2,
  version: "cc-3",
  techs: {
    ...CC2.techs,
    mortar: { ...CC2.techs.mortar!, name: "Ballistics I" },
    rounds: { ...CC2.techs.rounds!, name: "Ballistics II", needs: ["mortar"] },
    burners: { ...CC2.techs.burners!, needs: ["drills"] },
    plating: { ...CC2.techs.plating!, needs: ["treads"] },
  },
};

/**
 * Rules cc-4: the current experimental configuration (owner decisions after the second playtest). Longer matches, five more
 * technologies, tougher Raiders that fight better side by side, and scrap from destroyed robots. Not final balance.
 */
export const RELEASE: Config = {
  ...CC3,
  version: "cc-4",
  maxRounds: 25,
  robots: { ...CC3.robots, raider: { ...CC3.robots.raider, hp: 15 } },
  pack: 1,
  salvage: 0.25,
  techs: {
    ...CC3.techs,
    pack: { name: "Pack Tactics", cost: 40, blurb: "Raiders beside another of your Raiders do 1 more damage, on top of the usual bonus.", needs: ["rounds", "plating"] },
    winter: { name: "Winter Gear", cost: 40, blurb: "Blizzards no longer slow your robots or shorten your Mortars' reach, and cold snaps cost you nothing.", needs: ["plating", "burners"] },
    longrange: { name: "Ballistics III", cost: 45, blurb: "Mortars reach 1 tile further.", needs: ["rounds"] },
    walls: { name: "Reinforced Walls", cost: 35, blurb: "Your headquarters and factories take 1 less damage.", needs: ["plating"] },
    assembly: { name: "Rapid Assembly", cost: 45, blurb: "New orders finish 1 cycle sooner.", needs: ["burners"] },
  },
};
