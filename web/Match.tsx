import { useEffect, useMemo, useRef, useState } from "react";
import { type Config, ROBOT_TYPES, TECH_IDS } from "../engine/config.ts";
import { neighbours, pathTo, passable } from "../engine/grid.ts";
import { MAP_INFO, type MapName } from "../engine/maps.ts";
import { attackRange, damageTo, inRange, mobility, moveBudget, reachable, shielded, validate } from "../engine/rules.ts";
import { type Action, type GameState, type Robot, type Site, active, extractionFor, fleetSize, forecast, isNight, liveDeposit, pending, robotAt, siteAt, upkeepParts } from "../engine/state.ts";
import { type Frame, type Seat, SessionError, type TurnView, rulesFor } from "../match/session.ts";
import type { AnySession } from "./App.tsx";
import { Board, Emblem, type Marks, NO_MARKS, RobotIcon } from "./Board.tsx";
import { Result } from "./Result.tsx";
import { Rules } from "./Rules.tsx";
import { saveLocal } from "./saved.ts";
import { FACTIONS, ROLE, SEATS, WEATHER, describe } from "./text.ts";

const PACE = { Normal: 650, Fast: 250, Instant: 0 } as const;
type Pace = keyof typeof PACE;
interface Line { key: number; f: number; text: string; mark: boolean }
interface Props { session: AnySession; fresh: boolean; onLeave: (finished: boolean) => void }

