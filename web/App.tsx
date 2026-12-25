import { useEffect, useState } from "react";
import { type LocalSession, localSession } from "../match/local.ts";
import type { Replay } from "../match/replay.ts";
import { SessionError } from "../match/session.ts";
import { Match } from "./Match.tsx";
import { type OnlineSession, resumeOnline, startOnline } from "./online.ts";
import { saveLocal, saveOnline, savedLocal, savedOnline } from "./saved.ts";
import { type Choice, Setup } from "./Setup.tsx";

export type AnySession = LocalSession | OnlineSession;
interface Playing { session: AnySession; fresh: boolean; key: number }

export function App() {
  const [playing, setPlaying] = useState<Playing | null>(null), [waiting, setWaiting] = useState(false), [trouble, setTrouble] = useState<string | null>(null);
  useEffect(() => { if (!playing) document.documentElement.dataset.time = "day"; }, [playing]);

  const enter = (session: AnySession, fresh: boolean) => { setTrouble(null); setPlaying((p) => ({ session, fresh, key: (p?.key ?? 0) + 1 })); };
  const online = async (get: () => Promise<OnlineSession>, fresh: boolean) => {
    setWaiting(true); setTrouble(null);
    try { const s = await get(); saveOnline(s.ticket); enter(s, fresh); } catch (e) {
      if (e instanceof SessionError && e.kind === "gone") saveOnline(null);
      setTrouble(e instanceof SessionError && e.kind === "offline" ? "The server did not answer. Try again, or play on this device instead." : e instanceof Error ? e.message : "Something went wrong.");
    }
    setWaiting(false);
  };
  const local = (r: Replay, fresh: boolean) => { saveLocal(r); enter(localSession(r), fresh); };
  const start = (c: Choice) => { if (c.mode === "online") void online(() => startOnline(c.map), true); else local(c.replay, true); };
  const resume = (which: "local" | "online") => {
    const r = savedLocal(), t = savedOnline();
    if (which === "online" && t) void online(() => resumeOnline(t), false);
    // A stored match that no longer replays is dropped rather than left to fail on every visit.
    if (which === "local" && r) try { local(r, false); } catch { saveLocal(null); setTrouble("The stored match could not be read. Start a new one."); }
  };
  const leave = (finished: boolean) => {
    if (finished && playing) { if (playing.session.kind === "local") saveLocal(null); else saveOnline(null); }
    setPlaying(null);
  };
  return playing ? <Match key={playing.key} session={playing.session} fresh={playing.fresh} onLeave={leave} /> : <Setup waiting={waiting} trouble={trouble} onStart={start} onResume={resume} />;
}
