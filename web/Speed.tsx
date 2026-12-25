import { useState } from "react";
import { FASTEST, SLOWEST } from "./saved.ts";

const tidy = (v: number) => String(+v.toFixed(2));

/** Seconds each AI turn stays on screen: a slider for a rough choice, a box for an exact one. Never so short that turns, or their sounds, run into each other. */
export function Speed({ value, onChange }: { value: number; onChange: (seconds: number) => void }) {
  const [text, setText] = useState(tidy(value));
  const read = (s: string) => { const v = Number(s.replace(",", ".")); return s.trim() && Number.isFinite(v) ? Math.min(SLOWEST, Math.max(FASTEST, v)) : null; };
  const settle = () => { const v = read(text) ?? value; onChange(v); setText(tidy(v)); };
  return <div className="speed" role="group" aria-label="AI speed">
    <label htmlFor="speed">AI speed</label>
    <input id="speed" type="range" min={FASTEST} max={SLOWEST} step="0.1" value={value} aria-valuetext={`${tidy(value)} seconds per turn`} onChange={(e) => { onChange(Number(e.target.value)); setText(e.target.value); }} />
    <input type="text" inputMode="decimal" aria-label={`Seconds per AI turn, from ${FASTEST} to ${SLOWEST}`} value={text} onFocus={(e) => e.target.select()}
      onChange={(e) => { setText(e.target.value); const v = read(e.target.value); if (v !== null) onChange(v); }} onBlur={settle} onKeyDown={(e) => { if (e.key === "Enter") settle(); }} />
    <span>{value === 1 ? "second" : "seconds"}</span>
  </div>;
}