export function Match({ session, fresh, onLeave }: Props) {
  const { setup, map } = session, cfg = useMemo(() => rulesFor(setup), [setup]), people = setup.seats.filter((s) => s === "human").length;
  const [shown, setShown] = useState<{ view: TurnView; frame: Frame | null }>(() => ({ view: fresh ? session.start ?? session.opening[0]?.view ?? session.now().view : session.now().view, frame: null }));
  const [busy, setBusy] = useState<"playing" | "sending" | null>("playing"), [viewer, setViewer] = useState(() => setup.seats.indexOf("human")), [handoff, setHandoff] = useState(false), [ended, setEnded] = useState(false);
  const [log, setLog] = useState<Line[]>([]), [picked, setPicked] = useState<number | null>(null), [placing, setPlacing] = useState(false), [point, setPoint] = useState<number | null>(null), [sure, setSure] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null), [retry, setRetry] = useState<Action | null>(null), [pace, setPace] = useState<Pace>("Normal");
  const run = useRef(0), hurry = useRef<() => void>(() => {}), lock = useRef(true), lines = useRef(0), paceNow = useRef<Pace>(pace), last = useRef(-1);
  const history = useRef<{ frames: Frame[]; whole: boolean }>({ frames: [], whole: true });
  paceNow.current = pace;

  const { view, frame } = shown, state: GameState = useMemo(() => ({ ...view, map }), [view, map]), mine = busy === null && !handoff && !ended && !session.now().over;
  useEffect(() => { document.documentElement.dataset.time = isNight(state) ? "night" : "day"; }, [state]);

  const write = (frames: Frame[]) => {
    const add = frames.flatMap((fr) => fr.events.flatMap((e): Line[] => { const text = describe(e, cfg); return text ? [{ key: lines.current++, f: "f" in e ? e.f : -1, text, mark: e.k === "round" || e.k === "eliminated" || e.k === "result" }] : []; }));
    setLog((old) => [...old, ...add]);
  };
  /** Shows turns one by one, then hands over to whoever is next. Leaving the page or starting anew cancels it. */
  const play = async (frames: Frame[], quick = false) => {
    const id = ++run.current;
    setBusy("playing");
    let i = 0, rush = quick;
    for (; i < frames.length && !rush && PACE[paceNow.current]; i++) {
      const fr = frames[i], slow = fr.events.some((e) => e.k === "round" || e.k === "eliminated") ? 2.2 : fr.events.some((e) => e.k === "attack") ? 1.4 : 1;
      setShown({ view: fr.view, frame: fr });
      write([fr]);
      await new Promise<void>((ok) => { const t = setTimeout(ok, PACE[paceNow.current] * slow); hurry.current = () => { rush = true; clearTimeout(t); ok(); }; });
      if (run.current !== id) return;
    }
    write(frames.slice(i));
    const now = session.now(), next = active(now.view);
    setShown({ view: now.view, frame: null });
    setBusy(null);
    if (now.over) { setEnded(true); return; }
    lock.current = false;
    setViewer(next);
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

  const drop = () => { setPicked(null); setPlacing(false); setSure(null); setPoint(null); };
  const act = async (a: Action) => {
    if (lock.current) return;
    const why = validate({ ...session.now().view, map }, cfg, a);
    if (why) { setNote(`${why}.`); return; }
    lock.current = true;
    setBusy("sending"); setNote(null); setRetry(null);
    try {
      const frames = await session.act(a);
      if (session.kind === "local") saveLocal(session.replay());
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
  const again = () => { setEnded(false); setLog([]); drop(); setShown({ view: session.start ?? history.current.frames[0].view, frame: null }); void play(history.current.frames); };

  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { drop(); setNote(null); } };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);

  // ---- what is chosen, and what could be done with it
  const robot = state.robots.find((r) => r.id === picked), site = state.sites.find((x) => x.id === picked), own = (robot ?? site)?.owner === viewer && mine;
  const marks = useMemo((): Marks => {
    if (!robot || !mine) return NO_MARKS;
    const near = reachable(state, cfg, robot), stops = near.reduce<number[]>((out, d, p) => (d > 0 ? [...out, p] : out), []);
    if (robot.owner !== viewer) {
      const from = [robot.pos, ...stops], threat = map.terrain.flatMap((_, p) => (passable(map, p) && from.some((q) => inRange(state, cfg, robot, p, q)) ? [p] : []));
      return { ...NO_MARKS, threat };
    }
    if (placing) return { ...NO_MARKS, sites: neighbours(robot.pos, map.size).filter((at) => validate(state, cfg, { t: "construct", unit: robot.id, at }) === null) };
    const targets = [...state.robots, ...state.sites].filter((x) => validate(state, cfg, { t: "attack", unit: robot.id, target: x.pos }) === null).map((x) => ({ pos: x.pos, damage: damageTo(state, cfg, robot, x) }));
    return { ...NO_MARKS, moves: stops, targets, path: point !== null && near[point] > 0 ? [robot.pos, ...pathTo(map, near, point)] : [] };
  }, [state, cfg, map, robot, viewer, placing, point, mine]);

  const tile = (p: number) => {
    if (!mine) return;
    setNote(null); setSure(null);
    const here = robotAt(state, p) ?? siteAt(state, p);
    if (robot && own) {
      if (placing) { void act({ t: "construct", unit: robot.id, at: p }); return; }
      if (here?.id === robot.id) { drop(); return; }
      if (here && here.owner !== viewer && marks.targets.some((t) => t.pos === p)) { void act({ t: "attack", unit: robot.id, target: p }); return; }
      if (!here) { void act({ t: "move", unit: robot.id, to: p }); return; }
    }
    if (here) { setPicked(here.id === picked ? null : here.id); setPlacing(false); } else drop();
  };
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
  const hint = note ?? (busy === "sending" ? "Waiting for the server" : busy ? `${frame ? FACTIONS[frame.f] : "The match"} ${frame ? "is playing" : "begins"}` : ended || !mine ? "" : point !== null ? tileText(point)
    : placing ? "Pick a free tile beside the Harvester." : robot && own ? "Pick a marked tile to move there, or a marked target to attack." : robot ? "Shaded tiles are those it could hit after one move." : `${people > 1 ? `${FACTIONS[viewer]}, it is your turn` : "Your turn"}. Choose a robot or a structure on the map, build, or research.`);
  const roundCard = frame?.events.find((e) => e.k === "round");

  return (
    <main className="match">
      <header className="top" inert={ended}>
        <div className="when"><b>Round {state.round} of {cfg.maxRounds}</b><span className="cycles" role="img" aria-label={`Cycle ${state.cycle + 1} of ${cfg.cyclesPerRound}`}>{Array.from({ length: cfg.cyclesPerRound }, (_, i) => <i key={i} className={i < state.cycle ? "past" : i === state.cycle ? "now" : ""} />)}</span><span>{isNight(state) ? "Night" : "Day"}</span></div>
        <div className={`weather ${state.event}`}><b>{WEATHER[state.event].name}</b> <span>{WEATHER[state.event].effect}</span></div>
        <div className="tools">
          <label>Rival turns <select value={pace} onChange={(e) => setPace(e.target.value as Pace)}>{Object.keys(PACE).map((p) => <option key={p}>{p}</option>)}</select></label>
          <Rules cfg={cfg} f={viewer} /><button type="button" onClick={() => onLeave(session.now().over)}>{session.now().over ? "New match" : "Save and leave"}</button>
        </div>
      </header>

      <aside className="left" inert={ended}><Factions state={state} cfg={cfg} seats={setup.seats} people={people} playing={busy === "playing" && frame ? frame.f : active(state)} /><Log lines={log} /></aside>

      <section className="field" aria-label="Map" inert={ended}>
        <Board state={state} cfg={cfg} frame={frame} marks={marks} selected={robot?.pos ?? site?.pos ?? null} label={`Map of ${MAP_INFO[map.name as MapName].title}. Use the arrow keys to look around and Enter to choose.`} onTile={tile} onPoint={setPoint} tileText={tileText} />
        {roundCard?.k === "round" && <div className="roundcard" key={roundCard.round}><b>Round {roundCard.round}, {roundCard.night ? "night" : "day"}</b><span>{WEATHER[roundCard.event].name}{roundCard.event !== "clear" && `. ${WEATHER[roundCard.event].effect}`}</span></div>}
        <div className={note ? "hint alert" : "hint"}><span aria-live="polite">{hint}</span>
          {retry && <button type="button" onClick={() => void act(retry)}>Send again</button>}
          {busy === "playing" && <button type="button" onClick={() => hurry.current()}>Skip</button>}
          {!busy && !ended && session.now().over && <button type="button" onClick={() => setEnded(true)}>Show the result</button>}
        </div>
        {handoff && <div className="handoff" role="dialog" aria-label="Next player"><Emblem f={viewer} size={56} /><h2>{FACTIONS[viewer]} is next</h2><p>Pass the device to whoever plays {FACTIONS[viewer]}.</p><button type="button" className="primary" autoFocus onClick={() => setHandoff(false)}>Start turn</button></div>}
      </section>

      <aside className={mine ? "right" : "right off"} aria-label="Your faction" inert={ended || handoff}>
        <Reserves state={state} cfg={cfg} f={viewer} />
        {robot && <RobotPanel state={state} cfg={cfg} robot={robot} own={own} placing={placing} sure={sure} onPlacing={() => { setPlacing(!placing); setNote(null); }} onSure={setSure} onAct={act} />}
        {state.sites.filter((x) => x.owner === viewer).sort((a, b) => Number(b.id === picked) - Number(a.id === picked) || a.id - b.id).map((x, i) => <Production key={x.id} state={state} cfg={cfg} site={x} number={i} picked={x.id === picked} sure={sure} onSure={setSure} onAct={act} />)}
        <Research state={state} cfg={cfg} f={viewer} onAct={act} />
        <button type="button" className="pass" aria-disabled={!mine} onClick={() => void act({ t: "pass" })}>Pass this turn</button>
      </aside>

      {ended && session.now().report && <div className="veil"><Result setup={setup} report={session.now().report!} verified={session.kind === "online" ? session.verified() : null} seed={session.kind === "local" ? session.replay().seed : null}
        onAgain={history.current.whole && history.current.frames.length ? again : null} onClose={() => setEnded(false)} onLeave={() => onLeave(true)} /></div>}
    </main>
  );
}

