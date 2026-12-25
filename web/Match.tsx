import { useEffect, useMemo, useRef, useState } from "react";
import { type Config, ROBOT_TYPES } from "../engine/config.ts";
import { neighbours, pathTo, passable } from "../engine/grid.ts";
import { MAP_INFO, type MapName } from "../engine/maps.ts";
import { type GameEvent, attackRange, damageTo, inRange, mobility, moveBudget, packBonus, power, reachable, shielded, validate } from "../engine/rules.ts";
import { type Action, type GameState, type Robot, type Site, active, buildCycles, extractionFor, fleetSize, forecast, isNight, liveDeposit, pending, robotAt, siteAt, upkeepParts } from "../engine/state.ts";
import { sameAction } from "../match/action.ts";
import { type Frame, type Seat, SessionError, type TurnView, rulesFor } from "../match/session.ts";
import type { AnySession, Exit } from "./App.tsx";
import { Board, Emblem, type Marks, NO_MARKS, RobotIcon } from "./Board.tsx";
import { Coach } from "./Coach.tsx";
import { fuelAlarm } from "./fuel.ts";
import { Odds } from "./Odds.tsx";
import { Pointers } from "./Pointers.tsx";
import { Result } from "./Result.tsx";
import { Rules } from "./Rules.tsx";
import { saveLocal, saveSpeed, savedSpeed } from "./saved.ts";
import { Sky } from "./Sky.tsx";
import { cuesOf, play as sound } from "./sound.ts";
import { SoundButton } from "./SoundButton.tsx";
import { Speed } from "./Speed.tsx";
import { TechTree } from "./TechTree.tsx";
import { FACTIONS, ROLE, SEATS, WEATHER, describe } from "./text.ts";
import { LESSONS, type Spot, arrowAt, pointersOf } from "./tutorial.ts";

type RoundEvent = Extract<GameEvent, { k: "round" }>;
const roundIn = (frames: Frame[]) => frames.flatMap((fr) => fr.events).filter((e): e is RoundEvent => e.k === "round").at(-1) ?? null;
const SPOTS: Record<Spot, string> = { turn: "turnbar", reserves: "reserves", weather: "top", factions: "factions", info: "visiting", rules: "howto", coach: "coach" };
/** Seconds a person's own action stays on screen before the rivals answer. */
const OWN_TURN = 0.7;
interface Line { key: number; f: number; text: string; mark: boolean }
interface Props { session: AnySession; fresh: boolean; tutorial: boolean; onExit: (how: Exit) => void }

