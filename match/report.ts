/** Outcome and descriptive statistics of a match, computed from its events. There is deliberately no score. */
import type { Config, TechId } from "../engine/config.ts";
import type { GameState, Result } from "../engine/state.ts";
import type { Frame, Seat, Setup } from "./session.ts";

export type Outcome = "victory" | "defeat" | "stalemate" | "undecided";
export interface SeatReport {
  seat: Seat;
  /** "undecided" is a rival still standing when the last human fell. */
  outcome: Outcome;
  out: { cause: "hq" | "starved"; by: number | null; round: number } | null;
  hqsDestroyed: number; robotsDestroyed: number; factoriesDestroyed: number; robotsLost: number; damage: number;
  fuelExtracted: number; scrapExtracted: number; fuelLooted: number; scrapLooted: number; scrapSalvaged: number; missedPayments: number;
  robotsBuilt: number; factoriesBuilt: number; dismantled: number; recycled: number; researched: TechId[];
}
/** Reserves and fleets at the start of a round, by faction; the last entry is the end of the match. */
export interface Mark { round: number; fuel: number[]; scrap: number[]; robots: number[] }
export interface Report { result: Result | null; rounds: number; turns: number; seats: SeatReport[]; course: Mark[] }

export function report(setup: Setup, cfg: Config, frames: Frame[], end: GameState): Report {
  const seats: SeatReport[] = setup.seats.map((seat) => ({
    seat, outcome: "undecided", out: null, hqsDestroyed: 0, robotsDestroyed: 0, factoriesDestroyed: 0, robotsLost: 0, damage: 0, fuelExtracted: 0, scrapExtracted: 0,
    fuelLooted: 0, scrapLooted: 0, scrapSalvaged: 0, missedPayments: 0, robotsBuilt: 0, factoriesBuilt: 0, dismantled: 0, recycled: 0, researched: [],
  }));
  const mark = (round: number, v: Pick<GameState, "factions" | "robots">): Mark => ({
    round, fuel: v.factions.map((f) => f.fuel), scrap: v.factions.map((f) => f.scrap), robots: v.factions.map((f) => v.robots.filter((r) => r.owner === f.id).length),
  });
  const course: Mark[] = [{ round: 1, fuel: seats.map(() => cfg.start.fuel), scrap: seats.map(() => cfg.start.scrap), robots: seats.map(() => cfg.start.fleet.length) }];
  for (const { events, view } of frames) for (const e of events) {
    switch (e.k) {
      case "attack":
        seats[e.f].damage += e.damage;
        seats[e.f].scrapSalvaged += e.salvage;
        if (!e.destroyed) break;
        if (e.target === "hq") seats[e.f].hqsDestroyed++;
        else if (e.target === "factory") seats[e.f].factoriesDestroyed++;
        else { seats[e.f].robotsDestroyed++; seats[e.victim].robotsLost++; }
        break;
      case "economy":
        seats[e.f].fuelExtracted += e.fuel - cfg.passive.fuel;
        seats[e.f].scrapExtracted += e.scrap - cfg.passive.scrap;
        if (!e.paid) seats[e.f].missedPayments++;
        break;
      case "eliminated":
        if (e.by !== null) { seats[e.by].fuelLooted += e.fuel; seats[e.by].scrapLooted += e.scrap; }
        break;
      case "spawn": seats[e.f].robotsBuilt++; break;
      case "construct": seats[e.f].factoriesBuilt++; break;
      case "dismantle": seats[e.f].dismantled++; break;
      case "recycle": seats[e.f].recycled++; break;
      case "research": seats[e.f].researched.push(e.tech); break;
      case "round": course.push(mark(e.round, view)); break;
    }
  }
  course.push(mark(end.round, end));
  seats.forEach((s, f) => {
    const out = end.factions[f].out;
    if (out) s.out = { cause: out.cause, by: out.by, round: out.round };
    // Starving together at the very end is a stalemate for those who shared it, and a defeat for anyone who fell earlier.
    if (out) s.outcome = end.result?.kind === "stalemate" && out.turn === end.turn ? "stalemate" : "defeat";
    else if (end.result) s.outcome = end.result.kind === "victory" ? "victory" : "stalemate";
  });
  return { result: end.result, rounds: end.round, turns: end.turn, seats, course };
}