/** A choice with its price. Choices that are not possible stay readable and say why when pressed. */
function Choice({ action, state, cfg, onAct, children, className = "", busy }: { action: Action; state: GameState; cfg: Config; onAct: (a: Action) => void; children: React.ReactNode; className?: string; busy?: boolean }) {
  const why = busy ? null : validate(state, cfg, action);
  return <button type="button" className={`choice ${className}`} aria-disabled={why !== null} title={why ?? undefined} onClick={() => onAct(action)}>{children}</button>;
}

function Factions({ state, cfg, seats, people, playing }: { state: GameState; cfg: Config; seats: Seat[]; people: number; playing: number }) {
  return <table className="factions"><caption>Turn order</caption><thead><tr><th scope="col">Faction</th><th scope="col">Fuel</th><th scope="col">Scrap</th><th scope="col">Robots</th></tr></thead><tbody>
    {state.order.map((f) => { const me = state.factions[f]; return <tr key={f} className={me.alive ? (f === playing && !state.result ? "now" : "") : "out"} aria-current={f === playing && me.alive ? "true" : undefined}>
      <th scope="row"><Emblem f={f} size={18} /><span>{FACTIONS[f]}<small>{seats[f] === "human" ? (people === 1 ? "You" : "Person") : SEATS[seats[f]].name}</small></span></th>
      {me.alive ? <><td>{me.fuel}</td><td>{me.scrap}</td><td>{fleetSize(state, f)}</td></> : <td colSpan={3}>{me.out!.cause === "hq" ? `Destroyed by ${FACTIONS[me.out!.by!]}` : "Out of fuel"}</td>}
      {me.alive && me.starvation > 0 && <td className="missed">Missed {me.starvation} of {cfg.starvationLimit}</td>}
    </tr>; })}
  </tbody></table>;
}

