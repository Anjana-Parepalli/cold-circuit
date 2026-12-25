import { useEffect, useMemo, useState } from "react";
import { MAP_INFO, MAP_NAMES, type MapName } from "../engine/maps.ts";
import { seeded } from "../engine/rng.ts";
import { newMatch } from "../engine/state.ts";
import type { Replay } from "../match/replay.ts";
import { CURRENT, type Seat, rulesFor } from "../match/session.ts";
import { Board, Emblem } from "./Board.tsx";
import { type Records, loadRecords, readCode } from "./online.ts";
import { Rules } from "./Rules.tsx";
import { savedLobby, savedLocal, savedOnline } from "./saved.ts";
import { FACTIONS, SEATS } from "./text.ts";

type Mode = "solo" | "multiplayer" | "online" | "watch";
export type Choice = { mode: "tutorial" } | { mode: "online"; map: MapName; factions: number } | { mode: "local"; replay: Replay };

const MODES: { id: Mode; name: string; blurb: string }[] = [
  { id: "solo", name: "Solo", blurb: "You against two or three rivals, on this device." },
  { id: "multiplayer", name: "Local multiplayer", blurb: "Several people take turns on this device. Rivals can fill the other seats." },
  { id: "online", name: "Online multiplayer", blurb: "Open a private lobby and invite up to three friends with a code. AI factions fill the empty seats." },
  { id: "watch", name: "Spectator", blurb: "Watch AI factions fight each other. Pause, step through turns or change the speed." },
];
const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
const CASTS: Record<"solo" | "multiplayer" | "watch", Seat[]> = { watch: ["warlord", "tycoon", "engineer", "warlord"], solo: ["human", "warlord", "tycoon", "engineer"], multiplayer: ["human", "human", "warlord", "engineer"] };

interface Props { waiting: boolean; trouble: string | null; onStart: (c: Choice) => void; onResume: (which: "local" | "online" | "lobby") => void; onJoin: (code: string) => void }