export function Match({ session, fresh, tutorial, onExit }: Props) {
  const { setup, map } = session, cfg = useMemo(() => rulesFor(setup), [setup]), watching = !setup.seats.includes("human");
  /** The faction played in this browser. Null when several people share it, or nobody plays. */
  const own1 = session.kind === "online" ? session.me : null, friends = session.kind === "online" && setup.seats.filter((s) => s === "human").length > 1;
  /** People at this device. Friends elsewhere are not among them. */
  const people = own1 !== null ? 1 : setup.seats.filter((s) => s === "human").length;
  const [shown, setShown] = useState<{ view: TurnView; frame: Frame | null }>(() => ({ view: fresh ? session.start ?? session.opening[0]?.view ?? session.now().view : session.now().view, frame: null }));
  const [busy, setBusy] = useState<"playing" | "sending" | null>("playing"), [viewer, setViewer] = useState(() => own1 ?? Math.max(0, setup.seats.indexOf("human"))), [handoff, setHandoff] = useState(false), [ended, setEnded] = useState(false);
  const [log, setLog] = useState<Line[]>([]), [picked, setPicked] = useState<number | null>(null), [placing, setPlacing] = useState(false), [point, setPoint] = useState<number | null>(null), [sure, setSure] = useState<string | null>(null), [rival, setRival] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null), [retry, setRetry] = useState<Action | null>(null), [pace, setPace] = useState(savedSpeed), [paused, setPaused] = useState(false), [card, setCard] = useState<RoundEvent | null>(null), [contact, setContact] = useState(true), [idle, setIdle] = useState<(number | null)[]>(() => (session.kind === "online" ? session.idle() : []));
  /** The tutorial's lesson, or null once it is over. */
  const [step, setStep] = useState<number | null>(tutorial ? 0 : null), lesson = step === null ? null : LESSONS[step];
  const run = useRef(0), rush = useRef(false), one = useRef(false), hold = useRef(false), lock = useRef(true), lines = useRef(0), paceNow = useRef(pace), last = useRef(-1);
  const history = useRef<{ frames: Frame[]; whole: boolean }>({ frames: [], whole: true });
  paceNow.current = pace; hold.current = paused;

  const { view, frame } = shown, state: GameState = useMemo(() => ({ ...view, map }), [view, map]), waits = friends && busy === null && !ended && !session.now().over && active(view) !== own1, mine = busy === null && !handoff && !ended && !session.now().over && !waits;
  useEffect(() => { const page = document.documentElement.dataset; page.time = isNight(state) ? "night" : "day"; page.weather = state.event; }, [state]);

  const write = (frames: Frame[]) => {
    const add = frames.flatMap((fr) => fr.events.flatMap((e): Line[] => { const text = describe(e, cfg); return text ? [{ key: lines.current++, f: "f" in e ? e.f : -1, text, mark: e.k === "round" || e.k === "eliminated" || e.k === "result" }] : []; }));
    setLog((old) => [...old, ...add]);
  };
  const person = (f: number) => (own1 !== null ? f === own1 : setup.seats[f] === "human");
  /** Waits for one turn's time. The speed, pausing and skipping all take effect at once, also in the middle of a turn. */
  const beat = (id: number, own: boolean) => new Promise<void>((done) => {
    let spent = 0, before = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      if (!hold.current) spent += now - before;
      before = now;
      if (run.current === id && !rush.current && !one.current && spent < 1000 * (own ? Math.min(OWN_TURN, paceNow.current) : paceNow.current)) return;
      if (run.current === id && hold.current && !rush.current && !one.current) return;
      clearInterval(timer); one.current = false; done();
    }, 20);
  });
  /** Shows turns one by one, then hands over to whoever is next. Leaving the page or starting anew cancels it. */
  const play = async (frames: Frame[], quick = false) => {
    const id = ++run.current;
    setBusy("playing");
    rush.current = quick; one.current = false;
    let i = 0;
    for (; i < frames.length && !rush.current; i++) {
      const fr = frames[i], begins = roundIn([fr]);
      setShown({ view: fr.view, frame: fr });
      write([fr]);
      if (begins) setCard(begins);
      sound(cuesOf(fr.events, person));
      await beat(id, person(fr.f));
      if (run.current !== id) return;
    }
    const rest = frames.slice(i), begins = quick ? null : roundIn(rest);
    write(rest);
    if (begins) setCard(begins);
    const now = session.now(), next = active(now.view);
    // Skipped turns: only what matters. Then a sign that it is a person's turn again.
    if (!quick) sound(cuesOf(rest.flatMap((fr) => fr.events), person, true));
    if (!quick && !watching && !now.over && (friends ? next === own1 && frames.length > 0 : frames.length > 1)) sound([{ sound: "turn", gain: 1, wait: 0.05 }]);
    setShown({ view: now.view, frame: null });
    setBusy(null);
    if (now.over) { setEnded(true); return; }
    // While a friend chooses, this browser only looks for news.
    lock.current = friends && next !== own1;
    if (own1 === null) setViewer(next);
    if (people > 1 && next !== last.current) setHandoff(true);
    last.current = next;
  };
  useEffect(() => {
    // Turns before the first choice are shown for a new match and only listed for a resumed one.
    setLog([]); last.current = -1; lock.current = true;
    history.current = { frames: [...session.opening], whole: session.kind === "local" || fresh };
    void play(session.opening, !fresh);
    return () => { run.current++; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** With friends: asks for their turns while waiting, and tells the server now and then that this player is still here. */
  const latest = useRef(busy); latest.current = busy;
  useEffect(() => {
    if (!friends || session.kind !== "online") return;
    let asking = false, before = performance.now();
    const ask = async (now = false) => {
      const free = latest.current === null, pause = free && lock.current ? 2000 : 10_000;
      if (asking || session.now().over || (!now && performance.now() - before < pause)) return;
      asking = true; before = performance.now();
      try {
        const frames = await session.news(free ? undefined : "sign");
        setContact(true); setIdle(session.idle());
        if (frames.length) { history.current.frames.push(...frames); drop(); setNote(null); void play(frames); }
      } catch (e) { if (e instanceof SessionError && e.kind === "gone") { setNote(e.message); lock.current = true; } else setContact(false); }
      asking = false;
    };
    const timer = setInterval(() => void ask(), 500), look = () => { if (!document.hidden) void ask(true); };
    document.addEventListener("visibilitychange", look);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", look); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const drop = () => { setPicked(null); setPlacing(false); setSure(null); setPoint(null); setRival(null); };
  const act = async (a: Action) => {
    if (lock.current) return;
    // Lessons build on each other, so each accepts only its own action.
    if (lesson && !(lesson.want && sameAction(a, lesson.want))) { setNote(lesson.want ? "The tutorial asks for something else first. Follow the pink arrow or frame." : lesson.look ? "First click a rival." : "First press Next in the tutorial."); return; }
    const why = validate({ ...session.now().view, map }, cfg, a);
    if (why) { setNote(`${why}.`); return; }
    lock.current = true;
    setBusy("sending"); setNote(null); setRetry(null);
    try {
      const frames = await session.act(a);
      if (session.kind === "local" && !tutorial) saveLocal(session.replay());
      if (lesson) setStep((n) => n! + 1);
      history.current.frames.push(...frames);
      drop();
      await play(frames);
    } catch (e) {
      const kind = e instanceof SessionError ? e.kind : "refused";
      setBusy(null); lock.current = false;
      setNote(kind === "offline" ? "The server did not answer, so your action is not confirmed yet." : e instanceof Error ? e.message : "Something went wrong.");
      if (kind === "offline") setRetry(a);
      if (kind === "gone") lock.current = true;
      if (kind === "stale") { drop(); history.current.whole = false; void play([], true); }
    }
  };
  const again = () => { setEnded(false); setPaused(false); setCard(null); setLog([]); drop(); setShown({ view: session.start ?? history.current.frames[0].view, frame: null }); void play(history.current.frames); };

  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { drop(); setNote(null); } };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);

  // ---- what is chosen, and what could be done with it
  const robot = state.robots.find((r) => r.id === picked), site = state.sites.find((x) => x.id === picked), own = (robot ?? site)?.owner === viewer && mine;
  const marks = useMemo((): Marks => {
    if (!robot) return NO_MARKS;
    const near = reachable(state, cfg, robot), stops = near.reduce<number[]>((out, d, p) => (d > 0 ? [...out, p] : out), []);
    if (watching || robot.owner !== viewer) {
      const from = [robot.pos, ...stops], threat = map.terrain.flatMap((_, p) => (passable(map, p) && from.some((q) => inRange(state, cfg, robot, p, q)) ? [p] : []));
      return { ...NO_MARKS, threat };
    }
    if (!mine) return NO_MARKS;
    if (placing) return { ...NO_MARKS, sites: neighbours(robot.pos, map.size).filter((at) => validate(state, cfg, { t: "construct", unit: robot.id, at }) === null) };
    const targets = [...state.robots, ...state.sites].filter((x) => validate(state, cfg, { t: "attack", unit: robot.id, target: x.pos }) === null).map((x) => ({ pos: x.pos, damage: damageTo(state, cfg, robot, x) }));
    return { ...NO_MARKS, moves: stops, targets, path: point !== null && near[point] > 0 ? [robot.pos, ...pathTo(map, near, point)] : [] };
  }, [state, cfg, map, robot, viewer, placing, point, mine, watching]);

  const tile = (p: number) => {
    if (ended || handoff) return;
    // While others play, a click only looks at what is there.
    const here = robotAt(state, p) ?? siteAt(state, p);
    if (mine) { setNote(null); setSure(null); }
    if (robot && own) {
      if (placing) { void act({ t: "construct", unit: robot.id, at: p }); return; }
      if (here?.id === robot.id) { drop(); return; }
      if (here && here.owner !== viewer && marks.targets.some((t) => t.pos === p)) { void act({ t: "attack", unit: robot.id, target: p }); return; }
      if (!here) { void act({ t: "move", unit: robot.id, to: p }); return; }
    }
    if (here && here.id !== picked) { setPicked(here.id); setPlacing(false); setRival(here.owner === viewer && !watching ? null : here.owner); } else drop();
  };
  /** Whose information the middle pane shows. Everything in it is public. */
  const subject = rival ?? (watching ? state.order.find((f) => state.factions[f].alive) ?? 0 : viewer), acting = rival === null && !watching;
  const look = (f: number) => { drop(); setNote(null); setRival(f === viewer && !watching ? null : f); };
  /** Whose turn is on screen, or null when nobody is about to act. */
  const turn = ended || busy === "sending" || (state.result && !frame) ? null : { f: busy === "playing" && frame ? frame.f : active(state), person: mine };
  const tileText = (p: number): string => {
    const r = robotAt(state, p), x = siteAt(state, p), i = liveDeposit(state, p), parts: string[] = [];
    if (r) parts.push(`${FACTIONS[r.owner]} ${cfg.robots[r.type].name}, ${r.hp} of ${cfg.robots[r.type].hp} health`);
    if (x) parts.push(`${FACTIONS[x.owner]} ${x.kind === "hq" ? "headquarters" : "factory"}, ${x.hp} of ${x.kind === "hq" ? cfg.hqHp : cfg.factory.hp} health`);
    if (i >= 0) parts.push(`${map.deposits[i].kind === "fuel" ? "Fuel" : "Scrap"} deposit, ${state.remaining[i]} left`);
    if (!parts.length) parts.push(["Nothing", "Snow", "Mountain, impassable", "Open water, impassable"][map.terrain[p]]);
    const target = marks.targets.find((t) => t.pos === p);
    if (target) parts.push(`Attack for ${target.damage} damage and ${cfg.fuelCost.attack} fuel`);
    if (marks.path.at(-1) === p) parts.push(state.factions[viewer].fuel ? `Move here: ${marks.path.length - 1} ${marks.path.length === 2 ? "tile" : "tiles"}, ${cfg.fuelCost.move} fuel` : "Move here: one tile, free without fuel");
    return parts.join(". ");
  };
  const want = mine ? lesson?.want : undefined, press = want?.t === "build" ? want.robot : want?.t === "research" ? want.tech : null, spot = mine ? lesson?.spot : undefined;
  useEffect(() => { if (mine && lesson?.look && rival !== null) setStep((n) => n! + 1); }, [mine, lesson, rival]);
  // Brings what the lesson points at into view, also where the panes scroll or stack.
  useEffect(() => { if (mine && lesson) document.querySelector(spot ? `[data-spot="${spot}"] .${SPOTS[spot]}` : ".guide")?.scrollIntoView({ block: spot === "info" ? "start" : "center", behavior: "smooth" }); }, [mine, lesson, spot, picked, rival]);

  const quiet = waits ? idle[active(state)] ?? 0 : 0;
  const hint = note ?? (!contact ? "No contact with the server. Trying again." : busy === "sending" ? "Waiting for the server" : point !== null && (mine || watching) ? tileText(point) : waits ? (quiet >= 60 ? `No contact with ${FACTIONS[active(state)]}. An AI plays for them until they return.` : quiet >= 25 ? `No contact with ${FACTIONS[active(state)]} for ${quiet} seconds. After a minute an AI plays for them.` : `Waiting for your friend to choose.${state.factions[viewer].alive ? "" : " You are out, but you can watch."}`) : !mine ? ""
    : placing ? "Pick a free tile beside the Harvester." : robot && own ? "Pick a marked tile to move there, or a marked target to attack." : robot ? "Shaded tiles are those it could hit after one move." : "Choose a glowing robot or structure, build, or research.");
  /** Who acts, in words. The bar above the map is the one place that says so. */
  const actor = busy === "playing" ? frame?.f ?? null : waits ? active(state) : mine || handoff || busy === "sending" ? viewer : null, plays = actor === null ? "" : setup.seats[actor] === "human" ? (friends && actor !== own1 ? "Friend" : "Person") : SEATS[setup.seats[actor]].name;
  const title = mine || busy === "sending" ? (people > 1 ? `${FACTIONS[viewer]}'s turn` : "Your turn") : handoff ? `${FACTIONS[viewer]} is next` : actor !== null ? `${FACTIONS[actor]}'s turn` : busy ? "The match begins" : "The match is over";
  const below = mine || busy === "sending" ? (people > 1 ? "Choose one action" : `You are ${FACTIONS[viewer]}`) : paused && busy ? `${plays}, paused` : watching || people > 1 || actor === viewer ? plays : [plays, `you are ${FACTIONS[viewer]}`].filter(Boolean).join(", ").replace(/^y/, "Y");

  // A person's own fuel, also while rivals play. With several people at one device, only the one whose turn it is.
  const alarm = watching || ended || handoff || (people > 1 && !mine) ? null : fuelAlarm(state, cfg, viewer);

  return (
    <main className={`match${watching ? " watching" : ""}${lesson ? " teaching" : ""}`} data-spot={spot}>
      <header className="top" inert={ended}>
        <div className="when"><b>Round {state.round} of {cfg.maxRounds}</b><span className="cycles" role="img" aria-label={`Cycle ${state.cycle + 1} of ${cfg.cyclesPerRound}`}>{Array.from({ length: cfg.cyclesPerRound }, (_, i) => <i key={i} className={i < state.cycle ? "past" : i === state.cycle ? "now" : ""} />)}</span><span>{isNight(state) ? "Night" : "Day"}</span></div>
        <div className="tools">
          <Speed value={pace} onChange={(v) => { setPace(v); saveSpeed(v); }} />
          <SoundButton />
          <Rules cfg={cfg} f={subject} />
          {watching || tutorial ? <><button type="button" onClick={tutorial ? () => onExit("restart") : again}>Start over</button><button type="button" onClick={() => onExit("forget")}>Leave</button></>
            : session.now().over ? <button type="button" onClick={() => onExit("forget")}>New match</button> : <Leave online={session.kind === "online"} friends={friends} onExit={onExit} />}
        </div>
        <div className={`weather ${state.event}`}><small>Weather now</small><b>{WEATHER[state.event].name}</b> <span>{WEATHER[state.event].effect}</span></div>
        <Odds state={state} cfg={cfg} />
      </header>
      {lesson && !ended && <Coach step={step!} waiting={!mine} state={state} cfg={cfg} onNext={() => { look(viewer); setStep(step! + 1); }} onStop={() => { setStep(null); look(viewer); }} onLeave={() => onExit("forget")} />}
      {lesson && mine && <Pointers at={pointersOf(lesson)} />}

      <aside className="side" aria-label="Turn order and events" inert={ended || handoff}><Factions state={state} cfg={cfg} seats={setup.seats} people={people} own={own1} playing={busy === "playing" && frame ? frame.f : active(state)} shown={subject} onLook={look} /><Log lines={log} /></aside>

      <aside className={`info f${subject} ${mine || watching ? "" : "off"}`} aria-label={acting ? "Your faction" : `${FACTIONS[subject]}, ${watching ? "a faction" : "a rival"}`} inert={ended || handoff}>
        {rival !== null && !watching && <div className="visiting"><span>You are looking at a rival.</span><button type="button" className={press ? "guide" : undefined} onClick={() => look(viewer)}>Back to {FACTIONS[viewer]}</button></div>}
        <Reserves state={state} cfg={cfg} f={subject} seat={setup.seats[subject]} own={acting} />
        {robot && <RobotPanel state={state} cfg={cfg} robot={robot} own={own} placing={placing} sure={sure} onPlacing={() => { setPlacing(!placing); setNote(null); }} onSure={setSure} onAct={act} />}
        {state.sites.filter((x) => x.owner === subject).sort((a, b) => Number(b.id === picked) - Number(a.id === picked) || a.id - b.id).map((x, i) => <Production key={x.id} state={state} cfg={cfg} site={x} number={i} own={acting} guide={press} picked={x.id === picked} sure={sure} onSure={setSure} onAct={act} />)}
        <TechTree cfg={cfg} me={state.factions[subject]} own={acting} guide={press} onResearch={(tech) => void act({ t: "research", tech })} />
        {acting && <button type="button" className="pass" aria-disabled={!mine} onClick={() => void act({ t: "pass" })}>Pass this turn</button>}
      </aside>

      <section className={alarm ? `field fuel-${alarm.level}` : "field"} aria-label="Map" inert={ended}>
        <div className={`turnbar ${mine || busy === "sending" ? "yours" : actor !== null ? `rival f${actor}` : ""}`} key={mine ? `mine${viewer}` : "others"}>
          {actor !== null && <Emblem f={actor} size={34} />}
          <div className="who"><b>{title}</b><small>{below}</small></div>
          {alarm && <b className="fuelalarm" role="status">{alarm.text}</b>}
          <span className={note ? "hint alert" : "hint"} aria-live={watching ? "off" : "polite"}>{hint}</span>
          {retry && <button type="button" onClick={() => void act(retry)}>Send again</button>}
          {watching && busy === "playing" && <><button type="button" onClick={() => setPaused(!paused)}>{paused ? "Continue" : "Pause"}</button>{paused && <button type="button" onClick={() => { one.current = true; }}>Next turn</button>}</>}
          {busy === "playing" && <button type="button" onClick={() => { rush.current = true; }}>{watching ? "Skip to the end" : "Skip"}</button>}
          {!busy && !ended && session.now().over && <button type="button" onClick={() => setEnded(true)}>Show the result</button>}
        </div>
        <div className="stage"><Board state={state} cfg={cfg} frame={frame} marks={marks} turn={turn} guide={arrowAt(want, picked, state)} selected={robot?.pos ?? site?.pos ?? null} label={`Map of ${MAP_INFO[map.name as MapName].title}. Use the arrow keys to look around and Enter to choose.`} onTile={tile} onPoint={setPoint} tileText={tileText} /><Sky event={state.event} night={isNight(state)} /></div>
        {card && <div className="roundcard" key={card.round} aria-hidden="true"><b>Round {card.round}, {card.night ? "night" : "day"}</b><span>{WEATHER[card.event].name}{card.event !== "clear" && `. ${WEATHER[card.event].effect}`}</span></div>}
        {handoff && <div className="handoff" role="dialog" aria-label="Next player"><Emblem f={viewer} size={56} /><h2>{FACTIONS[viewer]} is next</h2><p>Pass the device to whoever plays {FACTIONS[viewer]}.</p><button type="button" className="primary" autoFocus onClick={() => setHandoff(false)}>Start turn</button></div>}
      </section>

      {ended && session.now().report && <div className="veil"><Result setup={setup} own={own1} report={session.now().report!} verified={session.kind === "online" ? session.verified() : null} seed={session.kind === "local" ? session.replay().seed : null}
        onAgain={history.current.whole && history.current.frames.length ? again : null} onClose={() => setEnded(false)} onLeave={() => onExit("forget")} /></div>}
    </main>
  );
}

/** A choice with its price. Choices that are not possible stay readable and say why when pressed. */
function Choice({ action, state, cfg, onAct, children, className = "", busy }: { action: Action; state: GameState; cfg: Config; onAct: (a: Action) => void; children: React.ReactNode; className?: string; busy?: boolean }) {
  const why = busy ? null : validate(state, cfg, action);
  return <button type="button" className={`choice ${className}`} aria-disabled={why !== null} title={why ?? undefined} onClick={() => onAct(action)}>{children}</button>;
}

function Factions({ state, cfg, seats, people, own, playing, shown, onLook }: { state: GameState; cfg: Config; seats: Seat[]; people: number; own: number | null; playing: number; shown: number; onLook: (f: number) => void }) {
  return <table className="factions"><caption>Turn order</caption><thead><tr><th scope="col">Faction</th><th scope="col">Fuel</th><th scope="col">Scrap</th><th scope="col">Robots</th></tr></thead><tbody>
    {state.order.map((f) => { const me = state.factions[f]; return <tr key={f} className={`${me.alive ? (f === playing && !state.result ? "now" : "") : "out"} ${f === shown ? "shown" : ""}`} onClick={() => onLook(f)} aria-current={f === playing && me.alive ? "true" : undefined}>
      <th scope="row"><Emblem f={f} size={18} /><button type="button" aria-pressed={f === shown} title={`Show ${FACTIONS[f]}`}>{FACTIONS[f]}<small>{seats[f] === "human" ? (own !== null ? (f === own ? "You" : "Friend") : people === 1 ? "You" : "Person") : SEATS[seats[f]].name}</small>{me.alive && me.starvation > 0 && <small className="missed">Missed {me.starvation} of {cfg.starvationLimit}</small>}</button></th>
      {me.alive ? <><td>{me.fuel}</td><td>{me.scrap}</td><td>{fleetSize(state, f)}</td></> : <td colSpan={3}>{me.out!.cause === "hq" ? `Destroyed by ${FACTIONS[me.out!.by!]}` : "Out of fuel"}</td>}
    </tr>; })}
  </tbody></table>;
}

function Log({ lines }: { lines: Line[] }) {
  const ref = useRef<HTMLOListElement>(null);
  useEffect(() => { ref.current!.scrollTop = ref.current!.scrollHeight; }, [lines]);
  return <section className="log"><h2>What happened</h2><ol ref={ref} tabIndex={0} aria-label="Event log">{lines.slice(-150).map((l) => <li key={l.key} className={l.mark ? "mark" : ""}>{l.f >= 0 && <Emblem f={l.f} size={12} />}<span>{l.text}</span></li>)}</ol></section>;
}

function Reserves({ state, cfg, f, seat, own }: { state: GameState; cfg: Config; f: number; seat: Seat; own: boolean }) {
  const me = state.factions[f];
  if (!me.alive) return <section className="reserves"><h2><Emblem f={f} size={18} /> {FACTIONS[f]} is out</h2><p>{me.out!.cause === "hq" ? `${FACTIONS[me.out!.by!]} destroyed its headquarters.` : "It ran out of fuel."}</p></section>;
  const next = forecast(state, cfg, f), net = next.fuel - next.upkeep, parts = upkeepParts(state, cfg, f), short = me.fuel + net < 0;
  const why = [`headquarters ${parts.hq}`, `robots ${parts.robots}`, parts.time && `rounds played ${parts.time}`, parts.night && `night ${parts.night}`, parts.coldsnap && `cold snap ${parts.coldsnap}`, parts.burners && `Lean Burners −1`].filter(Boolean).join(", ");
  return <section className="reserves"><h2><Emblem f={f} size={18} /> {FACTIONS[f]}{seat !== "human" && <small>{SEATS[seat].name}. {SEATS[seat].blurb}</small>}</h2>
    <dl><div><dt>Fuel</dt><dd>{me.fuel}</dd></div><div><dt>Scrap</dt><dd>{me.scrap}</dd></div><div><dt>Robots</dt><dd>{fleetSize(state, f)}{pending(state, f) > 0 && `+${pending(state, f)}`}<small> of {cfg.robotCap}</small></dd></div></dl>
    <p className={short ? "forecast bad" : "forecast"}>At the end of this cycle: <b>+{next.fuel}</b> fuel income, <b>−{next.upkeep}</b> upkeep, +{next.scrap} scrap. {short ? `${own ? "You" : "They"} cannot pay this.` : net < 0 ? `At this rate ${own ? "your" : "their"} fuel lasts ${Math.floor(me.fuel / -net)} more ${Math.floor(me.fuel / -net) === 1 ? "cycle" : "cycles"}.` : ""}</p>
    <p className="why">Upkeep: {why}</p>
    {me.starvation > 0 && <p className="forecast bad">Missed payments: {me.starvation} of {cfg.starvationLimit}. At {cfg.starvationLimit} {own ? "you are" : "they are"} out.</p>}
  </section>;
}

function RobotPanel({ state, cfg, robot, own, placing, sure, onPlacing, onSure, onAct }: { state: GameState; cfg: Config; robot: Robot; own: boolean; placing: boolean; sure: string | null; onPlacing: () => void; onSure: (s: string) => void; onAct: (a: Action) => void }) {
  const d = cfg.robots[robot.type], [lo, hi] = attackRange(state, cfg, robot), refund = Math.floor(d.scrap * (cfg.recycleRefund ?? 0)), gain = extractionFor(state, cfg, robot), key = `recycle${robot.id}`;
  const bonus = packBonus(state, cfg, robot), factories = state.sites.filter((x) => x.owner === robot.owner && x.kind === "factory").length, poor = state.factions[robot.owner].scrap < cfg.factory.scrap;
  return <section className="robotpanel"><h2><RobotIcon type={robot.type} f={robot.owner} /> {!own && `${FACTIONS[robot.owner]} `}{d.name}</h2>
    <p>{ROLE[robot.type]}</p>
    <p>{robot.hp} of {d.hp} health. Moves {mobility(state, cfg, robot)}, reaches {lo === hi ? lo : `${lo} to ${hi}`}, hits for {power(state, cfg, robot)}.{bonus > 0 ? ` ${bonus} of that comes from the Raider beside it.` : robot.type === "raider" && cfg.pack > 0 ? " Hits harder with another Raider beside it." : ""}{shielded(state, cfg, robot.owner, robot.pos) && ` Shielded: takes ${cfg.shield} less.`}{gain > 0 && ` Extracts ${gain} at the end of this cycle.`}</p>
    {own && moveBudget(state, cfg, robot) === 1 && state.factions[robot.owner].fuel === 0 && <p>Without fuel it can move one tile and cannot attack.</p>}
    {own && <div className="row">
      {d.extracts && <><Choice action={{ t: "boost", unit: robot.id }} state={state} cfg={cfg} onAct={onAct}>Boost<small>+{cfg.extraction.boost} fuel this cycle</small></Choice>
        <button type="button" className="choice" aria-pressed={placing} aria-disabled={poor || factories >= cfg.factory.cap} title={poor ? `Needs ${cfg.factory.scrap} scrap` : factories >= cfg.factory.cap ? `Factory limit reached (${cfg.factory.cap})` : undefined} onClick={onPlacing}>{placing ? "Stop placing" : "Build factory"}<small>{cfg.factory.scrap} scrap</small></button></>}
      <button type="button" className="choice" onClick={() => (sure === key ? onAct({ t: "recycle", unit: robot.id }) : onSure(key))}>{sure === key ? "Yes, recycle it" : "Recycle"}<small>get {refund} scrap back</small></button>
    </div>}
  </section>;
}

/** Orders at one structure. The headquarters and factories use the same controls. */
function Production({ state, cfg, site, number, own, guide, picked, sure, onSure, onAct }: { state: GameState; cfg: Config; site: Site; number: number; own: boolean; guide: string | null; picked: boolean; sure: string | null; onSure: (s: string) => void; onAct: (a: Action) => void }) {
  const hq = site.kind === "hq", key = `dismantle${site.id}`, order = site.order, total = order ? Math.max(order.left, buildCycles(state, cfg, site.owner, order.type)) : 0, ready = (t: Robot["type"]) => { const n = buildCycles(state, cfg, site.owner, t); return `${n} ${n === 1 ? "cycle" : "cycles"}`; };
  return <section className={picked ? "production picked" : "production"}><h2>{hq ? "Headquarters" : `Factory ${number || ""}`}<small>{site.hp} of {hq ? cfg.hqHp : cfg.factory.hp} health</small></h2>
    {order ? <div className="ordered"><RobotIcon type={order.type} f={site.owner} /><div><b>{cfg.robots[order.type].name}</b> {order.left ? `ready in ${order.left} ${order.left === 1 ? "cycle" : "cycles"}` : "waits for a free tile beside it"}<progress max={total} value={total - order.left} /></div></div>
      : !own ? <p>Nothing on order.</p> : <div className="grid">{ROBOT_TYPES.map((t) => <Choice key={t} className={t === guide ? "guide" : ""} action={{ t: "build", site: site.id, robot: t }} state={state} cfg={cfg} onAct={onAct}><RobotIcon type={t} f={site.owner} /><span>{cfg.robots[t].name}<small>{cfg.robots[t].scrap} scrap<br />{ready(t)}</small></span></Choice>)}</div>}
    {own && !hq && <button type="button" className="choice" onClick={() => (sure === key ? onAct({ t: "dismantle", site: site.id }) : onSure(key))}>{sure === key ? "Yes, dismantle it" : "Dismantle"}<small>get {Math.floor(cfg.factory.scrap * cfg.factory.refund)} scrap back{order ? ", the order is lost" : ""}</small></button>}
  </section>;
}

/** One way out with three clear consequences. Nothing is lost before a choice is made here. */
function Leave({ online, friends, onExit }: { online: boolean; friends: boolean; onExit: (how: Exit) => void }) {
  const ref = useRef<HTMLDialogElement>(null), name = friends ? "Leave" : "Leave or restart";
  return <>
    <button type="button" onClick={() => ref.current!.showModal()}>{name}</button>
    <dialog ref={ref} className="leave" aria-label={name} onClick={(e) => { if (e.target === ref.current) ref.current!.close(); }}><div>
      <h2>{name}</h2>
      <button type="button" className="primary" autoFocus onClick={() => ref.current!.close()}>Keep playing</button>
      <button type="button" onClick={() => onExit("keep")}>Save and leave<small>{friends ? "An AI plays for you after a minute without you. Come back from the start screen within 48 hours, if the match is still running." : online ? "Continue from the start screen within 48 hours of your last action." : "Continue later from the start screen on this device."}</small></button>
      {!friends && <button type="button" onClick={() => onExit("restart")}>Restart<small>{online ? "Gives up this match and starts a new online one on the same type of map." : "Back to the first turn. Same map, seats and weather. Your progress is lost."}</small></button>}
      <button type="button" className="danger" onClick={() => onExit("forget")}>Abandon without saving<small>{friends ? "Back to the start screen for good. An AI plays on for you, so your friends can finish." : <>Back to the start screen. This match cannot be continued{online ? " and does not enter the records" : ""}.</>}</small></button>
    </div></dialog>
  </>;
}
