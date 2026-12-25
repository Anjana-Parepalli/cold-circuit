import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { ConditionalCheckFailedException, TransactionCanceledException, TransactionConflictException } from "@aws-sdk/client-dynamodb";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { createHandler } from "../cloud/handler.ts";
import { keyed } from "../cloud/keyed.ts";
import { memoryStore } from "../cloud/memory.ts";
import { type Session, type Store, dynamoStore } from "../cloud/store.ts";
import { MAP_NAMES } from "../engine/maps.ts";
import { type Action, active } from "../engine/state.ts";
import { aiAction } from "../match/match.ts";
import { audit, rulesFor } from "../match/session.ts";

const ORIGIN = { "x-origin-verify": "s3cret" };
const request = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  ({ rawPath: path, headers: { ...ORIGIN, ...headers }, body: typeof body === "string" ? body : JSON.stringify(body), isBase64Encoded: false, requestContext: { http: { method } } }) as unknown as APIGatewayProxyEventV2;

type Json = Record<string, any>;
function api(store: Store = memoryStore(), clock = { now: Date.UTC(2026, 11, 25) }) {
  const handle = createHandler(store, "s3cret", () => new Date(clock.now));
  const call = async (method: string, path: string, body?: unknown, token?: string): Promise<{ status: number; body: Json; text: string }> => {
    const r = await handle(request(method, path, body, token ? { "x-match-token": token } : {}));
    return { status: r.statusCode!, body: JSON.parse(r.body!), text: r.body! };
  };
  const start = async (map = "basin") => { const r = await call("POST", "/api/sessions", { map }); assert.equal(r.status, 201); return r.body; };
  const act = (m: Json, rev: number, action: unknown, token = m.token) => call("POST", `/api/sessions/${m.id}/actions`, { rev, action }, token);
  return { call, start, act, handle };
}
/** What a person might choose, worked out from public information only. */
const choose = (m: Json, view: Json): Action => aiAction({ ...view, map: m.map } as never, rulesFor({ v: m.v, map: m.map.name, seats: m.seats }), keyed(new Uint8Array(32).fill(3)), "engineer");
async function playOut(a: ReturnType<typeof api>, m: Json) {
  let view = m.view, rev = 0, last: { status: number; body: Json; text: string } | undefined, action: Action | undefined;
  while (!last || last.body.status === "active") {
    action = choose(m, view);
    last = await a.act(m, rev, action);
    assert.equal(last.status, 200, last.text);
    rev = last.body.rev; view = last.body.frames.at(-1).view;
  }
  return { rev, last, action: action! };
}

test("a match runs from start to a verified record on every map", async () => {
  const store = memoryStore(), a = api(store);
  for (const map of MAP_NAMES) {
    const m = await a.start(map), { last } = await playOut(a, m);
    assert.equal(last.body.status, "finished");
    assert.equal(last.body.verified, true);
    assert.equal(last.body.report.seats.length, 4);
  }
  const { body } = await a.call("GET", "/api/records");
  assert.equal(body.totals.matches, 4);
  assert.equal(body.totals.victory + body.totals.defeat + body.totals.stalemate, 4);
  assert.equal(body.recent.length, 4);
  assert.equal(store.matches.size, 4);
  for (const s of store.matches.values()) assert.equal(audit(s, keyed(Buffer.from(s.key, "hex"))).ok, true, "a stored record can be checked again later");
});

test("no reply or log line contains the key, the token hash, or the token after creation", async () => {
  const store = memoryStore(), a = api(store), out: string[] = [];
  const logs = ["log", "error"].map((k) => mock.method(console, k as "log", (...x: unknown[]) => { out.push(x.join(" ")); }));
  const m = await a.start("crossing"), secret: Session = JSON.parse(store.sessions.get(m.id)!);
  out.push(JSON.stringify({ ...m, token: "" }));
  let view = m.view, rev = 0;
  for (let i = 0; i < 6; i++) { const r = await a.act(m, rev, choose(m, view)); out.push(r.text); rev = r.body.rev; view = r.body.frames.at(-1).view; }
  for (const r of [await a.call("GET", `/api/sessions/${m.id}`, undefined, m.token), await a.act(m, 0, { t: "pass" }), await a.act(m, rev, { t: "move", unit: 1, to: 1 }), await a.act(m, rev, { t: "nope" }), await a.act(m, rev, { t: "pass" }, "wrong")]) out.push(r.text);
  logs.forEach((l) => l.mock.restore());
  assert.ok(out.length > 12);
  const text = out.join("\n");
  for (const hidden of [secret.key, ...secret.players!.filter((p) => p !== null), m.token]) assert.equal(text.includes(hidden), false);
  assert.doesNotMatch(text, /"(key|tokenHash|token_hash|rng|seed)"/);
});