function Log({ lines }: { lines: Line[] }) {
  const ref = useRef<HTMLOListElement>(null);
  useEffect(() => { ref.current!.scrollTop = ref.current!.scrollHeight; }, [lines]);
  return <section className="log"><h2>What happened</h2><ol ref={ref} tabIndex={0} aria-label="Event log">{lines.slice(-150).map((l) => <li key={l.key} className={l.mark ? "mark" : ""}>{l.f >= 0 && <Emblem f={l.f} size={12} />}<span>{l.text}</span></li>)}</ol></section>;
}

function Reserves({ state, cfg, f }: { state: GameState; cfg: Config; f: number }) {
  const me = state.factions[f];
  if (!me.alive) return <section className="reserves"><h2>{FACTIONS[f]} is out</h2></section>;
  const next = forecast(state, cfg, f), net = next.fuel - next.upkeep, parts = upkeepParts(state, cfg, f), short = me.fuel + net < 0;
  const why = [`headquarters ${parts.hq}`, `robots ${parts.robots}`, parts.time && `rounds played ${parts.time}`, parts.night && `night ${parts.night}`, parts.coldsnap && `cold snap ${parts.coldsnap}`, parts.burners && `Lean Burners −1`].filter(Boolean).join(", ");
  return <section className="reserves"><h2><Emblem f={f} size={18} /> {FACTIONS[f]}</h2>
    <dl><div><dt>Fuel</dt><dd>{me.fuel}</dd></div><div><dt>Scrap</dt><dd>{me.scrap}</dd></div><div><dt>Robots</dt><dd>{fleetSize(state, f)}{pending(state, f) > 0 && `+${pending(state, f)}`}<small> of {cfg.robotCap}</small></dd></div></dl>
    <p className={short ? "forecast bad" : "forecast"}>At the end of this cycle: <b>+{next.fuel}</b> fuel income, <b>−{next.upkeep}</b> upkeep, +{next.scrap} scrap. {short ? "You cannot pay this." : net < 0 ? `At this rate your fuel lasts ${Math.floor(me.fuel / -net)} more cycles.` : ""}</p>
    <p className="why">Upkeep: {why}</p>
    {me.starvation > 0 && <p className="forecast bad">Missed payments: {me.starvation} of {cfg.starvationLimit}. At {cfg.starvationLimit} you are out.</p>}
  </section>;
}

