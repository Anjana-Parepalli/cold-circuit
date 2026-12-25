/** Exploratory: workload of a server-run session, using the existing engine. Prototype of the step in memory, no AWS. */
import { createHmac, randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";
const R = process.env.REPO!;
const { RELEASE } = await import(R + "/engine/config.ts"); const { MAP_NAMES } = await import(R + "/engine/maps.ts");
const { apply } = await import(R + "/engine/rules.ts"); const { active, newMatch, observe } = await import(R + "/engine/state.ts");
const { aiAction } = await import(R + "/match/match.ts"); const { policyFor, verify } = await import(R + "/match/replay.ts");
const { POLICIES } = await import(R + "/ai/policy.ts"); const { randFrom } = await import(R + "/engine/rng.ts");
const q = (v: number[], d = 2) => { const a = v.slice().sort((x, y) => x - y), f = (p: number) => +a[Math.min(a.length - 1, Math.floor(p * a.length))].toFixed(d); return { n: a.length, median: f(.5), p95: f(.95), max: f(1) }; };
const cfg = RELEASE, step: number[] = [], ai: number[] = [], raw: number[] = [], gz: number[] = [], item: number[] = [], first: number[] = [], acts: number[] = [], ver: number[] = [], viewB: number[] = [], agree: number[] = [], lateItem: number[] = [];
let ctl = 0, unanimous = 0;
const pub = (s: any) => { const { map, ...v } = observe(s); return v; };
for (let i = 0; i < 48; i++) {
  const seed = 9000 + i, seat = (i >> 2) % 4, r: any = { v: cfg.version, seed, map: MAP_NAMES[i % 4], seat, rivals: ["warlord", "tycoon", "engineer"], actions: [] };
  let s = newMatch({ cfg, seed, map: r.map });
  const rivals = () => { const frames: any[] = []; while (!s.result && s.factions[seat].alive && active(s) !== seat) { const f = active(s), a = aiAction(s, cfg, seed, policyFor(r, f)), n = apply(s, cfg, a); s = n.state; frames.push({ f, events: n.events, view: pub(s) }); } return frames; };
  const open = rivals(); first.push(gzipSync(JSON.stringify({ map: s.map, view: pub(s), frames: open })).length);
  let stored = JSON.stringify(s);
  while (!s.result && s.factions[seat].alive) {
    if (i < 8) { // how much of an AI move does its private randomness decide?
      const f = seat, seen = new Map<string, number>(); for (let k = 0; k < 16; k++) { const a = JSON.stringify(POLICIES.engineer(observe(s), cfg, f, randFrom(k * 7919 + 13))); seen.set(a, (seen.get(a) ?? 0) + 1); }
      const top = Math.max(...seen.values()); agree.push(top / 16); ctl++; if (seen.size === 1) unanimous++;
    }
    const mine = aiAction(s, cfg, seed, "engineer");
    const t = performance.now(); s = JSON.parse(stored); const n = apply(s, cfg, mine); s = n.state; r.actions.push(mine);
    const frames = [{ f: seat, events: n.events, view: pub(s) }, ...rivals()]; stored = JSON.stringify(s); const body = JSON.stringify({ rev: r.actions.length, frames }); const dt = performance.now() - t;
    if (i >= 8) step.push(dt); ai.push(frames.length - 1); raw.push(body.length); gz.push(gzipSync(body).length); viewB.push(JSON.stringify(frames[0].view).length); item.push(stored.length + JSON.stringify(r.actions).length + 300);
  }
  lateItem.push(stored.length + JSON.stringify(r.actions).length + 300);
  acts.push(r.actions.length); const t = performance.now(); verify(r); if (i >= 8) ver.push(performance.now() - t);
}
const key = randomBytes(32), h: number[] = []; for (let k = 0; k < 20000; k++) { const t = performance.now(); createHmac("sha256", key).update("ai|" + k + "|2").digest().readUInt32BE(0); h.push(performance.now() - t); }
console.log(JSON.stringify({ stepMs: q(step, 3), rebuildWholeMatchMs: q(ver, 1), rivalTurnsPerRequest: q(ai, 0), responseBytes: q(raw, 0), responseGzip: q(gz, 0), firstResponseGzip: q(first, 0), viewBytes: q(viewB, 0), storedItemBytes: q(item, 0), humanActionsPerMatch: q(acts, 0), hmacMs: q(h.slice(2000), 4), aiNoise: { decisions: ctl, unanimousPct: +(100 * unanimous / ctl).toFixed(1), meanTopSharePct: +(100 * agree.reduce((a, b) => a + b, 0) / agree.length).toFixed(1) } }, null, 1));
