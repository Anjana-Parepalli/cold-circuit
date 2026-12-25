import { type Config, type EventId, ROBOT_TYPES, type RobotType, TECH_IDS, type TechId } from "./config.ts";
import { distances, manhattan, neighbours, passable, pathTo } from "./grid.ts";
import type { Chance } from "./rng.ts";
import {
  type Action, type GameState, type PublicState, type Result, type Robot, type Site,
  active, buildCycles, extractionFor, fleetSize, has, isNight, liveDeposit, occupied, pending, robotAt, siteAt, upkeep,
} from "./state.ts";

/** Everything that happened, in order. Drives the log and the animations; never needed to rebuild state. */
export type GameEvent =
  | { k: "move"; f: number; unit: number; robot: RobotType; path: number[]; emergency: boolean }
  | { k: "attack"; f: number; unit: number; robot: RobotType; from: number; to: number; victim: number; target: RobotType | "hq" | "factory"; damage: number; shielded: boolean; destroyed: boolean; /** Scrap taken from a destroyed robot. */ salvage: number }
  | { k: "boost"; f: number; pos: number }
  | { k: "order"; f: number; site: number; pos: number; robot: RobotType }
  | { k: "construct"; f: number; pos: number }
  | { k: "dismantle"; f: number; pos: number; refund: number }
  | { k: "recycle"; f: number; pos: number; robot: RobotType; refund: number }
  | { k: "research"; f: number; tech: TechId }
  | { k: "pass"; f: number }
  | { k: "economy"; f: number; fuel: number; scrap: number; upkeep: number; paid: boolean; starvation: number }
  | { k: "depleted"; pos: number }
  | { k: "spawn"; f: number; pos: number; robot: RobotType; unit: number }
  | { k: "spawnBlocked"; f: number; pos: number; robot: RobotType }
  | { k: "eliminated"; f: number; cause: "hq" | "starved"; by: number | null; fuel: number; scrap: number }
  | { k: "round"; round: number; night: boolean; event: EventId }
  | { k: "result"; result: Result };

// ---------------------------------------------------------------- derived capabilities

export function mobility(s: PublicState, cfg: Config, r: Robot): number {
  const m = cfg.robots[r.type].move + (has(s, r.owner, "treads") ? 1 : 0) - (s.event === "blizzard" && !has(s, r.owner, "winter") ? cfg.blizzard.mobility : 0);
  return Math.max(1, m);
}

/** How far a robot may move right now, after fuel: 0 fuel leaves one free emergency step. */
export function moveBudget(s: PublicState, cfg: Config, r: Robot): number {
  const fuel = s.factions[r.owner].fuel;
  if (fuel >= cfg.fuelCost.move) return mobility(s, cfg, r);
  return fuel === 0 ? 1 : 0;
}

/**
 * The single source of movement truth: steps to every tile the robot could stop on (-1 elsewhere).
 * Every other robot and structure blocks, whoever owns it.
 */
export function reachable(s: PublicState, cfg: Config, r: Robot, budget = moveBudget(s, cfg, r)): Int16Array {
  const taken = new Set<number>();
  for (const o of s.robots) if (o.id !== r.id) taken.add(o.pos);
  for (const o of s.sites) taken.add(o.pos);
  return distances(s.map, r.pos, (p) => taken.has(p), budget);
}

export function attackRange(s: PublicState, cfg: Config, r: Robot): [number, number] {
  const d = cfg.robots[r.type], mortar = r.type === "mortar";
  const cut = mortar && s.event === "blizzard" && !has(s, r.owner, "winter") ? cfg.blizzard.range : 0;
  return [d.minRange, Math.max(d.minRange, d.maxRange + (mortar && has(s, r.owner, "longrange") ? 1 : 0) - cut)];
}

export function inRange(s: PublicState, cfg: Config, r: Robot, target: number, from = r.pos): boolean {
  const [lo, hi] = attackRange(s, cfg, r), d = manhattan(from, target, s.map.size);
  return d >= lo && d <= hi;
}

/** True when a friendly Bulwark stands on or beside the tile. */
export function shielded(s: PublicState, cfg: Config, owner: number, pos: number): boolean {
  return s.robots.some((r) => r.owner === owner && cfg.robots[r.type].shields && manhattan(r.pos, pos, s.map.size) <= 1);
}

