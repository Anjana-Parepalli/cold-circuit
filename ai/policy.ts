import { type Config, type RobotType, type TechId } from "../engine/config.ts";
import { type GameMap, SNOW, manhattan, neighbours } from "../engine/grid.ts";
import type { Rand } from "../engine/rng.ts";
import { attackRange, damageTo, legalActions, mobility, moveBudget } from "../engine/rules.ts";
import { type Action, type PublicState, type Robot, type Site, forecast, hqOf, liveDeposit, pending } from "../engine/state.ts";

/** A policy sees only public state and its own random stream. It returns one legal action. */
export type Policy = (s: PublicState, cfg: Config, me: number, rand: Rand) => Action;

export interface Style {
  aggression: number;
  economy: number;
  defence: number;
  tech: number;
  /** Fleet the faction tries to keep. */
  harvesters: number;
  army: number;
  /** Share of new combat robots that should be Mortars once unlocked. */
  mortars: number;
  /** Wishes in order. Those that do not exist under the rules in play are skipped, so older rules see their original order. */
  techOrder: TechId[];
  /** Never leaves home. Used as an experimental control for anti-turtling. */
  turtle?: boolean;
}

export const STYLES = {
  warlord: { aggression: 1.35, economy: 0.8, defence: 0.6, tech: 0.7, harvesters: 2, army: 5, mortars: 0.2, techOrder: ["rounds", "pack", "treads", "burners", "assembly", "mortar", "walls", "winter", "longrange", "plating", "drills"] },
  tycoon: { aggression: 0.85, economy: 1.35, defence: 1, tech: 1, harvesters: 3, army: 4, mortars: 0.4, techOrder: ["drills", "burners", "assembly", "winter", "walls", "mortar", "rounds", "longrange", "pack", "plating", "treads"] },
  engineer: { aggression: 1, economy: 1, defence: 1, tech: 1.5, harvesters: 2, army: 4, mortars: 0.7, techOrder: ["mortar", "longrange", "burners", "rounds", "winter", "assembly", "treads", "walls", "pack", "drills", "plating"] },
  turtle: { aggression: 0, economy: 1.2, defence: 1.5, tech: 1, harvesters: 2, army: 2, mortars: 0.5, techOrder: ["burners", "drills", "plating", "walls", "winter", "assembly", "mortar", "rounds", "treads", "longrange", "pack"], turtle: true },
} satisfies Record<string, Style>;

export type RivalName = "warlord" | "tycoon" | "engineer";
export const RIVALS: RivalName[] = ["warlord", "tycoon", "engineer"];

const WORTH: Record<RobotType | "factory", number> = { harvester: 10, raider: 12, mortar: 15, bulwark: 9, factory: 13 };

/** Steps from every tile to the nearest goal, walking around the given blocked tiles. */
function field(map: GameMap, goals: number[], blocked: Uint8Array): Int16Array {
  const dist = new Int16Array(map.terrain.length).fill(-1), queue: number[] = [];
  for (const g of goals) if (dist[g] < 0) { dist[g] = 0; queue.push(g); }
  for (let h = 0; h < queue.length; h++) {
    const cur = queue[h];
    for (const n of neighbours(cur, map.size)) {
      if (dist[n] >= 0 || map.terrain[n] !== SNOW || blocked[n]) continue;
      dist[n] = dist[cur] + 1;
      queue.push(n);
    }
  }
  return dist;
}

class Situation {
  readonly s: PublicState; readonly cfg: Config; readonly me: number; readonly style: Style;
  readonly mine: Robot[]; readonly foes: Robot[]; readonly home: Site; readonly net: number; readonly runway: number; readonly cyclesLeft: number;
  readonly fuelNeed: number; readonly scrapNeed: number; readonly intruders: Set<number>;
  /** Grows from 1 as the HQ loses health, so defence wins out over adventures. */
  readonly alarm: number;
  private readonly structures: Uint8Array; private readonly everything: Uint8Array;
  private readonly dangerMemo = new Map<number, number>(); private readonly approachMemo = new Map<string, Int16Array>();