export function Setup({ waiting, trouble, onStart, onResume, onJoin }: Props) {
  const [mode, setMode] = useState<Mode>("solo"), [map, setMap] = useState<MapName>("basin"), [seed, setSeed] = useState(newSeed), [casts, setCasts] = useState(CASTS), [count, setCount] = useState(4);
  const [records, setRecords] = useState<Records | "none" | null>(null), [saved] = useState(() => ({ local: savedLocal(), online: savedOnline(), lobby: savedLobby() })), [code, setCode] = useState("");
  const seats: Seat[] = (mode === "online" ? CASTS.solo : casts[mode]).slice(0, count);
  const people = seats.filter((s) => s === "human").length, wrong = mode === "multiplayer" && people < 2 ? "Give at least two seats to people." : null;
  useEffect(() => { if (mode === "online" && !records) loadRecords().then(setRecords, () => setRecords("none")); }, [mode, records]);

  const setup = { v: CURRENT, map, seats }, cfg = rulesFor(setup);
  const preview = useMemo(() => newMatch({ cfg, chance: seeded(seed), map }), [seed, map, seats.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const cast = (i: number, seat: Seat) => {
    if (mode === "online") return;
    const next = casts[mode].slice();
    // One person plays solo: taking a seat gives the old one to the rival who was there.
    if (mode === "solo" && seat === "human") { const old = next.indexOf("human"); next[old] = next[i]; }
    next[i] = seat;
    setCasts({ ...casts, [mode]: next });
  };
  const resize = (n: number) => {
    setCount(n);
    // Nobody may lose their seat when the fourth faction goes.
    if (n === 3) setCasts(Object.fromEntries(Object.entries(casts).map(([k, c]) => [k, c[3] === "human" ? [...c.slice(0, 2), "human", c[2] === "human" ? "warlord" : c[2]] : c])) as typeof casts);
  };
  const start = () => onStart(mode === "online" ? { mode, map, factions: count } : { mode: "local", replay: { format: 2, v: CURRENT, seed, map, seats, actions: [] } });

  return (
    <main className="setup">
      <section className="intro">
        <h1>Cold Circuit</h1>
        <p className="lead">Four robot factions, one frozen coast, and not enough fuel for everyone. Upkeep climbs every other round, so staying home only delays the end. The last faction standing wins.</p>
        <div className="newhere"><p><b>New here?</b> Learn the game in a guided practice match. It takes about three minutes.</p><button type="button" className="primary" onClick={() => onStart({ mode: "tutorial" })}>Play the tutorial</button></div>
        {(saved.local || saved.online || saved.lobby) && <div className="resume">
          {saved.local && <button type="button" onClick={() => onResume("local")}>Continue your match on this device</button>}
          {saved.online && <button type="button" disabled={waiting} onClick={() => onResume("online")}>Continue your online match</button>}
          {saved.lobby && <button type="button" disabled={waiting} onClick={() => onResume("lobby")}>Return to your lobby</button>}
        </div>}
        <fieldset className="modes"><legend>How do you want to play?</legend>
          {MODES.map((m) => <label key={m.id}><input type="radio" name="mode" checked={mode === m.id} onChange={() => setMode(m.id)} /><span><b>{m.name}</b>{m.blurb}</span></label>)}
        </fieldset>
        {mode === "online" && <form className="joining" onSubmit={(e) => { e.preventDefault(); const c = readCode(code); if (c) onJoin(c); }}>
          <label htmlFor="code">Got a code from a friend?</label><input id="code" value={code} placeholder="ABCD-2345" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={12} onChange={(e) => setCode(e.target.value)} />
          <button type="submit" disabled={waiting || !readCode(code)}>Join lobby</button><small>{code.replace(/[^a-z0-9]/gi, "").length >= 8 && !readCode(code) ? "This is not a lobby code. Codes have 8 letters and digits, without 0, 1, I, L and O." : ""}</small>
        </form>}
        <fieldset className="maps"><legend>{mode === "online" ? "Or open your own lobby. Map" : "Map"}</legend>
          {MAP_NAMES.map((m) => <label key={m}><input type="radio" name="map" checked={map === m} onChange={() => setMap(m)} /><span>{MAP_INFO[m].title}</span></label>)}
        </fieldset>
          <fieldset className="count"><legend>Factions</legend>{[3, 4].map((n) => <label key={n}><input type="radio" name="count" checked={count === n} onChange={() => resize(n)} /><span>{n}</span></label>)}</fieldset>
        {mode !== "online" && <>
          <ul className="seats">{seats.map((seat, i) => <li key={i}>
            <Emblem f={i} size={20} /><label htmlFor={`seat${i}`}>{FACTIONS[i]}</label>
            <select id={`seat${i}`} value={seat} onChange={(e) => cast(i, e.target.value as Seat)}>
              {(Object.keys(SEATS) as Seat[]).filter((s) => mode !== "watch" || s !== "human").map((s) => <option key={s} value={s} disabled={s !== "human" && seat === "human" && people === 1}>{s === "human" && mode === "solo" ? "You" : SEATS[s].name}</option>)}
            </select><small>{seat === "human" && mode === "solo" ? "Your faction" : SEATS[seat].blurb}</small>
          </li>)}</ul>
          <div className="seed"><label htmlFor="seed">Seed</label><input id="seed" inputMode="numeric" value={seed} onChange={(e) => setSeed(Math.min(0xffffffff, Number(e.target.value.replace(/\D/g, "")) || 0))} /><button type="button" onClick={() => setSeed(newSeed())}>New seed</button><small>The same seed and seats give the same map, turn order and weather.</small></div>
        </>}
        {mode === "online" && <RecordsPanel records={records} />}
        {trouble && <p className="trouble" role="alert">{trouble}</p>}
        <div className="go">
          <button type="button" className="primary" disabled={waiting || wrong !== null} onClick={start}>{waiting ? "Contacting the server" : mode === "watch" ? "Watch match" : mode === "online" ? "Open a lobby" : "Start match"}</button><Rules cfg={cfg} />
          <small>{wrong ?? (mode === "watch" ? "" : (mode === "online" ? saved.online : saved.local) ? "Starting a new match replaces the one you can continue." : mode === "online" ? "You get a code to share, and start whenever you like." : "")}</small>
        </div>
      </section>
      <figure className="preview"><Board state={preview} cfg={cfg} label={`Map preview: ${MAP_INFO[map].title}`} /><figcaption><b>{MAP_INFO[map].title}</b> {MAP_INFO[map].blurb}{mode === "online" && " This is an example. The server draws a new version for each match."}</figcaption></figure>
    </main>
  );
}

function RecordsPanel({ records }: { records: Records | "none" | null }) {
  if (records === null) return <p className="records">Loading the online records</p>;
  if (records === "none") return <p className="records">The online records are not available right now.</p>;
  const { totals: t, recent } = records;
  if (!t.matches) return <p className="records">Online matches you play alone against AI join the public records. None has been finished under these rules yet. Matches with friends stay private.</p>;
  const how = (o: string, cause: string | null) => (o === "victory" ? "Won" : o === "stalemate" ? "Stalemate" : cause === "hq" ? "Headquarters lost" : "Out of fuel");
  return <div className="records">
    <p>{t.matches} verified online {t.matches === 1 ? "match" : "matches"} against AI only: {t.victory} won, {t.defeat} lost, {t.stalemate} without a winner. People lasted {(t.rounds / t.matches).toFixed(1)} rounds on average.</p>
    <table><caption>Latest matches</caption><thead><tr><th>Map</th><th>Result</th><th>Rounds</th></tr></thead><tbody>{recent.slice(0, 5).map((r) => <tr key={r.at}><td>{MAP_INFO[r.map].title}</td><td>{how(r.outcome, r.cause)}</td><td>{r.rounds}</td></tr>)}</tbody></table>
  </div>;
}
