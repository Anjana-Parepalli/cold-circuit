import type { GameEvent } from "../engine/rules.ts";

/**
 * Short sound effects, computed in the browser. There are no audio files and there is no music.
 * `cuesOf` decides what is worth hearing and `render` makes it, so the first can be tested without a browser.
 */
export type Sound = "move" | "hit" | "shell" | "destroyed" | "order" | "construct" | "scrap" | "boost" | "research" | "ready" | "warning" | "out"
  | "blizzard" | "coldsnap" | "clear" | "turn" | "victory" | "defeat" | "over";
export interface Cue { sound: Sound; /** 1 for people's own turns, less for rivals. */ gain: number; /** Seconds after the turn appears. */ wait: number; /** Tiles moved. */ steps?: number }

/**
 * What one or more turns sound like. Each sound occurs at most once. `brief` keeps only what matters when many turns pass at once:
 * weather, factions falling, and the end.
 */
export function cuesOf(events: GameEvent[], person: (f: number) => boolean, brief = false): Cue[] {
  const cues = new Map<Sound, Cue>(), add = (sound: Sound, f: number | null, wait = 0, steps?: number) => { const gain = f === null || person(f) ? 1 : 0.5, old = cues.get(sound); if (!old || old.gain < gain) cues.set(sound, { sound, gain, wait, ...(steps && { steps }) }); };
  for (const e of events) {
    if (e.k === "eliminated") { add("out", null, 0.3); if (person(e.f)) add("defeat", null, 0.9); }
    else if (e.k === "round") { for (const w of ["blizzard", "coldsnap", "clear"] as const) cues.delete(w); add(e.event, null, 0.45); }
    else if (e.k === "result") {
      const won = e.result.kind === "victory" && person(e.result.winner);
      if (won || e.result.kind === "stalemate") cues.delete("defeat");
      if (!cues.has("defeat")) add(won ? "victory" : "over", null, 0.9);
    }
    if (brief) continue;
    if (e.k === "move") add("move", e.f, 0, e.path.length - 1);
    else if (e.k === "attack") { add(e.robot === "mortar" ? "shell" : "hit", e.f); if (e.destroyed) add("destroyed", e.f, 0.12); }
    else if (e.k === "order" || e.k === "construct" || e.k === "boost" || e.k === "research") add(e.k, e.f);
    else if (e.k === "dismantle" || e.k === "recycle") add("scrap", e.f);
    else if (e.k === "spawn") add("ready", e.f, 0.25);
    else if (e.k === "economy" && !e.paid && person(e.f)) add("warning", e.f, 0.35);
  }
  // The end of a match drowns out the weather of a round nobody will play.
  if (events.some((e) => e.k === "result")) for (const w of ["blizzard", "coldsnap", "clear"] as const) cues.delete(w);
  return [...cues.values()];
}

// ---------------------------------------------------------------- making the sounds

const hisses = new WeakMap<BaseAudioContext, AudioBuffer>();
function hiss(ctx: BaseAudioContext): AudioBuffer {
  let b = hisses.get(ctx);
  if (!b) { b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate); const d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; hisses.set(ctx, b); }
  return b;
}

