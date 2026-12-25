import { type KeyboardEvent, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Config, RobotType } from "../engine/config.ts";
import { type GameMap, MOUNTAIN, SNOW, VOID, WATER, xOf, yOf } from "../engine/grid.ts";
import { type GameState, type Robot, type Site, liveDeposit } from "../engine/state.ts";
import type { Frame } from "../match/session.ts";

const T = 40;
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Each faction has a shape as well as a colour. */
export function Emblem({ f, size = 14 }: { f: number; size?: number }) {
  const shape = [<path key="0" d="M7 2.2l4.8 8.6H2.2z" />, <rect key="1" x="3" y="3" width="8" height="8" />, <circle key="2" cx="7" cy="7" r="4.3" />, <path key="3" d="M5.4 2.4h3.2v3h3v3.2h-3v3H5.4v-3h-3V5.4h3z" />][f];
  return <svg className={`emblem f${f}`} width={size} height={size} viewBox="0 0 14 14" aria-hidden="true"><rect width="14" height="14" rx="3" />{shape}</svg>;
}

const HULL: Record<RobotType, React.ReactNode> = {
  harvester: <><path className="metal" d="M-9-11l3-5 3 4 3-4 3 4 3-4 3 5z" /><rect className="hull" x="-10" y="-11" width="20" height="22" rx="3" /></>,
  raider: <path className="hull" d="M0-16L10 3 8 11H-8L-10 3z" />,
  mortar: <><rect className="metal" x="-2.5" y="-18" width="5" height="16" /><circle className="hull" r="10.5" /></>,
  bulwark: <><path className="metal" d="M-14-7Q0-19 14-7L12-3Q0-13-12-3z" /><rect className="hull" x="-11" y="-6" width="22" height="17" rx="2" /></>,
};
const LETTER: Record<RobotType, string> = { harvester: "H", raider: "R", mortar: "M", bulwark: "B" };

export function RobotShape({ type, f }: { type: RobotType; f: number }) {
  return <g className={`robot f${f}`}><rect className="track" x="-13" y="-10" width="5" height="21" rx="2" /><rect className="track" x="8" y="-10" width="5" height="21" rx="2" />{HULL[type]}<text className="letter" y="5">{LETTER[type]}</text></g>;
}
export const RobotIcon = ({ type, f }: { type: RobotType; f: number }) => <svg className="icon" viewBox="-19 -19 38 38" aria-hidden="true"><RobotShape type={type} f={f} /></svg>;

const Badge = ({ f }: { f: number }) => (
  <g className={`badge f${f}`} transform="translate(-17 -17)"><rect width="11" height="11" rx="2.5" />{[<path key="0" d="M5.5 2l3.6 6.6H1.9z" />, <rect key="1" x="2.7" y="2.7" width="5.6" height="5.6" />, <circle key="2" cx="5.5" cy="5.5" r="3.1" />, <path key="3" d="M4.4 2h2.2v2.4H9v2.2H6.6V9H4.4V6.6H2V4.4h2.4z" />][f]}</g>
);
const Health = ({ hp, max, y }: { hp: number; max: number; y: number }) => <g className={hp / max <= 0.4 ? "health low" : "health"}><rect x="-14" y={y} width="28" height="4" rx="1" /><rect x="-14" y={y} width={(28 * hp) / max} height="4" rx="1" /></g>;

/** The land itself. It never changes during a match. */
const Terrain = memo(function Terrain({ map }: { map: GameMap }) {
  const solid = map.terrain.map((t, p) => ({ t, p, x: xOf(p, map.size) * T, y: yOf(p, map.size) * T })).filter((q) => q.t !== VOID);
  return <g className="terrain">
    {solid.map(({ p, x, y }) => <rect key={p} className="cliff" x={x - 0.5} y={y + 9} width={T + 1} height={T + 1} />)}
    {solid.map(({ t, p, x, y }) => <rect key={p} className={t === WATER ? "water" : (p * 7919) % 5 < 2 ? "snow alt" : "snow"} x={x - 0.25} y={y - 0.25} width={T + 0.5} height={T + 0.5} />)}
    {solid.map(({ t, p, x, y }) => t === MOUNTAIN ? <g key={p} transform={`translate(${x} ${y})`}><path className="rock" d="M2 37L15 8l8 13 5-7 11 23z" /><path className="rock shade" d="M15 8l8 13 3 16H17z" /><path className="cap" d="M15 8l-5 11 4-2 2 4 3-3 2 1z" /></g>
      : t === WATER ? <path key={p} className="wave" d={`M${x + 7} ${y + 15}q5-4 10 0t10 0M${x + 13} ${y + 27}q5-4 10 0t10 0`} /> : null)}
    {solid.map(({ t, p, x, y }) => t === SNOW ? <rect key={p} className="grid" x={x} y={y} width={T} height={T} /> : null)}
  </g>;
});