/** What a Raider gains from another Raider of its faction beside the tile it attacks from. */
export function packBonus(s: PublicState, cfg: Config, r: Robot, from = r.pos): number {
  if (r.type !== "raider" || !cfg.pack || !s.robots.some((o) => o.id !== r.id && o.owner === r.owner && o.type === "raider" && manhattan(o.pos, from, s.map.size) === 1)) return 0;
  return cfg.pack + (has(s, r.owner, "pack") ? 1 : 0);
}

/** Damage before distance and the target's protection. */
export const power = (s: PublicState, cfg: Config, r: Robot, from = r.pos): number => cfg.robots[r.type].damage + (has(s, r.owner, "rounds") ? 1 : 0) + packBonus(s, cfg, r, from);

export function damageTo(s: PublicState, cfg: Config, attacker: Robot, target: Robot | Site, from = attacker.pos): number {
  const def = cfg.robots[attacker.type], isRobot = "type" in target;
  const dist = manhattan(from, target.pos, s.map.size);
  let dmg = power(s, cfg, attacker, from) - Math.max(0, dist - def.falloffFrom);
  if ((isRobot || cfg.shieldCoversStructures) && shielded(s, cfg, target.owner, target.pos)) dmg -= cfg.shield;
  if (has(s, target.owner, isRobot ? "plating" : "walls")) dmg -= 1;
  return Math.max(1, dmg);
}

// ---------------------------------------------------------------- legality

export function canBuild(s: PublicState, cfg: Config, f: number, type: RobotType): string | null {
  const def = cfg.robots[type], me = s.factions[f];
  if (def.needs && !me.techs.includes(def.needs)) return `${def.name} needs ${cfg.techs[def.needs]!.name} research`;
  if (me.scrap < def.scrap) return `Needs ${def.scrap} scrap, you have ${me.scrap}`;
  if (fleetSize(s, f) + pending(s, f) >= cfg.robotCap) return `Robot limit reached (${cfg.robotCap}, including orders)`;
  return null;
}

/** Returns the reason an action is illegal for the active faction, or null when it is legal. */
export function validate(s: PublicState, cfg: Config, a: Action): string | null {
  if (s.result) return "The match is over";
  const f = active(s), me = s.factions[f];
  const unitOf = (id: number) => s.robots.find((r) => r.id === id && r.owner === f);
  const siteOf = (id: number) => s.sites.find((x) => x.id === id && x.owner === f);
  const tile = (p: unknown): p is number => Number.isInteger(p) && (p as number) >= 0 && (p as number) < s.map.terrain.length;
  switch (a?.t) {
    case "pass": return null;
    case "move": {
      const r = unitOf(a.unit);
      if (!r) return "Not your robot";
      if (!tile(a.to) || a.to === r.pos) return "Pick another tile";
      const budget = moveBudget(s, cfg, r);
      if (budget === 0) return "Not enough fuel to move";
      return reachable(s, cfg, r, budget)[a.to] > 0 ? null : "Out of reach or blocked";
    }
    case "attack": {
      const r = unitOf(a.unit);
      if (!r) return "Not your robot";
      if (!tile(a.target)) return "Pick a target";
      if (me.fuel < cfg.fuelCost.attack) return "Attacking needs fuel";
      const target = robotAt(s, a.target) ?? siteAt(s, a.target);
      if (!target) return "Nothing to attack there";
      if (target.owner === f) return "That one is yours";
      return inRange(s, cfg, r, a.target) ? null : "Out of range";
    }
    case "boost": {
      const r = unitOf(a.unit);
      if (!r || !cfg.robots[r.type].extracts) return "Only a Harvester can boost";
      const i = liveDeposit(s, r.pos);
      if (i < 0 || s.map.deposits[i].kind !== "fuel") return "Boosting needs a fuel deposit under the Harvester";
      return r.boosted ? "Already boosted for this cycle" : null;
    }
    case "build": {
      const site = siteOf(a.site);
      if (!site) return "Not your site";
      if (!ROBOT_TYPES.includes(a.robot)) return "Unknown robot";
      if (site.order) return "This site is busy";
      return canBuild(s, cfg, f, a.robot);
    }
    case "construct": {
      const r = unitOf(a.unit);
      if (!r || !cfg.robots[r.type].extracts) return "Only a Harvester can build a factory";
      if (me.scrap < cfg.factory.scrap) return `Needs ${cfg.factory.scrap} scrap, you have ${me.scrap}`;
      if (s.sites.filter((x) => x.owner === f && x.kind === "factory").length >= cfg.factory.cap) return `Factory limit reached (${cfg.factory.cap})`;
      if (!tile(a.at) || !passable(s.map, a.at) || manhattan(r.pos, a.at, s.map.size) !== 1) return "Pick a free tile beside the Harvester";
      if (occupied(s, a.at)) return "That tile is occupied";
      return liveDeposit(s, a.at) >= 0 ? "Factories cannot cover a live deposit" : null;
    }
    case "dismantle": {
      const site = siteOf(a.site);
      if (!site) return "Not your site";
      return site.kind === "factory" ? null : "The headquarters cannot be dismantled";
    }
    case "recycle":
      if (cfg.recycleRefund === null) return "Robots cannot be recycled";
      return unitOf(a.unit) ? null : "Not your robot";
    case "research": {
      const def = TECH_IDS.includes(a.tech) ? cfg.techs[a.tech] : undefined;
      if (!def) return "Unknown technology";
      if (me.techs.includes(a.tech)) return "Already researched";
      const first = (def.needs ?? []).filter((t) => !me.techs.includes(t));
      if (first.length) return `Needs ${first.map((t) => cfg.techs[t]!.name).join(" and ")} first`;
      return me.scrap >= def.cost ? null : `Needs ${def.cost} scrap, you have ${me.scrap}`;
    }
    default: return "Unknown action";
  }
}