test("a repeated request gets the same reply and changes nothing", async () => {
  const store = memoryStore(), a = api(store), m = await a.start(), action = choose(m, m.view);
  const first = await a.act(m, 0, action), stored = store.sessions.get(m.id);
  const again = await a.act(m, 0, Object.fromEntries(Object.entries(action).reverse()));
  assert.equal(again.status, 200);
  assert.deepEqual(again.body, first.body);
  assert.equal(store.sessions.get(m.id), stored);
});

test("a repeated last action does not count the match twice", async () => {
  const store = memoryStore(), a = api(store), m = await a.start("shards"), { rev, last, action } = await playOut(a, m);
  for (let i = 0; i < 3; i++) assert.deepEqual((await a.act(m, rev - 1, action)).body, last.body);
  assert.equal((await a.act(m, rev, { t: "pass" })).status, 409, "a finished match takes no more actions");
  assert.equal((await a.call("GET", "/api/records")).body.totals.matches, 1);
});

test("simultaneous requests: one is applied, equal ones agree, different ones are told", async () => {
  const store = memoryStore(), a = api(store), m = await a.start(), action = choose(m, m.view);
  const same = await Promise.all(Array.from({ length: 5 }, () => a.act(m, 0, action)));
  assert.ok(same.every((r) => r.status === 200));
  assert.equal(new Set(same.map((r) => r.text)).size, 1);
  assert.equal(JSON.parse(store.sessions.get(m.id)!).rev, 1);
  const mixed = await Promise.all([a.act(m, 1, { t: "pass" }), a.act(m, 1, choose(m, same[0].body.frames.at(-1).view))]);
  assert.deepEqual(mixed.map((r) => r.status).sort(), [200, 409]);
  assert.equal(JSON.parse(store.sessions.get(m.id)!).rev, 2);
});

test("stale and future revisions get the current view", async () => {
  const a = api(), m = await a.start(), r = await a.act(m, 0, { t: "pass" });
  for (const rev of [0, 5]) {
    const late = await a.act(m, rev, choose(m, m.view));
    assert.equal(late.status, 409);
    assert.equal(late.body.rev, 1);
    assert.deepEqual(late.body.view, r.body.frames.at(-1).view);
  }
});

test("illegal actions are refused with the reason and leave the match alone", async () => {
  const store = memoryStore(), a = api(store), m = await a.start(), before = store.sessions.get(m.id), rival = m.view.robots.find((r: Json) => r.owner !== m.seats.indexOf("human"));
  const r = await a.act(m, 0, { t: "move", unit: rival.id, to: 0 });
  assert.equal(r.status, 422);
  assert.match(r.body.error, /Not your robot/);
  assert.equal(store.sessions.get(m.id), before);
});

test("only the right token opens a match, and only until it expires", async () => {
  const clock = { now: Date.UTC(2026, 11, 25) }, a = api(memoryStore(), clock), m = await a.start(), other = await a.start(), path = `/api/sessions/${m.id}`;
  for (const token of [undefined, "", "guess", other.token, m.token + "x"]) {
    assert.equal((await a.call("GET", path, undefined, token)).status, 404);
    assert.equal((await a.call("POST", path + "/actions", { rev: 0, action: { t: "pass" } }, token)).status, 404);
  }
  const ok = await a.call("GET", path, undefined, m.token);
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body.view, m.view);
  assert.deepEqual(ok.body.map, m.map);
  clock.now += 47 * 3600e3;
  assert.equal((await a.act(m, 0, { t: "pass" })).status, 200, "an action extends the match");
  clock.now += 47 * 3600e3;
  assert.equal((await a.call("GET", path, undefined, m.token)).status, 200);
  clock.now += 2 * 3600e3;
  assert.equal((await a.call("GET", path, undefined, m.token)).status, 404);
  assert.equal((await a.act(m, 1, { t: "pass" })).status, 404);
});

test("malformed requests are refused and nothing is stored", async () => {
  const store = memoryStore(), a = api(store), post = async (b: unknown) => (await a.call("POST", "/api/sessions", b)).status;
  for (const b of ["{nope", "null", "[]", {}, { map: "moon" }, { map: "basin", seed: 5 }, { map: "basin", callsign: "Bobby" }, { map: ["basin"] }]) assert.equal(await post(b), 400, JSON.stringify(b));
  assert.equal(await post("x".repeat(1100)), 413);
  assert.equal(store.sessions.size, 0);
  const m = await a.start(), path = `/api/sessions/${m.id}/actions`, before = store.sessions.get(m.id);
  for (const b of [{}, { rev: 0 }, { rev: "0", action: { t: "pass" } }, { rev: -1, action: { t: "pass" } }, { rev: 0, action: { t: "pass", note: "free text" } }, { rev: 0, action: { t: "pass" }, extra: 1 }, { rev: 0, action: "pass" }])
    assert.equal((await a.call("POST", path, b, m.token)).status, 400, JSON.stringify(b));
  assert.equal(store.sessions.get(m.id), before);
  const direct = await a.handle({ ...request("GET", "/api/records"), headers: {} } as never);
  assert.equal(direct.statusCode, 403, "requests must come through CloudFront");
});