function Deposits({ map, remaining }: { map: GameMap; remaining: number[] }) {
  return <>{map.deposits.map((d, i) => remaining[i] > 0 && (
    <g key={d.pos} className={`deposit ${d.kind}`} transform={`translate(${xOf(d.pos, map.size) * T + T / 2} ${yOf(d.pos, map.size) * T + T / 2})`}>
      <rect className="pad" x="-17" y="-17" width="34" height="34" rx="6" />
      {d.kind === "fuel" ? <path className="sign" d="M0-13c5 7 8 10 8 14a8 8 0 0 1-16 0c0-4 3-7 8-14z" /> : <path className="sign" d="M-2.5-13h5l1 4 4-1.5 2.5 4.3-3 2.7 3 2.8-2.5 4.3-4-1.5-1 4h-5l-1-4-4 1.5-2.5-4.3 3-2.8-3-2.7 2.5-4.3 4 1.5z" />}
      <text y="16.5">{remaining[i]}</text>
    </g>
  ))}</>;
}

/** Slides a piece along the path it took. The state already says where it stands; this only shows how it got there. */
function Moving({ frame, unit, size, children }: { frame: Frame | null; unit: number; size: number; children: React.ReactNode }) {
  const ref = useRef<SVGGElement>(null);
  useLayoutEffect(() => {
    const e = frame?.events.find((x) => x.k === "move" && x.unit === unit);
    if (!e || e.k !== "move" || reduced()) return;
    const end = e.path.at(-1)!;
    const a = ref.current!.animate(e.path.map((p) => ({ transform: `translate(${(xOf(p, size) - xOf(end, size)) * T}px, ${(yOf(p, size) - yOf(end, size)) * T}px)` })), { duration: 80 + 80 * e.path.length, easing: "ease-in-out" });
    return () => a.cancel();
  }, [frame, unit, size]);
  return <g ref={ref}>{children}</g>;
}

function Effects({ frame, size }: { frame: Frame; size: number }) {
  const at = (p: number) => [xOf(p, size) * T + T / 2, yOf(p, size) * T + T / 2] as const;
  return <g className="effects">{frame.events.map((e, i) => {
    if (e.k === "attack") {
      const [x1, y1] = at(e.from), [x2, y2] = at(e.to);
      return <g key={i}><line x1={x1} y1={y1} x2={x2} y2={y2} pathLength={1} /><circle className="hit" cx={x2} cy={y2} r="15" /><text className="damage" x={x2} y={y2 - 14}>{e.destroyed ? "Destroyed" : `−${e.damage}`}</text>{e.salvage > 0 && <text className="gain" x={x1} y={y1 - 14}>{`+${e.salvage} scrap`}</text>}</g>;
    }
    if (e.k === "spawn" || e.k === "construct" || e.k === "boost" || e.k === "order") { const [x, y] = at(e.pos); return <circle key={i} className="ring" cx={x} cy={y} r="19" />; }
    if (e.k === "recycle" || e.k === "dismantle") { const [x, y] = at(e.pos); return <text key={i} className="gain" x={x} y={y}>{`+${e.refund} scrap`}</text>; }
    return null;
  })}</g>;
}

export interface Marks { moves: number[]; targets: { pos: number; damage: number }[]; sites: number[]; threat: number[]; path: number[] }
export const NO_MARKS: Marks = { moves: [], targets: [], sites: [], threat: [], path: [] };

interface Props {
  state: GameState; cfg: Config; frame?: Frame | null; marks?: Marks;
  /** The faction whose turn it is. Its tiles pulse, more strongly when a person has to choose. */
  turn?: { f: number; person: boolean } | null;
  /** The tile the tutorial's arrow points at. */
  guide?: number | null; selected?: number | null; label: string;
  onTile?: (pos: number) => void; onPoint?: (pos: number | null) => void; tileText?: (pos: number) => string;
}