  constructor(s: PublicState, cfg: Config, me: number, style: Style) {
    this.s = s; this.cfg = cfg; this.me = me; this.style = style;
    this.mine = s.robots.filter((r) => r.owner === me);
    this.foes = s.robots.filter((r) => r.owner !== me);
    this.home = hqOf(s, me)!;
    this.structures = new Uint8Array(s.map.terrain.length);
    for (const x of s.sites) this.structures[x.pos] = 1;
    this.everything = this.structures.slice();
    for (const r of s.robots) this.everything[r.pos] = 1;
    const f = forecast(s, cfg, me);
    this.net = f.fuel - f.upkeep - 1;
    this.runway = this.net >= 0 ? 99 : s.factions[me].fuel / -this.net;
    this.cyclesLeft = (cfg.maxRounds - s.round) * cfg.cyclesPerRound + cfg.cyclesPerRound - s.cycle;
    this.fuelNeed = this.runway > 25 ? 0.7 : this.runway > 12 ? 1.1 : this.runway > 6 ? 1.8 : 3;
    const scrap = s.factions[me].scrap;
    this.scrapNeed = this.cyclesLeft < 12 ? 0.2 : scrap > 90 ? 0.15 : scrap > 55 ? 0.5 : 1;
    this.alarm = 1 + 1.5 * (1 - this.home.hp / cfg.hqHp);
    this.intruders = new Set(this.foes.filter((r) => manhattan(r.pos, this.home.pos, s.map.size) <= 5).map((r) => r.id));
  }

  /** Expected damage per cycle on a tile: each rival acts once, so only its best shot counts. */
  danger(pos: number, victim: Robot): number {
    const key = pos * 16 + (victim.type === "bulwark" ? 1 : 0), hit = this.dangerMemo.get(key);
    if (hit !== undefined) return hit;
    const best = new Map<number, number>();
    for (const r of this.foes) {
      if (this.s.factions[r.owner].fuel <= 0) continue;
      const [lo, hi] = attackRange(this.s, this.cfg, r), d = manhattan(r.pos, pos, this.s.map.size);
      const now = d >= lo && d <= hi, soon = d <= hi + mobility(this.s, this.cfg, r);
      if (!now && !soon) continue;
      const dmg = this.cfg.robots[r.type].damage * (now ? 1 : 0.3);
      best.set(r.owner, Math.max(best.get(r.owner) ?? 0, dmg));
    }
    let sum = 0;
    for (const v of best.values()) sum += v;
    this.dangerMemo.set(key, sum);
    return sum;
  }

  /** Steps to the nearest free tile from which `r` could hit `target`. Falls back to ignoring robots when they seal the way. */
  approach(r: Robot, target: number): Int16Array {
    const [lo, hi] = attackRange(this.s, this.cfg, r), key = `${lo},${hi},${target}`;
    const memo = this.approachMemo.get(key);
    if (memo) return memo;
    const goals: number[] = [];
    this.s.map.terrain.forEach((t, p) => {
      if (t !== SNOW || this.structures[p]) return;
      const d = manhattan(p, target, this.s.map.size);
      if (d >= lo && d <= hi) goals.push(p);
    });
    const f = this.route(goals, r.pos);
    this.approachMemo.set(key, f);
    return f;
  }

  route(goals: number[], from: number): Int16Array {
    const around = this.everything.slice();
    for (const r of this.mine) around[r.pos] = 0; // friends usually move on
    const f = field(this.s.map, goals, around);
    return f[from] >= 0 || neighbours(from, this.s.map.size).some((n) => f[n] >= 0) ? f : field(this.s.map, goals, this.structures);
  }

  /** The rival HQ that looks best to attack: close, damaged, thinly guarded, short of fuel. */
  prey(): Site | null {
    const army = this.mine.filter((r) => r.type !== "harvester");
    let best: Site | null = null, bestScore = -Infinity;
    for (const hq of this.s.sites) {
      if (hq.kind !== "hq" || hq.owner === this.me) continue;
      const f = field(this.s.map, [hq.pos], this.structures);
      const from = army.length ? army.map((r) => r.pos) : [this.home.pos];
      const steps = from.reduce((sum, p) => sum + (f[p] < 0 ? 30 : f[p]), 0) / from.length;
      const guards = this.foes.filter((r) => r.owner === hq.owner && r.type !== "harvester" && manhattan(r.pos, hq.pos, this.s.map.size) <= 4).length;
      const score = -steps * 0.7 + (1 - hq.hp / this.cfg.hqHp) * 14 - guards * 1.2 + this.s.factions[hq.owner].starvation;
      if (score > bestScore) { bestScore = score; best = hq; }
    }
    return best;
  }
}

