import { useEffect, useRef } from "react";
import type { Pointer } from "./tutorial.ts";

const LONG = 52, HALF = 20, GAP = 11, TURN = { above: 0, below: 180, left: -90, right: 90 };

/** The tutorial's pink arrows for everything that is not on the map. They lie over the page, ignore clicks, and follow what they point at. */
export function Pointers({ at }: { at: Pointer[] }) {
  const arrows = useRef<(SVGSVGElement | null)[]>([]);
  useEffect(() => {
    let id = 0;
    const place = () => {
      at.forEach((p, i) => {
        const target = document.querySelector(p.target), arrow = arrows.current[i];
        if (!arrow) return;
        const r = target?.getBoundingClientRect(), top = r && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        // Nothing to point at while the target is scrolled away or lies behind something else.
        if (!r || !top || !target!.contains(top)) { arrow.style.visibility = "hidden"; return; }
        // Panes stack on narrow screens. There the arrows are smaller and stand to the right, clear of the headings on the left.
        const narrow = innerWidth <= 1080, x = r.left + r.width * (narrow ? p.narrow ?? 0.8 : p.along ?? 0.5), y = r.top + r.height / 2;
        // Above the weather bar there is little room, so an arrow from above may shrink further to fit.
        const full = narrow ? 0.75 : 1, room = (r.top - GAP - 4) / LONG, long = LONG * full;
        const spots = { above: [x, r.top - GAP], below: [x, r.bottom + GAP], left: [r.left - GAP, y], right: [r.right + GAP, y] };
        const fits = { above: room > 0.6, below: r.bottom + GAP + long < innerHeight, left: r.left - GAP > long, right: r.right + GAP + long < innerWidth };
        const side = ([p.from, "above", "below"] as const).find((s) => fits[s]) ?? p.from, [tx, ty] = spots[side];
        arrow.style.transform = `translate(${tx - HALF}px, ${ty - LONG}px) rotate(${TURN[side]}deg) scale(${side === "above" ? Math.min(full, room) : full})`;
        arrow.style.visibility = "visible";
      });
      id = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(id);
  }, [at]);
  return at.map((p, i) => <svg key={p.target} ref={(el) => { arrows.current[i] = el; }} className="pointer" width={HALF * 2} height={LONG} viewBox="0 0 40 52" style={{ visibility: "hidden" }} aria-hidden="true"><path d="M12 2h16v22h10L20 50 2 24h10z" /></svg>);
}
