/** E12a: checks a deployed backend end to end. `node experiments/cloud-smoke.ts https://<site>`. Creates real records. */
import { writeFileSync } from "node:fs";
import { MAP_NAMES } from "../engine/maps.ts";
import { verify } from "../match/replay.ts";
import { record } from "../tests/helpers.ts";

const url = process.argv[2]?.replace(/\/$/, "");
if (!url) throw new Error("Usage: node experiments/cloud-smoke.ts <url>");
const send = async (body: unknown) => {
  const t = performance.now();
  const r = await fetch(url + "/api/matches", { method: "POST", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, ms: Math.round(performance.now() - t), body: JSON.parse(text) as Record<string, any> };
};
const checks: [string, boolean][] = [], check = (name: string, ok: boolean) => { checks.push([name, ok]); };

const replays = Array.from({ length: 12 }, (_, i) => record(9500 + i, MAP_NAMES[i % 4], (i >> 2) % 4).replay);
const sent = [];
for (const replay of replays) {
  const r = await send({ callsign: [0, 0], replay });
  sent.push({ status: r.status, ms: r.ms, verifyMs: r.body.verifyMs as number, id: r.body.id as string });
  check(`seed ${replay.seed}: stored, and the server's summary equals the local one`, r.status === 201 && JSON.stringify(r.body.summary) === JSON.stringify(verify(replay).summary));
}
const again = await send({ callsign: [5, 5], replay: replays[0] });
check("a repeat is recognised and not stored twice", again.status === 200 && again.body.fresh === false && again.body.id === sent[0].id);
check("an altered replay is refused", (await send({ callsign: [0, 0], replay: { ...replays[0], seed: 1 } })).status === 422);
check("an unknown rules version is refused", (await send({ callsign: [0, 0], replay: { ...replays[0], v: "cc-999" } })).status === 400);
check("free-text names are refused", (await send({ callsign: "someone", replay: replays[0] })).status === 400);
check("an oversized body is refused", (await send("x".repeat(20000))).status === 413);
const read = await fetch(url + "/api/records"), board = await read.json() as { board: { score: number }[]; totals: { matches: number } };
check("the leaderboard is sorted by score", read.status === 200 && board.board.length > 0 && board.board.every((r, i, a) => i === 0 || a[i - 1].score >= r.score));

const warm = sent.slice(1).map((r) => r.ms).sort((a, b) => a - b), v = sent.map((r) => r.verifyMs).sort((a, b) => a - b);
const out = { experiment: "E12a", at: new Date().toISOString(), checks: Object.fromEntries(checks), firstRequestMs: sent[0].ms, warmMs: { median: warm[warm.length >> 1], max: warm.at(-1) }, verifyMs: { median: v[v.length >> 1], max: v.at(-1) }, totals: board.totals, requests: sent };
const file = `benchmarks/results/e12a-cloud-smoke-${out.at.replace(/[-:]|\.\d+/g, "")}.json`;
writeFileSync(file, JSON.stringify(out, null, 1), { flag: "wx" });
for (const [name, ok] of checks) console.log(ok ? "ok  " : "FAIL", name);
console.log(file, JSON.stringify({ first: out.firstRequestMs, warm: out.warmMs, verify: out.verifyMs, totals: out.totals }));
process.exitCode = checks.every(([, ok]) => ok) ? 0 : 1;