/** Every legal action of the active faction. `validate` accepts exactly these. */
export function legalActions(s: PublicState, cfg: Config): Action[] {
  if (s.result) return [];
  const f = active(s), me = s.factions[f], out: Action[] = [{ t: "pass" }];
  const add = (a: Action) => { if (validate(s, cfg, a) === null) out.push(a); };
  const foes = [...s.robots, ...s.sites].filter((e) => e.owner !== f);
  for (const r of s.robots) {
    if (r.owner !== f) continue;
    if (moveBudget(s, cfg, r) > 0) reachable(s, cfg, r).forEach((d, to) => { if (d > 0) out.push({ t: "move", unit: r.id, to }); });
    if (me.fuel >= cfg.fuelCost.attack) for (const e of foes) if (inRange(s, cfg, r, e.pos)) out.push({ t: "attack", unit: r.id, target: e.pos });
    add({ t: "recycle", unit: r.id });
    if (cfg.robots[r.type].extracts) {
      add({ t: "boost", unit: r.id });
      if (me.scrap >= cfg.factory.scrap) for (const at of neighbours(r.pos, s.map.size)) add({ t: "construct", unit: r.id, at });
    }
  }
  for (const site of s.sites) {
    if (site.owner !== f) continue;
    if (!site.order) for (const robot of ROBOT_TYPES) add({ t: "build", site: site.id, robot });
    add({ t: "dismantle", site: site.id });
  }
  for (const tech of TECH_IDS) add({ t: "research", tech });
  return out;
}

// ---------------------------------------------------------------- transitions

export class IllegalAction extends Error {}

function copy(s: GameState): GameState {
  return {
    ...s,
    remaining: s.remaining.slice(),
    factions: s.factions.map((f) => ({ ...f })),
    robots: s.robots.map((r) => ({ ...r })),
    sites: s.sites.map((x) => ({ ...x, order: x.order && { ...x.order } })),
  };
}