function chooser(style: Style): Policy {
  return (s, cfg, me, rand) => {
    const x = new Situation(s, cfg, me, style), acts = legalActions(s, cfg), wallet = s.factions[me];
    const prey = style.turtle ? null : x.prey();
    const plans = harvestPlans(x);
    const fighters = new Map(x.mine.filter((r) => r.type !== "harvester").map((r) => [r.id, targetsFor(x, r, prey)]));
    const byId = new Map(x.mine.map((r) => [r.id, r]));
    const armySize = fighters.size;
    let best: Action = { t: "pass" }, bestScore = 0;
    for (const a of acts) {
      let v = 0;
      switch (a.t) {
        case "attack": v = attackValue(x, byId.get(a.unit)!, a.target); break;
        case "move": {
          const r = byId.get(a.unit)!;
          v = r.type === "harvester" ? harvesterMove(x, r, a.to, plans.get(r.id)) : fighterMove(x, r, a.to, fighters.get(r.id)!, armySize);
          v += safety(x, r, a.to);
          if (wallet.fuel > 0 && x.runway < 4 && r.type !== "harvester") v *= 0.6;
          v -= crowding(x, r, a.to);
          break;
        }
        case "boost": v = x.runway < 8 ? 4 : 0.8 * style.economy; break;
        case "build": v = buildValue(x, a.robot, armySize); break;
        case "research": v = researchValue(x, a.tech); break;
        case "construct": v = factoryValue(x, a.at); break;
        case "recycle": v = recycleValue(x, byId.get(a.unit)!); break;
        case "dismantle": case "pass": v = 0; break;
      }
      if (v <= 0) continue;
      v += rand() * 0.4;
      if (v > bestScore) { bestScore = v; best = a; }
    }
    return best;
  };
}

interface HarvestPlan { gain: number; steps: Int16Array }

function depositValue(x: Situation, i: number): number {
  const kind = x.s.map.deposits[i].kind, perCycle = x.cfg.extraction.rate;
  return (kind === "fuel" ? x.fuelNeed : x.scrapNeed) * Math.min(x.s.remaining[i], perCycle * Math.min(10, x.cyclesLeft)) / perCycle;
}

function harvestPlans(x: Situation): Map<number, HarvestPlan> {
  const out = new Map<number, HarvestPlan>(), size = x.s.map.size;
  for (const r of x.mine) {
    if (r.type !== "harvester") continue;
    const on = liveDeposit(x.s, r.pos), stay = on >= 0 ? depositValue(x, on) + 2.5 : 0;
    let best: HarvestPlan | undefined;
    x.s.map.deposits.forEach((d, i) => {
      if (x.s.remaining[i] <= 0 || d.pos === r.pos || x.s.robots.some((o) => o.pos === d.pos)) return;
      if (x.style.turtle && manhattan(d.pos, x.home.pos, size) > 5) return;
      const steps = x.route([d.pos], r.pos);
      if (steps[r.pos] < 0) return;
      const turns = Math.ceil(steps[r.pos] / mobility(x.s, x.cfg, r));
      const gain = depositValue(x, i) / (1 + 0.25 * turns) - x.danger(d.pos, r) * 0.6 - stay;
      if (gain > 0 && (!best || gain > best.gain)) best = { gain, steps };
    });
    if (best) out.set(r.id, best);
  }
  return out;
}

function harvesterMove(x: Situation, r: Robot, to: number, plan?: HarvestPlan): number {
  if (!plan) return 0;
  const from = plan.steps[r.pos], left = plan.steps[to];
  if (left < 0 || left >= from) return 0;
  return (3 + plan.gain) * x.style.economy * (left === 0 ? 1.2 : (from - left) / Math.max(1, Math.min(from, moveBudget(x.s, x.cfg, r))));
}

