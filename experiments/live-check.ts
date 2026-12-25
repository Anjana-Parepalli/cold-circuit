/**
 * Checks a deployed backend from outside: `node experiments/live-check.ts <site url> [api url] [table]`.
 * Public matches are left unfinished, so they expire and never reach the public statistics. With a table name it also tests the
 * closing transaction on the real database, under the rules name "selftest", which no page reads.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { keyed } from "../cloud/keyed.ts";
import { type Session, dynamoStore } from "../cloud/store.ts";
import { RELEASE } from "../engine/config.ts";
import { MAP_NAMES } from "../engine/maps.ts";
import { seeded } from "../engine/rng.ts";
import { aiAction } from "../match/match.ts";
import { audit } from "../match/session.ts";
import { playThrough } from "../tests/helpers.ts";
import { median, quantile } from "./metrics.ts";

const [site, api, table] = process.argv.slice(2), base = site.replace(/\/$/, "");
const checks: { name: string; ok: boolean; got?: unknown }[] = [], times: Record<string, number[]> = {};
const check = (name: string, ok: boolean, got?: unknown) => { checks.push(ok ? { name, ok } : { name, ok, got }); console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` ${JSON.stringify(got)?.slice(0, 300)}`}`); };
let limited = 0;
/** Waits and repeats when the API's rate limit is hit, as the page does. */
async function call(...args: Parameters<typeof send>): ReturnType<typeof send> {
  for (let i = 0; ; i++) {
    const r = await send(...args);
    if (r.status !== 429 || i === 5) return r;
    limited++; times[args[0]].pop();
    await new Promise((ok) => setTimeout(ok, 400 * 2 ** i + Math.random() * 300));
  }
}
async function send(kind: string, method: string, path: string, body?: unknown, token?: string, origin = base) {
  const t = performance.now(), r = await fetch(origin + path, { method, headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(token ? { "x-match-token": token } : {}) }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) }), text = await r.text();
  (times[kind] ??= []).push(performance.now() - t);
  let json: any = null; try { json = JSON.parse(text); } catch { /* an HTML page */ }
  return { status: r.status, body: json, text, headers: r.headers };
}

const before = (await call("records", "GET", "/api/records")).body;
await Promise.all(MAP_NAMES.map(async (map, m) => {
  const start = await call("create", "POST", "/api/sessions", { map }), s = start.body, path = `/api/sessions/${s?.id}`;
  check(`${map}: a match starts`, start.status === 201 && s.seats.length === 4, start.text);
  const seen = [JSON.stringify({ ...s, token: "" })]; let { view, rev } = s, same = 0, fine = 0;
  const choose = () => aiAction({ ...view, map: s.map }, RELEASE, seeded(m), "engineer"), N = 10;
  for (let i = 0; i < N; i++) {
    const action = choose(), r = await call("act", "POST", path + "/actions", { rev, action }, s.token);
    if (r.status === 200 && r.body.rev === rev + 1) fine++;
    if (i % 3 === 0) { const again = await call("repeat", "POST", path + "/actions", { rev, action }, s.token); if (again.text === r.text) same++; }
    seen.push(r.text); rev = r.body.rev; view = r.body.frames.at(-1).view;
  }
  check(`${map}: ${N} actions applied`, fine === N, fine);
  check(`${map}: repeated requests get the identical answer`, same === Math.ceil(N / 3), same);
  const back = await call("resume", "GET", path, undefined, s.token);
  check(`${map}: resume shows the same state`, JSON.stringify(back.body?.view) === JSON.stringify(view) && back.body.rev === rev);
  const action = choose(), five = await Promise.all(Array.from({ length: 5 }, () => call("race", "POST", path + "/actions", { rev, action }, s.token)));
  check(`${map}: five equal requests at once apply one action`, five.every((r) => r.status === 200 && r.text === five[0].text) && (await call("resume", "GET", path, undefined, s.token)).body.rev === rev + 1, five.map((r) => r.status));
  const stale = await call("refuse", "POST", path + "/actions", { rev, action: { t: "pass" } }, s.token);
  check(`${map}: an old revision is refused with the current state`, stale.status === 409 && stale.body.rev === rev + 1, stale.text);
  const bad = await Promise.all([
    call("refuse", "POST", path + "/actions", { rev: rev + 1, action: { t: "pass" } }), call("refuse", "POST", path + "/actions", { rev: rev + 1, action: { t: "pass" } }, "guess"), call("refuse", "GET", path, undefined, "guess"),
    call("refuse", "POST", path + "/actions", { rev: rev + 1, action: { t: "move", unit: 999, to: 1 } }, s.token), call("refuse", "POST", path + "/actions", { rev: rev + 1, action: { t: "pass", note: "x" } }, s.token), call("refuse", "POST", path + "/actions", "{", s.token), call("refuse", "POST", path + "/actions", "x".repeat(2000), s.token),
  ]);
  check(`${map}: wrong tokens, illegal and malformed actions are refused`, bad.map((r) => r.status).join() === "404,404,404,422,400,400,413", bad.map((r) => r.status));
  seen.push(back.text, stale.text, ...bad.map((r) => r.text), ...five.map((r) => r.text));
  check(`${map}: no answer mentions a key, token, hash or seed`, !/"(key|token|tokenHash|seed|rng)":"?[^"]/.test(seen.join("\n")) && !seen.join().includes(s.token));
}));
const old = await call("refuse", "POST", "/api/matches", { callsign: [0, 0], replay: {} });
check("the old route for finished matches is gone", old.status === 404, old.text);
if (api) { const direct = await call("refuse", "GET", "/api/records", undefined, undefined, api); check("the API answers only through CloudFront", direct.status === 403, direct.text); }
const after = (await call("records", "GET", "/api/records")).body;
check("nothing above touched the public statistics", JSON.stringify(before) === JSON.stringify(after), after);

