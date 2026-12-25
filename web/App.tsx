import { useEffect, useState } from "react";
import { type LocalSession, localSession } from "../match/local.ts";
import type { Replay } from "../match/replay.ts";
import { type Seat, SessionError } from "../match/session.ts";
import { Match } from "./Match.tsx";
import { type OnlineSession, resumeOnline, startOnline } from "./online.ts";
import { saveLocal, saveOnline, savedLocal, savedOnline } from "./saved.ts";
import { type Choice, Setup } from "./Setup.tsx";
import { PRACTICE } from "./tutorial.ts";

export type AnySession = LocalSession | OnlineSession;
/** Ways out of a match: keep it for later, drop it, or begin again with the same setup. */
export type Exit = "keep" | "forget" | "restart";
/** A match that is only watched never replaces, or deletes, the one a person could continue. The tutorial does not either. */
const played = (m: { seats: Seat[] }) => m.seats.includes("human");
interface Playing { session: AnySession; fresh: boolean; tutorial: boolean; key: number }

export function App() {
  const [playing, setPlaying] = useState<Playing | null>(null), [waiting, setWaiting] = useState(false), [trouble, setTrouble] = useState<string | null>(null);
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
  const local = (r: Replay, fresh: boolean, tutorial = false) => { if (played(r) && !tutorial) saveLocal(r); enter(localSession(r), fresh, tutorial); };
  const start = (c: Choice) => { if (c.mode === "tutorial") local(PRACTICE, true, true); else if (c.mode === "online") void online(() => startOnline(c.map), true); else local(c.replay, true); };
  const resume = (which: "local" | "online") => {
    const r = savedLocal(), t = savedOnline();
    if (which === "online" && t) void online(() => resumeOnline(t), false);
    // A stored match that no longer replays is dropped rather than left to fail on every visit.
    if (which === "local" && r) try { local(r, false); } catch { saveLocal(null); setTrouble("The stored match could not be read. Start a new one."); }
  };
  const exit = (how: Exit) => {
    const { session: s, tutorial } = playing!;
    if (how === "restart" && s.kind === "local") { local({ ...s.replay(), actions: [] }, true, tutorial); return; }
    // The old online match stays available until the server has really started the new one.
    if (how === "restart") void online(() => startOnline(s.setup.map), true);
    if (how === "forget" && played(s.setup) && !tutorial) { if (s.kind === "local") saveLocal(null); else saveOnline(null); }
    setPlaying(null);
  };
  return playing ? <Match key={playing.key} session={playing.session} fresh={playing.fresh} tutorial={playing.tutorial} onExit={exit} /> : <Setup waiting={waiting} trouble={trouble} onStart={start} onResume={resume} />;
}