/** Applies one action for the active faction and resolves everything up to the next decision. The input is never changed. */
export function apply(prev: GameState, cfg: Config, a: Action, chance: Chance): { state: GameState; events: GameEvent[] } {
  const why = validate(prev, cfg, a);
  if (why) throw new IllegalAction(why);
  const s = copy(prev), events: GameEvent[] = [], f = active(s), me = s.factions[f];
  const unitOf = (id: number) => s.robots.find((r) => r.id === id)!;
  switch (a.t) {
    case "move": {
      const r = unitOf(a.unit), emergency = me.fuel < cfg.fuelCost.move;
      events.push({ k: "move", f, unit: r.id, robot: r.type, path: [r.pos, ...pathTo(s.map, reachable(s, cfg, r), a.to)], emergency });
      if (!emergency) me.fuel -= cfg.fuelCost.move;
      r.pos = a.to;
      r.boosted = false;
      break;
    }
    case "attack": strike(s, cfg, events, unitOf(a.unit), (robotAt(s, a.target) ?? siteAt(s, a.target))!); break;
    case "boost": { const r = unitOf(a.unit); r.boosted = true; events.push({ k: "boost", f, pos: r.pos }); break; }
    case "build": {
      const site = s.sites.find((x) => x.id === a.site)!;
      me.scrap -= cfg.robots[a.robot].scrap;
      site.order = { type: a.robot, left: buildCycles(s, cfg, f, a.robot) };
      events.push({ k: "order", f, site: site.id, pos: site.pos, robot: a.robot });
      break;
    }
    case "construct":
      me.scrap -= cfg.factory.scrap;
      s.sites.push({ id: s.nextId++, owner: f, kind: "factory", pos: a.at, hp: cfg.factory.hp, order: null });
      events.push({ k: "construct", f, pos: a.at });
      break;
    case "dismantle": {
      const site = s.sites.find((x) => x.id === a.site)!, refund = Math.floor(cfg.factory.scrap * cfg.factory.refund);
      s.sites = s.sites.filter((x) => x !== site);
      me.scrap += refund;
      events.push({ k: "dismantle", f, pos: site.pos, refund });
      break;
    }
    case "recycle": {
      const r = unitOf(a.unit), refund = Math.floor(cfg.robots[r.type].scrap * cfg.recycleRefund!);
      s.robots = s.robots.filter((x) => x !== r);
      me.scrap += refund;
      events.push({ k: "recycle", f, pos: r.pos, robot: r.type, refund });
      break;
    }
    case "research":
      me.scrap -= cfg.techs[a.tech]!.cost;
      me.techs = [...me.techs, a.tech];
      events.push({ k: "research", f, tech: a.tech });
      break;
    case "pass": events.push({ k: "pass", f }); break;
  }
  s.turn++;
  if (!checkVictory(s, events)) advance(s, cfg, events, chance);
  return { state: s, events };
}

function strike(s: GameState, cfg: Config, events: GameEvent[], r: Robot, target: Robot | Site): void {
  const me = s.factions[r.owner], isRobot = "type" in target, damage = damageTo(s, cfg, r, target);
  me.fuel -= cfg.fuelCost.attack;
  target.hp -= damage;
  const destroyed = target.hp <= 0, salvage = destroyed && isRobot ? Math.floor(cfg.robots[target.type].scrap * cfg.salvage) : 0;
  me.scrap += salvage;
  events.push({
    k: "attack", f: r.owner, unit: r.id, robot: r.type, from: r.pos, to: target.pos, victim: target.owner,
    target: isRobot ? target.type : target.kind, damage, destroyed, salvage,
    shielded: (isRobot || cfg.shieldCoversStructures) && shielded(s, cfg, target.owner, target.pos),
  });
  if (!destroyed) return;
  if (isRobot) s.robots = s.robots.filter((x) => x !== target);
  else if (target.kind === "factory") s.sites = s.sites.filter((x) => x !== target);
  else {
    const loser = s.factions[target.owner];
    const fuel = Math.floor(loser.fuel * cfg.lootFraction), scrap = Math.floor(loser.scrap * cfg.lootFraction);
    me.fuel += fuel;
    me.scrap += scrap;
    eliminate(s, loser.id, "hq", r.owner);
    events.push({ k: "eliminated", f: loser.id, cause: "hq", by: r.owner, fuel, scrap });
  }
}

function eliminate(s: GameState, f: number, cause: "hq" | "starved", by: number | null): void {
  Object.assign(s.factions[f], { alive: false, fuel: 0, scrap: 0, out: { cause, by, round: s.round, turn: s.turn } });
  s.robots = s.robots.filter((r) => r.owner !== f);
  s.sites = s.sites.filter((x) => x.owner !== f);
}

