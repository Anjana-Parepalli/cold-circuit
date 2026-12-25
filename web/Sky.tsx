import { useEffect, useRef } from "react";
import type { EventId } from "../engine/config.ts";

const COUNT = { blizzard: 190, coldsnap: 42 };

/** Weather drawn over the map. It never takes clicks, and stays thin so that robots and numbers remain readable. */
export function Sky({ event, night }: { event: EventId; night: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (event === "clear") return;
    const canvas = ref.current!, g = canvas.getContext("2d")!, still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const flakes = Array.from({ length: COUNT[event] }, () => ({ x: Math.random(), y: Math.random(), z: 0.35 + Math.random() * 0.65, a: Math.random() * 6.3 }));
    let w = 0, h = 0, id = 0, before = performance.now();
    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - before) / 1000); before = now;
      g.clearRect(0, 0, w, h);
      g.lineCap = "round";
      // Small maps on small screens get fewer flakes, so the map is never buried.
      for (const f of flakes.slice(0, Math.ceil(flakes.length * Math.min(1, (w * h) / 560000)))) {
        if (event === "blizzard") {
          // Gusts: the wind swells and eases, but always drives hard to the left.
          const gust = 1 + 0.35 * Math.sin(now / 900), vx = -760 * f.z * gust, vy = 250 * f.z;
          f.x += (vx * dt) / w; f.y += (vy * dt) / h;
          const x = f.x * w, y = f.y * h;
          g.strokeStyle = `rgba(255,255,255,${(night ? 0.55 : 0.85) * f.z})`; g.lineWidth = 2.6 * f.z;
          g.beginPath(); g.moveTo(x, y); g.lineTo(x + 34 * f.z, y - 11 * f.z); g.stroke();
        } else {
          f.y += (16 * f.z * dt) / h; f.x += (Math.sin(now / 1800 + f.a) * 7 * dt) / w;
          const x = f.x * w, y = f.y * h, r = 6.5 * f.z, turn = f.a + now / 5000, glint = 0.35 + 0.3 * Math.sin(now / 700 + f.a * 3);
          g.strokeStyle = night ? `rgba(214,240,255,${glint + 0.15})` : `rgba(28,112,168,${glint})`; g.lineWidth = 1.3;
          g.beginPath();
          for (let k = 0; k < 3; k++) { const c = Math.cos(turn + (k * Math.PI) / 3) * r, s = Math.sin(turn + (k * Math.PI) / 3) * r; g.moveTo(x - c, y - s); g.lineTo(x + c, y + s); }
          g.stroke();
        }
        if (f.x < -0.06) { f.x = 1.05; f.y = Math.random(); }
        if (f.y > 1.05) { f.y = -0.05; f.x = Math.random() * 1.1; }
      }
      if (!still) id = requestAnimationFrame(draw);
    };
    const fit = () => {
      const box = canvas.getBoundingClientRect(), k = Math.min(2, devicePixelRatio || 1);
      w = Math.max(1, box.width); h = Math.max(1, box.height);
      canvas.width = w * k; canvas.height = h * k; g.setTransform(k, 0, 0, k, 0, 0);
      if (still) draw(performance.now());
    };
    const seen = new ResizeObserver(fit);
    seen.observe(canvas); fit();
    if (!still) id = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(id); seen.disconnect(); };
  }, [event, night]);
  return event === "clear" ? null : <div className={`sky ${event}`} aria-hidden="true"><canvas ref={ref} /></div>;
}