if (table) {
  const store = dynamoStore(table), key = randomBytes(32), t = playThrough({ v: RELEASE.version, map: "basin", seats: ["warlord", "human", "tycoon", "engineer"] }, keyed(key), "engineer"), checked = audit(t, keyed(key));
  const id = `selftest-${randomUUID()}`, at = new Date().toISOString(), rev = t.actions.length;
  const s: Session = { id, setup: { ...t.setup, v: "selftest" }, key: key.toString("hex"), tokenHash: "", status: "active", rev: rev - 1, actions: t.actions.slice(0, -1), state: t.state, report: null, verified: null, createdAt: at, updatedAt: at, expires: Math.floor(Date.now() / 1000) + 3600 };
  const base = (await store.records("selftest")).totals.matches, done: Session = { ...s, status: "finished", rev, actions: t.actions, report: checked.report, verified: checked.ok };
  await store.create(s);
  const close = async () => { for (let i = 0; i < 3; i++) if (await store.finish(done)) return true; return false; }, wins = await Promise.all(Array.from({ length: 5 }, close)), later = await store.finish(done), kept = await store.load(id), now = await store.records("selftest");
  check("database: five closings at once record the match once", checked.ok && wins.filter(Boolean).length === 1 && !later && now.totals.matches === base + 1, { wins, later, totals: now.totals });
  check("database: the stored match passes its audit again", JSON.stringify(kept!.state) === JSON.stringify(t.state) && audit({ setup: t.setup, state: kept!.state, actions: kept!.actions }, keyed(Buffer.from(kept!.key, "hex"))).ok);
  check("database: a second match cannot take the same id", await store.create(s).then(() => false, () => true));
}
const latency = Object.fromEntries(Object.entries(times).map(([k, v]) => [k, { n: v.length, medianMs: Math.round(median(v)!), p95Ms: Math.round(quantile(v, 0.95)!), maxMs: Math.round(Math.max(...v)) }]));
console.table(latency);
if (limited) console.log(`${limited} requests were repeated after hitting the rate limit`);
const out = { at: new Date().toISOString(), site: base, checks, latency, repeatedAfterRateLimit: limited };
writeFileSync(`benchmarks/results/e12b-live-${out.at.replace(/[-:]|\.\d+/g, "")}.json`, JSON.stringify(out, null, 1), { flag: "wx" });
console.log(`${checks.filter((c) => c.ok).length} of ${checks.length} checks passed`);
process.exitCode = checks.every((c) => c.ok) ? 0 : 1;