function finish(s: GameState, events: GameEvent[], result: Result): true {
  s.result = result;
  events.push({ k: "result", result });
  return true;
}

function checkVictory(s: GameState, events: GameEvent[]): boolean {
  const left = s.factions.filter((f) => f.alive);
  if (left.length === 1) return finish(s, events, { kind: "victory", winner: left[0].id });
  if (left.length === 0) return finish(s, events, { kind: "stalemate", reason: "all starved" });
  return false;
}

/** Hands the turn to the next survivor, closing the cycle and the round when they are complete. */
function advance(s: GameState, cfg: Config, events: GameEvent[], chance: Chance): void {
  const nextAlive = (from: number) => { let i = from; while (i < s.order.length && !s.factions[s.order[i]].alive) i++; return i; };
  s.slot = nextAlive(s.slot + 1);
  if (s.slot < s.order.length) return;
  endCycle(s, cfg, events);
  if (checkVictory(s, events)) return;
  s.slot = nextAlive(0);
  s.cycle++;
  if (s.cycle < cfg.cyclesPerRound) return;
  if (s.round >= cfg.maxRounds) { finish(s, events, { kind: "stalemate", reason: "round limit" }); return; }
  s.cycle = 0;
  s.round++;
  s.event = drawEvent(s, cfg, chance);
  events.push({ k: "round", round: s.round, night: isNight(s), event: s.event });
}

function drawEvent(s: GameState, cfg: Config, chance: Chance): EventId {
  const u = chance.weather(s.round), odds = isNight(s) ? cfg.events.night : cfg.events.day;
  return u < odds.blizzard ? "blizzard" : u < odds.blizzard + odds.coldsnap ? "coldsnap" : "clear";
}

function endCycle(s: GameState, cfg: Config, events: GameEvent[]): void {
  const living = s.order.filter((f) => s.factions[f].alive);
  // 1. Passive income and extraction.
  const income = s.factions.map(() => ({ ...cfg.passive }));
  for (const r of s.robots) {
    const got = extractionFor(s, cfg, r);
    if (got > 0) {
      const i = liveDeposit(s, r.pos);
      income[r.owner][s.map.deposits[i].kind] += got;
      s.remaining[i] -= got;
      if (s.remaining[i] === 0) events.push({ k: "depleted", pos: r.pos });
    }
    r.boosted = false;
  }
  // 2. Upkeep and starvation counters.
  const paid = new Set<number>();
  for (const f of living) {
    const me = s.factions[f], due = upkeep(s, cfg, f);
    me.fuel += income[f].fuel;
    me.scrap += income[f].scrap;
    if (me.fuel >= due) { me.fuel -= due; me.starvation = Math.max(0, me.starvation - 1); paid.add(f); }
    else { me.fuel = 0; me.starvation++; }
    events.push({ k: "economy", f, fuel: income[f].fuel, scrap: income[f].scrap, upkeep: due, paid: paid.has(f), starvation: me.starvation });
  }
  // 3. Production, skipped by anyone who could not pay.
  for (const f of living) {
    if (!paid.has(f)) continue;
    for (const site of s.sites) if (site.owner === f && site.order) produce(s, cfg, events, site);
  }
  // 4. Starvation eliminations, all at once.
  for (const f of living) {
    if (s.factions[f].starvation < cfg.starvationLimit) continue;
    eliminate(s, f, "starved", null);
    events.push({ k: "eliminated", f, cause: "starved", by: null, fuel: 0, scrap: 0 });
  }
}

function produce(s: GameState, cfg: Config, events: GameEvent[], site: Site): void {
  const order = site.order!;
  if (order.left > 0) order.left--;
  if (order.left > 0) return;
  const spot = neighbours(site.pos, s.map.size).find((p) => passable(s.map, p) && !occupied(s, p));
  if (spot === undefined) { events.push({ k: "spawnBlocked", f: site.owner, pos: site.pos, robot: order.type }); return; }
  const unitId = s.nextId++;
  s.robots.push({ id: unitId, owner: site.owner, type: order.type, pos: spot, hp: cfg.robots[order.type].hp, boosted: false });
  site.order = null;
  events.push({ k: "spawn", f: site.owner, pos: spot, robot: order.type, unit: unitId });
}