interface Target { pos: number; steps: Int16Array; pull: number }

function targetsFor(x: Situation, r: Robot, prey: Site | null): Target[] {
  const out: Target[] = [], soft = r.type === "bulwark" ? 0.5 : 1;
  if (prey) out.push({ pos: prey.pos, steps: x.approach(r, prey.pos), pull: 4.2 * x.style.aggression * soft });
  for (const foe of x.foes) {
    const near = manhattan(foe.pos, r.pos, x.s.map.size), intruding = x.intruders.has(foe.id);
    if (!intruding && (x.style.turtle || near > 7)) continue;
    const hits = Math.ceil(foe.hp / damageTo(x.s, x.cfg, r, foe));
    const pull = (WORTH[foe.type] / (1 + hits)) * (intruding ? (1 + x.style.defence) * x.alarm : 0.9 * x.style.aggression) * soft;
    out.push({ pos: foe.pos, steps: x.approach(r, foe.pos), pull });
  }
  return out;
}

function fighterMove(x: Situation, r: Robot, to: number, targets: Target[], army: number): number {
  let best = 0;
  for (const t of targets) {
    const from = t.steps[r.pos], left = t.steps[to];
    if (from <= 0 || left < 0 || left >= from) continue;
    const share = (from - left) / Math.min(from, moveBudget(x.s, x.cfg, r));
    best = Math.max(best, t.pull * share * (left === 0 ? 1.3 : 1));
  }
  return best * (army >= 2 || x.cyclesLeft < 40 ? 1 : 0.6);
}

function attackValue(x: Situation, r: Robot, pos: number): number {
  const site = x.s.sites.find((q) => q.pos === pos), foe = site ? undefined : x.s.robots.find((q) => q.pos === pos)!;
  const target = (site ?? foe)!, dmg = Math.min(target.hp, damageTo(x.s, x.cfg, r, target)), kills = dmg >= target.hp;
  if (site?.kind === "hq") return kills ? 200 : (6 + 14 * (1 - (site.hp - dmg) / x.cfg.hqHp)) * (0.6 + 0.4 * x.style.aggression) * (dmg / 5);
  const worth = WORTH[site ? "factory" : foe!.type], max = site ? x.cfg.factory.hp : x.cfg.robots[foe!.type].hp;
  const urgent = foe && x.intruders.has(foe.id) ? (1 + 0.5 * x.style.defence) * x.alarm : 1;
  return ((dmg / max) * worth * 1.5 + (kills ? worth * 0.8 : 0) + (1 - target.hp / max) * 2) * urgent;
}

/** Reward for stepping out of danger, cost for stepping into it. Losing a robot outright weighs most. */
function safety(x: Situation, r: Robot, to: number): number {
  const lethal = (d: number) => (d >= r.hp ? WORTH[r.type] * 0.6 : 0), care = r.type === "harvester" ? 0.9 : 0.35;
  const now = x.danger(r.pos, r), then = x.danger(to, r);
  return (now + lethal(now) - then - lethal(then)) * care;
}

/** Keeps the HQ's doorstep and home deposits usable. */
function crowding(x: Situation, r: Robot, to: number): number {
  const size = x.s.map.size, taken = (p: number) => p !== r.pos && (x.s.robots.some((o) => o.pos === p) || x.s.sites.some((o) => o.pos === p));
  let cost = 0;
  if (manhattan(to, x.home.pos, size) === 1) {
    const free = neighbours(x.home.pos, size).filter((p) => x.s.map.terrain[p] === SNOW && !taken(p)).length;
    cost += free <= 2 ? 4 : 1;
  }
  if (r.type !== "harvester" && x.s.map.deposits.some((d, i) => d.pos === to && d.home === x.me && x.s.remaining[i] > 0)) cost += 3;
  return cost;
}