test("finished matches can no longer be sent in from outside", async () => {
  const store = memoryStore(), a = api(store);
  assert.equal((await a.call("POST", "/api/matches", { callsign: [0, 0], replay: {} })).status, 404);
  assert.equal((await a.call("GET", "/api/records")).body.totals.matches, 0);
});

test("a match that fails its audit is closed without a record", async () => {
  const store = memoryStore(), a = api(store), m = await a.start(), quiet = mock.method(console, "error", () => {});
  // Damage the stored state the way a server fault might, then let the match end by starvation.
  const s: Session = JSON.parse(store.sessions.get(m.id)!), me = s.setup.seats.indexOf("human");
  s.state.factions[me].fuel = 0; s.state.factions[me].starvation = 4; s.state.robots.filter((r) => r.owner === me).forEach((r) => { r.boosted = false; });
  for (let i = 0; i < 8; i++) s.state.robots.push({ id: 900 + i, owner: me, type: "bulwark", pos: s.state.map.terrain.findIndex((t, p) => t === 1 && !s.state.robots.some((r) => r.pos === p) && !s.state.sites.some((x) => x.pos === p)), hp: 1, boosted: false });
  store.sessions.set(m.id, JSON.stringify(s));
  let rev = 0, r;
  do { r = await a.act(m, rev, { t: "pass" }); assert.equal(r.status, 200, r.text); rev = r.body.rev; } while (r.body.status === "active");
  assert.equal(r.body.verified, false);
  assert.equal(quiet.mock.callCount(), 1);
  quiet.mock.restore();
  assert.equal(store.matches.size, 0);
  assert.equal((await a.call("GET", "/api/records")).body.totals.matches, 0);
  assert.equal((await a.act(m, rev, { t: "pass" })).status, 409);
});

test("storage failures give a plain 500 and the action can be sent again", async () => {
  const store = memoryStore(), quiet = mock.method(console, "error", () => {});
  let fail = false;
  const a = api({ ...store, save: async (s) => { if (fail) throw new Error("table arn secret"); return store.save(s); } }), m = await a.start();
  fail = true;
  const r = await a.act(m, 0, { t: "pass" });
  assert.equal(r.status, 500);
  assert.doesNotMatch(r.text, /arn/);
  fail = false;
  assert.equal((await a.act(m, 0, { t: "pass" })).status, 200);
  quiet.mock.restore();
});

test("rivals never wait for the player: every reply ends at the player's turn or the end", async () => {
  const a = api(), m = await a.start("caldera"), me = m.seats.indexOf("human");
  assert.equal(active(m.view), me);
  let view = m.view;
  for (let rev = 0; rev < 10; rev++) {
    const r = await a.act(m, rev, { t: "pass" });
    if (r.body.status !== "active") break;
    view = r.body.frames.at(-1).view;
    assert.equal(active(view), me);
    assert.equal(r.body.frames[0].f, me);
  }
});

test("the database store reports lost races and conflicts as \"look again\", and passes real faults on", async () => {
  const memory = memoryStore(), m = await api(memory).start(), s: Session = JSON.parse(memory.sessions.get(m.id)!), about = { message: "", $metadata: {} };
  const report = { result: null, rounds: 1, turns: 1, course: [], seats: s.setup.seats.map((seat) => ({ seat, outcome: "defeat", out: null, researched: [] })) } as unknown as Session["report"];
  const failing = (error: Error) => dynamoStore("t", { send: async () => { throw error; } } as never), cancelled = (Code: string) => new TransactionCanceledException({ ...about, CancellationReasons: [{ Code: "None" }, { Code }] });
  for (const e of [new ConditionalCheckFailedException(about), new TransactionConflictException(about)]) assert.equal(await failing(e).save(s), false);
  for (const code of ["ConditionalCheckFailed", "TransactionConflict"]) assert.equal(await failing(cancelled(code)).finish({ ...s, report, verified: true }), false);
  await assert.rejects(failing(new Error("down")).save(s), /down/);
  await assert.rejects(failing(cancelled("ValidationError")).finish({ ...s, report, verified: true }));
});

test("a closing that meets a conflict is tried again and recorded once", async () => {
  const store = memoryStore(); let conflicts = 2;
  const a = api({ ...store, finish: async (s) => (conflicts-- > 0 ? false : store.finish(s)) }), m = await a.start("shards"), { last } = await playOut(a, m);
  assert.equal(last.body.verified, true);
  assert.equal(store.matches.size, 1);
});
