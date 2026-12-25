import { useEffect, useMemo, useRef, useState } from "react";
import { MAP_INFO, MAP_NAMES, type MapName } from "../engine/maps.ts";
import { seeded } from "../engine/rng.ts";
import { newMatch } from "../engine/state.ts";
import { CURRENT, type Seat, SessionError, rulesFor } from "../match/session.ts";
import { Board, Emblem } from "./Board.tsx";
import { type LobbyTicket, type LobbyView, inviteLink, showCode, stepLobby, viewLobby } from "./online.ts";
import { FACTIONS } from "./text.ts";

interface Props { ticket: LobbyTicket; first: LobbyView; waiting: boolean; onStarted: (id: string) => void; onLeave: (why: string | null) => void }

/** Where friends gather. The host picks the map and starts whenever they like; AI factions take the seats that are still open. */
export function Lobby({ ticket, first, waiting, onStarted, onLeave }: Props) {
  const [l, setL] = useState(first), [note, setNote] = useState<string | null>(null), [copied, setCopied] = useState<"code" | "link" | null>(null), [busy, setBusy] = useState(false);
  const done = useRef(false), held = useRef(false), asked = useRef(0), host = l.me === 0, code = showCode(l.code), alone = !l.seats.includes("friend");
  /** Answers can overtake each other, so only the latest question counts. */
  const ask = async (question: () => Promise<LobbyView>, loud = false) => {
    const n = ++asked.current;
    try {
      const v = await question();
      if (done.current || n !== asked.current) return;
      setL(v); if (loud) setNote(null);
      if (v.status === "started" && v.id) { done.current = true; onStarted(v.id); }
    } catch (e) {
      if (done.current || n !== asked.current) return;
      if (e instanceof SessionError && e.kind === "gone") { done.current = true; onLeave("The lobby has closed."); return; }
      setNote(e instanceof SessionError && e.kind !== "offline" ? e.message : "No contact with the server. Trying again.");
    }
  };
  useEffect(() => {
    done.current = false;
    const look = () => { if (!held.current) void ask(() => viewLobby(ticket)); }, timer = setInterval(look, 2000);
    document.addEventListener("visibilitychange", look);
    return () => { done.current = true; clearInterval(timer); document.removeEventListener("visibilitychange", look); };
  }, [ticket]); // eslint-disable-line react-hooks/exhaustive-deps
  const change = async (what: "settings" | "start", body = {}) => { held.current = true; setBusy(true); await ask(() => stepLobby(ticket, what, body), true); setBusy(false); held.current = false; };
  const leave = () => { done.current = true; void stepLobby(ticket, "leave").catch(() => {}); onLeave(null); };
  const copy = async (what: "code" | "link") => { try { await navigator.clipboard.writeText(what === "code" ? code : inviteLink(l.code)); setCopied(what); } catch { setNote(`Copying is not allowed here. The link is ${inviteLink(l.code)}`); } };

  const seats: Seat[] = l.seats.map((s) => (s === "open" ? "warlord" : "human")), cfg = rulesFor({ v: CURRENT, map: l.map, seats });
  const preview = useMemo(() => newMatch({ cfg, chance: seeded(7), map: l.map }), [l.map, l.factions]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <main className="setup lobby">
      <section className="intro">
        <h1>Online lobby</h1>
        <div className="code"><p>Friends join with this code</p><b aria-label={`Code ${[...l.code].join(" ")}`}>{code}</b>
          <div className="row"><button type="button" onClick={() => void copy("code")}>{copied === "code" ? "Code copied" : "Copy code"}</button><button type="button" onClick={() => void copy("link")}>{copied === "link" ? "Link copied" : "Copy invitation link"}</button></div></div>
        <h2>Players</h2>
        <ul className="seats" aria-live="polite">{l.seats.map((s, f) => <li key={f} className={s}><Emblem f={f} size={26} /><b>{FACTIONS[f]}</b><span>{f === l.me ? (host ? "You, the host" : "You") : s === "host" ? "The host" : s === "friend" ? "Friend" : "Open"}</span><small>{s === "open" ? "An AI plays if nobody joins" : ""}</small></li>)}</ul>
        <fieldset className="count" disabled={!host || busy}><legend>Factions</legend>{[3, 4].map((n) => <label key={n}><input type="radio" name="count" checked={l.factions === n} onChange={() => void change("settings", { map: l.map, factions: n })} /><span>{n}</span></label>)}</fieldset>
        <fieldset className="maps" disabled={!host || busy}><legend>Map</legend>{MAP_NAMES.map((m) => <label key={m}><input type="radio" name="map" checked={l.map === m} onChange={() => void change("settings", { map: m as MapName, factions: l.factions })} /><span>{MAP_INFO[m].title}</span></label>)}</fieldset>
        {note && <p className="trouble" role="alert">{note}</p>}
        <div className="go">
          {host && <button type="button" className="primary" disabled={busy || waiting} onClick={() => void change("start")}>{waiting || busy ? "Contacting the server" : "Start match"}</button>}
          <button type="button" onClick={leave}>{host ? "Close the lobby" : "Leave the lobby"}</button>
          <small>{!host ? "The host starts the match." : alone ? "You can start whenever you like. Alone, you play against AI factions, and the result joins the public records." : "You can start whenever you like. Matches with friends stay private."}</small>
        </div>
      </section>
      <figure className="preview"><Board state={preview} cfg={cfg} label={`Map preview: ${MAP_INFO[l.map].title}`} /><figcaption><b>{MAP_INFO[l.map].title}</b> {MAP_INFO[l.map].blurb} This is an example. The server draws a new version for each match.</figcaption></figure>
    </main>
  );
}