export function Board({ state, cfg, frame = null, marks = NO_MARKS, turn = null, guide = null, selected = null, label, onTile, onPoint, tileText }: Props) {
  const { map } = state, n = map.size, [cursor, setCursor] = useState<number | null>(null), [keys, setKeys] = useState(false);
  const box = useMemo(() => {
    const land = map.terrain.flatMap((t, p) => (t === VOID ? [] : [p])), xs = land.map((p) => xOf(p, n)), ys = land.map((p) => yOf(p, n));
    const x = Math.min(...xs), y = Math.min(...ys);
    return `${x * T - 14} ${y * T - 14} ${(Math.max(...xs) - x + 1) * T + 28} ${(Math.max(...ys) - y + 1) * T + 38}`;
  }, [map, n]);
  const place = (p: number) => `translate(${xOf(p, n) * T + T / 2} ${yOf(p, n) * T + T / 2})`, corner = (p: number) => ({ x: xOf(p, n) * T, y: yOf(p, n) * T });
  useEffect(() => { if (cursor !== null) onPoint?.(cursor); }, [cursor]); // eslint-disable-line react-hooks/exhaustive-deps

  const key = (e: KeyboardEvent) => {
    const step = { ArrowUp: -n, ArrowDown: n, ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (step !== undefined) {
      e.preventDefault(); setKeys(true);
      const from = cursor ?? selected ?? map.hqs[0], to = from + step;
      if (to >= 0 && to < n * n && !(Math.abs(step) === 1 && yOf(to, n) !== yOf(from, n))) setCursor(to);
    } else if ((e.key === "Enter" || e.key === " ") && cursor !== null) { e.preventDefault(); onTile?.(cursor); }
  };
  const site = (x: Site) => (
    <g key={x.id} transform={place(x.pos)} className={`site f${x.owner}`}>
      {x.kind === "hq" ? <path className="hull" d="M0-19L17-9.5V9.5L0 19-17 9.5V-9.5z" /> : <path className="hull" d="M-16 15V-6l8-7v7l8-7v7l8-7v28z" transform="translate(2 -2)" />}
      <text className="letter" y="5">{x.kind === "hq" ? "HQ" : "F"}</text>
      <Badge f={x.owner} />
      <Health hp={x.hp} max={x.kind === "hq" ? cfg.hqHp : cfg.factory.hp} y={14} />
      {x.order && <g className="order" transform="translate(12 -12)"><circle r="7.5" /><text y="3.5">{x.order.left || "!"}</text></g>}
    </g>
  );
  const robot = (r: Robot) => (
    <g key={r.id} transform={place(r.pos)}>
      <Moving frame={frame} unit={r.id} size={n}>
        {r.boosted && <circle className="boosted" r="18" />}
        <RobotShape type={r.type} f={r.owner} /><Badge f={r.owner} /><Health hp={r.hp} max={cfg.robots[r.type].hp} y={14} />
      </Moving>
    </g>
  );
  return (
    <svg className={onTile ? "board live" : "board"} viewBox={box} role={onTile ? "application" : "img"} aria-label={label} tabIndex={onTile ? 0 : undefined} onKeyDown={onTile && key}
      onBlur={() => setKeys(false)} onPointerLeave={() => onPoint?.(null)}>
      <Terrain map={map} />
      <g className="marks">
        {marks.threat.map((p) => <rect key={p} className="threat" {...corner(p)} width={T} height={T} />)}
        {marks.moves.map((p) => <rect key={p} className="move" {...corner(p)} width={T} height={T} />)}
      </g>
      <Deposits map={map} remaining={state.remaining} />
      {turn && <g key={`${turn.f}${turn.person}`} className={`turn f${turn.f}${turn.person ? " person" : ""}`}>{[...state.sites, ...state.robots].filter((x) => x.owner === turn.f).map((x) => <rect key={x.id} x={xOf(x.pos, n) * T + 1} y={yOf(x.pos, n) * T + 1} width={T - 2} height={T - 2} rx="6" />)}</g>}
      <g className="marks">
        {marks.moves.map((p) => liveDeposit(state, p) < 0 ? <circle key={p} className="dot" cx={xOf(p, n) * T + T / 2} cy={yOf(p, n) * T + T / 2} r="4" /> : <rect key={p} className="stop" x={xOf(p, n) * T + 1.5} y={yOf(p, n) * T + 1.5} width={T - 3} height={T - 3} rx="7" />)}
        {marks.sites.map((p) => <rect key={p} className="build" x={xOf(p, n) * T + 3} y={yOf(p, n) * T + 3} width={T - 6} height={T - 6} rx="4" />)}
        {marks.path.length > 1 && <polyline className="path" points={marks.path.map((p) => `${xOf(p, n) * T + T / 2},${yOf(p, n) * T + T / 2}`).join(" ")} />}
        {selected !== null && <rect className="selected" x={xOf(selected, n) * T + 1} y={yOf(selected, n) * T + 1} width={T - 2} height={T - 2} rx="5" />}
      </g>
      {state.sites.map(site)}
      {state.robots.map(robot)}
      {state.robots.map((r) => { const i = liveDeposit(state, r.pos); return i >= 0 && <g key={r.id} className={`amount ${map.deposits[i].kind}`} transform={place(r.pos)}><rect x="1" y="-19.5" width="18" height="11" rx="2.5" /><text x="10" y="-10.6">{state.remaining[i]}</text></g>; })}
      <g className="marks">
        {marks.targets.map(({ pos, damage }) => <g key={pos} className="target" transform={place(pos)}><circle r="18" /><path d="M0-22v8M0 14v8M-22 0h8M14 0h8" /><text x="15" y="19">{`−${damage}`}</text></g>)}
        {keys && cursor !== null && <rect className="cursor" x={xOf(cursor, n) * T + 2} y={yOf(cursor, n) * T + 2} width={T - 4} height={T - 4} />}
      </g>
      {frame && <Effects key={`${frame.view.turn}`} frame={frame} size={n} />}
      {onTile && map.terrain.map((t, p) => t !== VOID && <rect key={p} className="touch" data-pos={p} {...corner(p)} width={T} height={T} onClick={() => { setCursor(null); setKeys(false); onTile(p); }} onPointerEnter={() => onPoint?.(p)}><title>{tileText?.(p)}</title></rect>)}
      {guide !== null && <g className="guide" transform={place(guide)}><rect x={-T / 2} y={-T / 2} width={T} height={T} rx="6" /><path d="M-6-50h12v14h9L0-20-15-36h9z" /></g>}
    </svg>
  );
}
