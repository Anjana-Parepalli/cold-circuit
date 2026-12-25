import type { Report, SeatReport } from "../match/report.ts";
import type { Setup } from "../match/session.ts";
import { Emblem } from "./Board.tsx";
import { FACTIONS, SEATS } from "./text.ts";

const ROWS: [string, (s: SeatReport) => string | number][] = [
  ["Headquarters destroyed", (s) => s.hqsDestroyed], ["Robots destroyed", (s) => s.robotsDestroyed], ["Factories destroyed", (s) => s.factoriesDestroyed], ["Damage dealt", (s) => s.damage], ["Robots lost", (s) => s.robotsLost],
  ["Fuel extracted", (s) => s.fuelExtracted], ["Scrap extracted", (s) => s.scrapExtracted], ["Taken in conquest", (s) => `${s.fuelLooted} fuel, ${s.scrapLooted} scrap`], ["Scrap from destroyed robots", (s) => s.scrapSalvaged ?? 0], ["Missed payments", (s) => s.missedPayments],
  ["Robots built", (s) => s.robotsBuilt], ["Robots recycled", (s) => s.recycled], ["Factories built", (s) => s.factoriesBuilt], ["Technologies", (s) => s.researched.length],
];
const fate = (s: SeatReport) => s.outcome === "victory" ? "Won" : s.outcome === "stalemate" ? "Stalemate" : s.outcome === "undecided" ? "Still standing"
  : s.out!.cause === "hq" ? `Destroyed by ${FACTIONS[s.out!.by!]}, round ${s.out!.round}` : `Out of fuel, round ${s.out!.round}`;

function headline(setup: Setup, r: Report, own: number | null): string {
  const people = setup.seats.flatMap((s, f) => (s === "human" ? [f] : [])), me = r.seats[own ?? people[0]];
  if (own === null && people.length !== 1) return r.result?.kind === "victory" ? `${FACTIONS[r.result.winner]} is the last faction standing` : r.result ? "Nobody wins this one" : "The rivals outlast everyone";
  if (me.outcome === "victory") return "You are the last faction standing";
  if (me.outcome === "stalemate") return r.result?.kind === "stalemate" && r.result.reason === "round limit" ? "Nobody wins: the last round is over" : "Nobody wins: the last factions starved together";
  return me.out!.cause === "hq" ? `${FACTIONS[me.out!.by!]} destroyed your headquarters` : "You ran out of fuel";
}

interface Props { setup: Setup; /** The faction played in this browser in an online match. */ own: number | null; report: Report; verified: boolean | null; seed: number | null; onAgain: (() => void) | null; onClose: () => void; onLeave: () => void }

export function Result({ setup, own, report, verified, seed, onAgain, onClose, onLeave }: Props) {
  const friends = own !== null && setup.seats.filter((s) => s === "human").length > 1, name = (f: number) => (setup.seats[f] === "human" ? (own !== null ? (f === own ? "You" : "Friend") : setup.seats.filter((s) => s === "human").length === 1 ? "You" : "Person") : SEATS[setup.seats[f]].name);
  return <section className="result" aria-labelledby="ending">
    <h2 id="ending" tabIndex={-1} ref={(e) => e?.focus()}>{headline(setup, report, own)}</h2>
    <p>{report.rounds} rounds, {report.turns} turns. {seed !== null ? `Seed ${seed}. Matches on this device are not part of the online records.` : friends ? (verified ? "The server replayed the match and got the same end. Matches with friends stay private." : "The server could not confirm this match.") : verified ? "The server replayed the match, got the same end, and added it to the records." : "The server could not confirm this match, so it was not recorded."}</p>
    <div className="scroll"><table>
      <thead><tr><th scope="col">Faction</th>{report.seats.map((_, f) => <th key={f} scope="col"><Emblem f={f} size={16} /> {FACTIONS[f]}<small>{name(f)}</small></th>)}</tr></thead>
      <tbody><tr className="fate"><th scope="row">Outcome</th>{report.seats.map((s, f) => <td key={f}>{fate(s)}</td>)}</tr>{ROWS.map(([label, of]) => <tr key={label}><th scope="row">{label}</th>{report.seats.map((s, f) => <td key={f}>{of(s)}</td>)}</tr>)}</tbody>
    </table></div>
    <details><summary>Reserves by round</summary><div className="scroll"><table>
      <thead><tr><th scope="col">At the start of</th>{report.seats.map((_, f) => <th key={f} scope="col">{FACTIONS[f]}</th>)}</tr></thead>
      <tbody>{report.course.map((m, i) => <tr key={i}><th scope="row">{i === report.course.length - 1 ? "The end" : `Round ${m.round}`}</th>{m.fuel.map((fuel, f) => <td key={f}>{m.robots[f] || fuel || m.scrap[f] ? `${fuel} fuel, ${m.scrap[f]} scrap, ${m.robots[f]} robots` : ""}</td>)}</tr>)}</tbody>
    </table></div></details>
    <div className="go"><button type="button" className="primary" onClick={onLeave}>New match</button>{onAgain && <button type="button" onClick={onAgain}>Watch the match again</button>}<button type="button" onClick={onClose}>Look at the map</button></div>
  </section>;
}
