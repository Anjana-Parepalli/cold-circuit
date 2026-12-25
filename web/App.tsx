import { useEffect, useState } from "react";
import { type LocalSession, localSession } from "../match/local.ts";
import type { Replay } from "../match/replay.ts";
import { type Seat, SessionError } from "../match/session.ts";
import { Match } from "./Match.tsx";
import { Lobby } from "./Lobby.tsx";
import { type LobbyEntry, type OnlineSession, enterOnline, invited, joinLobby, openLobby, resumeOnline, startOnline, viewLobby } from "./online.ts";
import { saveLobby, saveLocal, saveOnline, savedLobby, savedLocal, savedOnline } from "./saved.ts";
import { type Choice, Setup } from "./Setup.tsx";
import { PRACTICE } from "./tutorial.ts";

export type AnySession = LocalSession | OnlineSession;
/** Ways out of a match: keep it for later, drop it, or begin again with the same setup. */
export type Exit = "keep" | "forget" | "restart";
/** A match that is only watched never replaces, or deletes, the one a person could continue. The tutorial does not either. */
const played = (m: { seats: Seat[] }) => m.seats.includes("human");
interface Playing { session: AnySession; fresh: boolean; tutorial: boolean; key: number }

export function App() {
  const [playing, setPlaying] = useState<Playing | null>(null), [waiting, setWaiting] = useState(false), [trouble, setTrouble] = useState<string | null>(null), [lobby, setLobby] = useState<LobbyEntry | null>(null);
  useEffect(() => { if (!playing) { document.documentElement.dataset.time = "day"; delete document.documentElement.dataset.weather; } }, [playing]);

  const enter = (session: AnySession, fresh: boolean, tutorial = false) => { setTrouble(null); setPlaying((p) => ({ session, fresh, tutorial, key: (p?.key ?? 0) + 1 })); };
  const online = async (get: () => Promise<OnlineSession>, fresh: boolean) => {
    setWaiting(true); setTrouble(null);
    try { const s = await get(); saveOnline(s.ticket); enter(s, fresh); } catch (e) {
      if (e instanceof SessionError && e.kind === "gone") saveOnline(null);
      setTrouble(e instanceof SessionError && e.kind === "offline" ? "The server did not answer. Try again, or play on this device instead." : e instanceof Error ? e.message : "Something went wrong.");
    }
    setWaiting(false);
  };
  /** Opens, joins or returns to a lobby. */
  const gather = async (get: () => Promise<LobbyEntry>) => {
    setWaiting(true); setTrouble(null);
    try { const l = await get(); saveLobby(l.ticket); setLobby(l); } catch (e) {
      if (e instanceof SessionError && e.kind === "gone") saveLobby(null);
      setTrouble(e instanceof SessionError && e.kind === "offline" ? "The server did not answer. Try again." : e instanceof Error ? e.message : "Something went wrong.");
    }
    setWaiting(false);
  };
  const back = (t = savedLobby()) => { if (t) void gather(async () => ({ ticket: t, view: await viewLobby(t) })); };
  const join = (code: string) => { const t = savedLobby(); if (t?.code === code) back(t); else void gather(() => joinLobby(code)); };
  // An invitation link, also when it is pasted into a tab that already shows the game.
  useEffect(() => {
    const read = () => { const code = invited(location.hash); if (!code) return; history.replaceState(null, "", location.pathname); if (!playing && !lobby) join(code); };
    read(); addEventListener("hashchange", read);
    return () => removeEventListener("hashchange", read);
  }, [playing, lobby]); // eslint-disable-line react-hooks/exhaustive-deps
  const local = (r: Replay, fresh: boolean, tutorial = false) => { if (played(r) && !tutorial) saveLocal(r); enter(localSession(r), fresh, tutorial); };
  const start = (c: Choice) => { if (c.mode === "tutorial") local(PRACTICE, true, true); else if (c.mode === "online") void gather(() => openLobby(c.map, c.factions)); else local(c.replay, true); };
  const resume = (which: "local" | "online" | "lobby") => {
    if (which === "lobby") { back(); return; }
    const r = savedLocal(), t = savedOnline();
    if (which === "online" && t) void online(() => resumeOnline(t), false);
    // A stored match that no longer replays is dropped rather than left to fail on every visit.
    if (which === "local" && r) try { local(r, false); } catch { saveLocal(null); setTrouble("The stored match could not be read. Start a new one."); }
  };
  const exit = (how: Exit) => {
    const { session: s, tutorial } = playing!;
    if (how === "restart" && s.kind === "local") { local({ ...s.replay(), actions: [] }, true, tutorial); return; }
    // The old online match stays available until the server has really started the new one.
    if (how === "restart") void online(() => startOnline(s.setup.map, s.setup.seats.length), true);
    if (how === "forget" && played(s.setup) && !tutorial) { if (s.kind === "local") saveLocal(null); else saveOnline(null); }
    setPlaying(null);
  };
  if (playing) return <Match key={playing.key} session={playing.session} fresh={playing.fresh} tutorial={playing.tutorial} onExit={exit} />;
  const out = (why: string | null) => { saveLobby(null); setLobby(null); setTrouble(why); };
  if (lobby) return <Lobby key={lobby.ticket.code} ticket={lobby.ticket} first={lobby.view} waiting={waiting} onLeave={out}
    onStarted={(id) => { const { token } = lobby.ticket; saveOnline({ id, token }); void online(() => enterOnline({ id, token }), true).then(() => { saveLobby(null); setLobby(null); }); }} />;
  return <Setup waiting={waiting} trouble={trouble} onStart={start} onResume={resume} onJoin={join} />;
}