function buildValue(x: Situation, type: RobotType, army: number): number {
  const { s, me, style } = x, orders = s.sites.filter((q) => q.owner === me && q.order).map((q) => q.order!.type);
  const harvesters = x.mine.length - army + orders.filter((t) => t === "harvester").length;
  const fighters = army + orders.filter((t) => t !== "harvester").length;
  if (x.cyclesLeft < 6) return 0;
  if (type === "harvester") {
    const open = s.map.deposits.filter((d, i) => s.remaining[i] > 0 && !s.robots.some((r) => r.pos === d.pos)).length;
    if (harvesters === 0) return 22;
    return harvesters < style.harvesters && open > 0 ? 11 * style.economy : 0;
  }
  // Another robot costs fuel every cycle: refuse when the reserve would not last.
  const drain = x.net - 1, lasts = drain >= 0 ? 99 : s.factions[me].fuel / -drain;
  const affordable = lasts > 20 ? 1 : lasts > 10 ? 0.6 : 0.15;
  if (fighters >= style.army) return 0;
  const mortars = x.mine.filter((r) => r.type === "mortar").length, wantMortar = mortars < Math.round(style.mortars * (fighters + 1));
  const lean = type === "mortar" ? (wantMortar ? 1.25 : 0.4) : type === "raider" ? (wantMortar && s.factions[me].techs.includes("mortar") ? 0.7 : 1) : 0.45 + (x.intruders.size ? 0.4 * style.defence : 0);
  return 9 * lean * affordable * (0.6 + 0.4 * Math.max(style.aggression, style.defence)) + (x.intruders.size ? 2 : 0);
}

/** Sheds the least useful robot when the reserve is nearly gone and income cannot carry the fleet. */
function recycleValue(x: Situation, r: Robot): number {
  if (x.net >= 0 || x.runway > 3) return 0;
  const idle = r.type === "harvester" && liveDeposit(x.s, r.pos) < 0, fighters = x.mine.filter((m) => m.type !== "harvester").length;
  if (r.type === "harvester" ? !idle || x.mine.length - fighters <= 1 : fighters <= 1 && x.s.factions[x.me].starvation < 3) return 0;
  const engaged = x.s.sites.some((q) => q.owner !== x.me && manhattan(q.pos, r.pos, x.s.map.size) <= 2);
  const price = r.type === "bulwark" ? 1 : idle ? 2 : 2.5 + (r.type === "mortar" ? 1 : 0) + (r.hp / x.cfg.robots[r.type].hp);
  return 5.5 + x.s.factions[x.me].starvation * 1.5 - price - (engaged ? 3 : 0);
}

function researchValue(x: Situation, tech: TechId): number {
  const me = x.s.factions[x.me];
  let next = x.style.techOrder.find((t) => x.cfg.techs[t] && !me.techs.includes(t));
  // What the style wants may need other technologies first.
  for (let first = next; first; first = x.cfg.techs[first]!.needs?.find((t) => !me.techs.includes(t))) next = first;
  if (tech !== next || x.cyclesLeft < 12) return 0;
  const spare = me.scrap - x.cfg.techs[tech]!.cost;
  return x.style.tech * (spare >= 25 ? 7 : 4) * (me.techs.length > 3 ? 0.6 : 1);
}

function factoryValue(x: Situation, at: number): number {
  const { s, cfg, me } = x, own = s.sites.filter((q) => q.owner === me);
  if (own.length >= 2 || x.cyclesLeft < 25 || pending(s, me) < own.length || x.runway < 12) return 0;
  if (s.factions[me].scrap < cfg.factory.scrap + 25 || manhattan(at, x.home.pos, s.map.size) <= 1) return 0;
  const room = neighbours(at, s.map.size).filter((p) => s.map.terrain[p] === SNOW).length;
  return room >= 3 ? 5 * x.style.economy : 0;
}

const random: Policy = (s, cfg, _me, rand) => { const a = legalActions(s, cfg); return a[Math.floor(rand() * a.length)]; };
const passive: Policy = () => ({ t: "pass" });

export const POLICIES = {
  warlord: chooser(STYLES.warlord), tycoon: chooser(STYLES.tycoon), engineer: chooser(STYLES.engineer), turtle: chooser(STYLES.turtle), random, passive,
} satisfies Record<string, Policy>;
export type PolicyName = keyof typeof POLICIES;