function RobotPanel({ state, cfg, robot, own, placing, sure, onPlacing, onSure, onAct }: { state: GameState; cfg: Config; robot: Robot; own: boolean; placing: boolean; sure: string | null; onPlacing: () => void; onSure: (s: string) => void; onAct: (a: Action) => void }) {
  const d = cfg.robots[robot.type], [lo, hi] = attackRange(state, cfg, robot), refund = Math.floor(d.scrap * (cfg.recycleRefund ?? 0)), gain = extractionFor(state, cfg, robot), key = `recycle${robot.id}`;
  const factories = state.sites.filter((x) => x.owner === robot.owner && x.kind === "factory").length, poor = state.factions[robot.owner].scrap < cfg.factory.scrap;
  return <section className="robotpanel"><h2><RobotIcon type={robot.type} f={robot.owner} /> {!own && `${FACTIONS[robot.owner]} `}{d.name}</h2>
    <p>{ROLE[robot.type]}</p>
    <p>{robot.hp} of {d.hp} health. Moves {mobility(state, cfg, robot)}, reaches {lo === hi ? lo : `${lo} to ${hi}`}, hits for {d.damage + (state.factions[robot.owner].techs.includes("rounds") ? 1 : 0)}.{shielded(state, cfg, robot.owner, robot.pos) && ` Shielded: takes ${cfg.shield} less.`}{gain > 0 && ` Extracts ${gain} at the end of this cycle.`}</p>
    {own && moveBudget(state, cfg, robot) === 1 && state.factions[robot.owner].fuel === 0 && <p>Without fuel it can move one tile and cannot attack.</p>}
    {own && <div className="row">
      {d.extracts && <><Choice action={{ t: "boost", unit: robot.id }} state={state} cfg={cfg} onAct={onAct}>Boost<small>+{cfg.extraction.boost} fuel this cycle</small></Choice>
        <button type="button" className="choice" aria-pressed={placing} aria-disabled={poor || factories >= cfg.factory.cap} title={poor ? `Needs ${cfg.factory.scrap} scrap` : factories >= cfg.factory.cap ? `Factory limit reached (${cfg.factory.cap})` : undefined} onClick={onPlacing}>{placing ? "Stop placing" : "Build factory"}<small>{cfg.factory.scrap} scrap</small></button></>}
      <button type="button" className="choice" onClick={() => (sure === key ? onAct({ t: "recycle", unit: robot.id }) : onSure(key))}>{sure === key ? "Yes, recycle it" : "Recycle"}<small>get {refund} scrap back</small></button>
    </div>}
  </section>;
}

/** Orders at one structure. The headquarters and factories use the same controls. */
function Production({ state, cfg, site, number, picked, sure, onSure, onAct }: { state: GameState; cfg: Config; site: Site; number: number; picked: boolean; sure: string | null; onSure: (s: string) => void; onAct: (a: Action) => void }) {
  const hq = site.kind === "hq", key = `dismantle${site.id}`, order = site.order, total = order ? cfg.robots[order.type].cycles : 0;
  return <section className={picked ? "production picked" : "production"}><h2>{hq ? "Headquarters" : `Factory ${number || ""}`}<small>{site.hp} of {hq ? cfg.hqHp : cfg.factory.hp} health</small></h2>
    {order ? <div className="ordered"><RobotIcon type={order.type} f={site.owner} /><div><b>{cfg.robots[order.type].name}</b> {order.left ? `ready in ${order.left} ${order.left === 1 ? "cycle" : "cycles"}` : "waits for a free tile beside it"}<progress max={total} value={total - order.left} /></div></div>
      : <div className="grid">{ROBOT_TYPES.map((t) => <Choice key={t} action={{ t: "build", site: site.id, robot: t }} state={state} cfg={cfg} onAct={onAct}><RobotIcon type={t} f={site.owner} /><span>{cfg.robots[t].name}<small>{cfg.robots[t].scrap} scrap<br />{cfg.robots[t].cycles} cycles</small></span></Choice>)}</div>}
    {!hq && <button type="button" className="choice" onClick={() => (sure === key ? onAct({ t: "dismantle", site: site.id }) : onSure(key))}>{sure === key ? "Yes, dismantle it" : "Dismantle"}<small>get {Math.floor(cfg.factory.scrap * cfg.factory.refund)} scrap back{order ? ", the order is lost" : ""}</small></button>}
  </section>;
}

function Research({ state, cfg, f, onAct }: { state: GameState; cfg: Config; f: number; onAct: (a: Action) => void }) {
  return <section className="research"><h2>Technology</h2><div className="grid">{TECH_IDS.map((t) => state.factions[f].techs.includes(t)
    ? <div key={t} className="choice known"><span>{cfg.techs[t].name}<small>{cfg.techs[t].blurb}</small></span><b>Known</b></div>
    : <Choice key={t} action={{ t: "research", tech: t }} state={state} cfg={cfg} onAct={onAct}><span>{cfg.techs[t].name}, {cfg.techs[t].cost} scrap<small>{cfg.techs[t].blurb}</small></span></Choice>)}</div></section>;
}