/** Schedules one sound at time `at` and returns how long it lasts in seconds. */
export function render(ctx: BaseAudioContext, out: AudioNode, { sound, gain, steps = 2 }: Cue, at: number): number {
  let end = 0;
  const shape = (t: number, long: number, loud: number, rise: number) => { const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(loud * gain, t + rise); g.gain.exponentialRampToValueAtTime(0.0001, t + long); g.connect(out); return g; };
  const glide = (p: AudioParam, t: number, long: number, via: number[]) => { p.setValueAtTime(via[0], t); via.slice(1).forEach((v, i) => p.exponentialRampToValueAtTime(v, t + (long * (i + 1)) / (via.length - 1))); };
  /** A pitch that glides through the given frequencies. */
  const tone = (from: number, long: number, loud: number, via: number[], type: OscillatorType = "sine", rise = 0.006, dull = 0) => {
    const o = ctx.createOscillator(), t = at + from; o.type = type; glide(o.frequency, t, long, via);
    if (dull) { const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = dull; o.connect(f).connect(shape(t, long, loud, rise)); } else o.connect(shape(t, long, loud, rise));
    o.start(t); o.stop(t + long + 0.02); end = Math.max(end, from + long);
  };
  /** Filtered noise: air, snow, impacts. */
  const air = (from: number, long: number, loud: number, type: BiquadFilterType, via: number[], q = 0.8, rise = 0.004) => {
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), t = at + from; s.buffer = hiss(ctx); s.loop = true; f.type = type; f.Q.value = q; glide(f.frequency, t, long, via);
    s.connect(f).connect(shape(t, long, loud, rise)); s.start(t, (from * 7) % 1.5); s.stop(t + long + 0.02); end = Math.max(end, from + long);
  };
  const clank = (from: number, pitch: number, loud = 0.2) => { tone(from, 0.09, loud, [pitch, pitch * 0.92], "triangle", 0.002); tone(from, 0.06, loud * 0.5, [pitch * 2.76, pitch * 2.7], "sine", 0.002); air(from, 0.03, loud * 0.8, "highpass", [2500, 2500]); };
  switch (sound) {
    case "move": { const n = Math.min(steps, 6); tone(0, 0.11 * n + 0.1, 0.2, [85, 125, 80], "sawtooth", 0.03, 420); for (let i = 0; i < n; i++) air(0.03 + i * 0.11, 0.07, 0.32, "bandpass", [1500, 700], 0.9); break; }
    case "hit": air(0, 0.17, 0.6, "bandpass", [1400, 250], 0.7); tone(0, 0.2, 0.5, [170, 50]); break;
    case "shell": tone(0, 0.16, 0.45, [130, 55]); air(0.04, 0.3, 0.16, "bandpass", [2200, 700], 5, 0.12); air(0.32, 0.4, 0.6, "lowpass", [900, 90]); tone(0.32, 0.35, 0.5, [95, 32]); break;
    case "destroyed": air(0, 0.6, 0.55, "lowpass", [2600, 120]); tone(0, 0.45, 0.45, [95, 30]); clank(0.16, 610, 0.12); clank(0.29, 430, 0.1); clank(0.45, 330, 0.07); break;
    case "order": clank(0, 420); clank(0.13, 520); break;
    case "construct": clank(0, 300, 0.26); clank(0.17, 300, 0.26); clank(0.34, 390, 0.28); break;
    case "scrap": [560, 470, 380, 300].forEach((p, i) => clank(i * 0.085, p, 0.19 - i * 0.02)); air(0, 0.4, 0.14, "bandpass", [3000, 900]); break;
    case "boost": tone(0, 0.42, 0.24, [110, 330], "sawtooth", 0.05, 900); air(0.05, 0.36, 0.14, "bandpass", [600, 2200], 1.2, 0.1); break;
    case "research": tone(0, 0.11, 0.2, [520, 1500]); tone(0.14, 0.17, 0.2, [760, 2100]); break;
    case "ready": air(0, 0.2, 0.2, "highpass", [3500, 2200], 0.7, 0.02); clank(0.17, 360, 0.17); break;
    case "warning": tone(0, 0.15, 0.3, [150, 145], "square", 0.008, 650); tone(0.21, 0.2, 0.3, [120, 112], "square", 0.008, 650); break;
    case "out": air(0, 1.3, 0.6, "lowpass", [1100, 60]); tone(0, 1.2, 0.5, [80, 27]); break;
    case "blizzard": air(0, 3.6, 0.95, "bandpass", [320, 900, 420, 1050, 260], 0.9, 0.9); air(0.2, 3.2, 0.85, "bandpass", [620, 1150, 700, 1300, 540], 14, 1.1); air(0, 3.3, 0.07, "highpass", [2600, 3400, 2600], 0.7, 1); break;
    case "coldsnap": [0, 0.07, 0.19, 0.24, 0.41, 0.47, 0.52, 0.78, 0.97].forEach((t, i) => air(t, 0.035 + (i % 3) * 0.015, 0.42 - i * 0.025, "highpass", [3200 + (i % 4) * 900, 2600], 3, 0.002)); tone(0.05, 1.3, 0.05, [2650, 2500], "sine", 0.2); tone(0.05, 1.1, 0.03, [3920, 3700], "sine", 0.3); break;
    case "clear": air(0, 1.3, 0.4, "bandpass", [420, 780, 380], 0.8, 0.5); break;
    case "turn": tone(0, 0.24, 0.2, [880, 875]); break;
    case "victory": tone(0, 0.45, 0.24, [330, 880], "triangle", 0.03); tone(0.3, 0.6, 0.24, [500, 1320], "triangle", 0.03); break;
    case "defeat": tone(0, 1, 0.3, [330, 85], "triangle", 0.03); break;
    case "over": tone(0, 0.6, 0.22, [560, 550], "triangle", 0.01); break;
  }
  return end;
}

// ---------------------------------------------------------------- playing them

let ctx: AudioContext | null = null, master: GainNode | null = null, on = true;
const recent = new Map<Sound, number>();

/** Browsers allow sound only after a click or key press, so the first one prepares it. Runs before the page reacts to that click. */
export function listenForGestures() {
  const wake = () => {
    try {
      if (!ctx) { ctx = new AudioContext(); master = ctx.createGain(); master.gain.value = on ? 0.6 : 0; const limit = ctx.createDynamicsCompressor(); master.connect(limit).connect(ctx.destination); }
      if (ctx.state !== "running") void ctx.resume().catch(() => {});
    } catch { /* No audio on this device. The game does not need it. */ }
  };
  for (const kind of ["click", "keydown"]) addEventListener(kind, wake, true);
}
export function setSound(wanted: boolean) { on = wanted; if (ctx && master) master.gain.setTargetAtTime(on ? 0.6 : 0, ctx.currentTime, 0.02); }

export function play(cues: Cue[]) {
  if (!on || !ctx || document.hidden || !cues.length) return;
  // Audio may still be waking up after the first click. Sounds that would come late are dropped, not queued.
  if (ctx.state !== "running") { const asked = performance.now(); ctx.resume().then(() => { if (performance.now() - asked < 250) start(cues); }, () => {}); return; }
  start(cues);
}
function start(cues: Cue[]) {
  if (!on || !ctx || !master) return;
  for (const c of cues) {
    const at = ctx.currentTime + 0.01 + c.wait, gap = c.sound === "blizzard" || c.sound === "coldsnap" || c.sound === "clear" ? 2 : 0.09;
    if (at - (recent.get(c.sound) ?? -9) < gap) continue;
    recent.set(c.sound, at);
    render(ctx, master, c, at);
  }
}
