import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Config, TechId } from "../engine/config.ts";
import type { Faction } from "../engine/state.ts";
import { TECH_EFFECT } from "./text.ts";
import { placeTechs } from "./tree.ts";

interface Props { cfg: Config; me: Faction; own: boolean; /** The one the tutorial points at. */ guide?: string | null; onResearch: (t: TechId) => void }

const WIDE = 0.305;

export function TechTree({ cfg, me, own, guide = null, onResearch }: Props) {
  const box = useRef<HTMLDivElement>(null), [size, setSize] = useState({ w: 440, em: 16 }), places = useMemo(() => placeTechs(cfg), [cfg]);
  useLayoutEffect(() => {
    const read = () => setSize({ w: box.current!.clientWidth, em: parseFloat(getComputedStyle(document.documentElement).fontSize) });
    const seen = new ResizeObserver(read);
    seen.observe(box.current!); read();
    return () => seen.disconnect();
  }, []);
  const tall = 6 * size.em, gap = 1.7 * size.em, top = (line: number) => line * (tall + gap), known = (t: TechId) => me.techs.includes(t), of = (t: TechId) => places.find((p) => p.t === t)!;
  const edges = places.flatMap((p) => p.needs.map((n) => {
    const from = of(n), lean = Math.sign(p.x - from.x), x1 = (from.x + lean * 0.08) * size.w, x2 = (p.x - lean * 0.07) * size.w, y1 = top(from.line) + tall, y2 = top(p.line) - 7, bend = lean ? (y2 - y1) * 0.6 : 0;
    return { key: `${n}-${p.t}`, lit: known(n), x: x2, y: y2, d: `M${x1} ${y1}C${x1} ${y1 + bend} ${x2} ${y2 - bend} ${x2} ${y2}` };
  }));
  return <section className="techtree"><h2>Technology</h2>
    <div className="tree" ref={box} style={{ height: top(Math.max(...places.map((p) => p.line))) + tall }}>
      <svg width={size.w} height="100%" aria-hidden="true">{edges.sort((a, b) => Number(a.lit) - Number(b.lit)).map((e) => <g key={e.key} className={e.lit ? "link lit" : "link"}><path d={e.d} /><path className="tip" d={`M${e.x - 5.5} ${e.y - 2}h11l-5.5 9z`} /></g>)}</svg>
      {places.map(({ t, x, line, needs }) => {
        const d = cfg.techs[t]!, missing = needs.filter((n) => !known(n)), state = known(t) ? "known" : missing.length ? "locked" : me.scrap < d.cost ? "poor" : "open";
        const requires = needs.length ? `Needs ${needs.map((n) => cfg.techs[n]!.name).join(" and ")}. ` : "";
        const inside = <><b>{d.name}</b><small>{TECH_EFFECT[t]}</small><span className="status">{known(t) ? "Known" : `${d.cost} scrap`}{missing.length > 0 && !known(t) && <span className="sr">, locked</span>}</span></>;
        const props = { className: `tech ${state}${t === guide ? " guide" : ""}`, title: `${requires}${d.blurb}`, style: { left: `${(x - WIDE / 2) * 100}%`, width: `${WIDE * 100}%`, top: top(line), height: tall } };
        return own && !known(t) ? <button key={t} type="button" {...props} aria-disabled={state !== "open"} onClick={() => onResearch(t)}>{inside}</button> : <div key={t} {...props}>{inside}</div>;
      })}
    </div>
  </section>;
}
