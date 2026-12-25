import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mock, test } from "node:test";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { createHandler } from "../cloud/handler.ts";
import { keyed } from "../cloud/keyed.ts";
import { memoryStore } from "../cloud/memory.ts";
import { type Action, active } from "../engine/state.ts";
import { aiAction } from "../match/match.ts";
import { rulesFor } from "../match/session.ts";

type Json = Record<string, any>;
const token = () => randomBytes(32).toString("base64url");
function server() {
  const store = memoryStore(), clock = { now: Date.UTC(2026, 11, 25) }, handle = createHandler(store, undefined, () => new Date(clock.now));
  const call = async (method: string, path: string, key?: string, body?: unknown): Promise<{ status: number; body: Json; text: string }> => {
    const [rawPath, rawQueryString = ""] = path.split("?"), r = await handle({ rawPath, rawQueryString, headers: key ? { "x-match-token": key } : {}, body: body === undefined ? undefined : JSON.stringify(body), isBase64Encoded: false, requestContext: { http: { method } } } as unknown as APIGatewayProxyEventV2);
    return { status: r.statusCode!, body: JSON.parse(r.body!), text: r.body! };
  };
  const step = (code: string, what: string, key: string, body: unknown = {}) => call("POST", `/api/lobbies/${code}/${what}`, key, body);
  /** A started match between `people` people. The first is the host. */
  const match = async (people: number, factions = 4, map = "basin") => {
    const keys = Array.from({ length: people }, token), { body: l } = await call("POST", "/api/lobbies", keys[0], { map, factions });
    for (const k of keys.slice(1)) assert.equal((await step(l.code, "join", k)).status, 200);
    const { body: begun } = await step(l.code, "start", keys[0]), id: string = begun.id, all = await Promise.all(keys.map((k) => call("GET", `/api/sessions/${id}?since=-1`, k)));
    return { code: l.code as string, id, keys, first: all.map((r) => r.body) };
  };
  const news = (id: string, key: string, since: number) => call("GET", `/api/sessions/${id}?since=${since}`, key);
  const act = (id: string, key: string, rev: number, action: unknown) => call("POST", `/api/sessions/${id}/actions`, key, { rev, action });
  return { store, clock, call, step, match, news, act };
}
const choose = (m: Json, view: Json): Action => aiAction({ ...view, map: m.map } as never, rulesFor({ v: m.v, map: m.map.name, seats: m.seats }), keyed(new Uint8Array(32).fill(3)), "warlord");

test("friends join by code, take the open seats in order, and AI fills the rest", async () => {
  const s = server(), [host, a, b, c, d] = Array.from({ length: 5 }, token), { status, body: l } = await s.call("POST", "/api/lobbies", host, { map: "shards", factions: 4 });
  assert.equal(status, 201);
  assert.match(l.code, /^[2-9A-HJKMNP-Z]{8}$/);
  assert.deepEqual([l.seats, l.me, l.status, l.id], [["host", "open", "open", "open"], 0, "open", null]);
  assert.equal((await s.step(l.code, "join", a)).body.me, 1);
  assert.equal((await s.step(l.code, "join", a)).body.me, 1, "a repeated request takes no second seat");
  assert.equal((await s.step(l.code, "join", b)).body.me, 2);
  assert.equal((await s.step(l.code, "leave", a)).status, 200);
  assert.deepEqual((await s.call("GET", `/api/lobbies/${l.code}`, host)).body.seats, ["host", "open", "friend", "open"]);
  assert.equal((await s.call("GET", `/api/lobbies/${l.code}`, a)).status, 404, "whoever left no longer sees the lobby");
  assert.equal((await s.step(l.code, "start", b)).status, 403, "only the host starts");
  const { body: begun } = await s.step(l.code, "start", host);
  assert.equal(begun.status, "started");
  assert.equal((await s.step(l.code, "start", host)).body.id, begun.id, "starting twice gives the same match");
  assert.equal((await s.step(l.code, "join", c)).status, 409, "the code is useless once the match has started");
  const seen = (await s.call("GET", `/api/lobbies/${l.code}`, b)).body, view = (await s.news(seen.id, b, -1)).body;
  assert.equal(seen.id, begun.id);
  assert.equal(view.me, 2);
  assert.deepEqual(view.seats.map((x: string) => x === "human"), [true, false, true, false]);
  assert.equal(new Set(view.seats).size, 3, "the AI styles differ");
  assert.equal((await s.news(begun.id, d, -1)).status, 404, "a stranger sees nothing");
});

test("a full lobby, many joining at once, and fewer factions", async () => {
  const s = server(), host = token(), { body: l } = await s.call("POST", "/api/lobbies", host, { map: "basin", factions: 4 });
  const all = await Promise.all(Array.from({ length: 6 }, () => s.step(l.code, "join", token())));
  assert.deepEqual(all.map((r) => r.status).sort(), [200, 200, 200, 409, 409, 409]);
  assert.deepEqual(all.filter((r) => r.status === 200).map((r) => r.body.me).sort(), [1, 2, 3], "nobody shares a seat");
  assert.equal((await s.step(l.code, "settings", host, { map: "caldera", factions: 3 })).status, 409, "nobody is thrown out");
  const t = server(), [h, a, b] = [token(), token(), token()], { body: m } = await t.call("POST", "/api/lobbies", h, { map: "basin", factions: 4 });
  await t.step(m.code, "join", a); await t.step(m.code, "join", b); await t.step(m.code, "leave", a);
  assert.equal((await t.step(m.code, "settings", b, { map: "caldera", factions: 3 })).status, 403);
  const smaller = (await t.step(m.code, "settings", h, { map: "caldera", factions: 3 })).body;
  assert.deepEqual([smaller.map, smaller.seats], ["caldera", ["host", "friend", "open"]]);
  assert.equal((await t.call("GET", `/api/lobbies/${m.code}`, b)).body.me, 1, "a friend keeps a seat");
  assert.equal((await t.step(m.code, "leave", h)).status, 200);
  assert.equal((await t.step(m.code, "join", token())).status, 404, "a lobby closes with its host");
});

test("lobbies expire, and malformed requests are refused", async () => {
  const s = server(), host = token(), open = (body: unknown, key = host) => s.call("POST", "/api/lobbies", key, body);
  for (const b of [{}, { map: "basin" }, { map: "moon", factions: 4 }, { map: "basin", factions: 5 }, { map: "basin", factions: "4" }, { map: "basin", factions: 4, name: "Bobby" }]) assert.equal((await open(b)).status, 400, JSON.stringify(b));
  assert.equal((await open({ map: "basin", factions: 4 }, "short")).status, 400);
  assert.equal(s.store.lobbies.size, 0);
  const { body: l } = await open({ map: "basin", factions: 4 });
  for (const [path, status] of [["AAAAAAAA/join", 404], [`${l.code.toLowerCase()}/join`, 404], [`${l.code}/kick`, 404]] as const) assert.equal((await s.call("POST", `/api/lobbies/${path}`, token(), {})).status, status, path);
  assert.equal((await s.step(l.code, "join", token(), { name: "x" })).status, 400);
  s.clock.now += 2 * 3600e3;
  assert.equal((await s.step(l.code, "join", token())).status, 404);
});

test("a match between three people: everybody sees the same turns, and it stays private", async () => {
  const s = server(), m = await s.match(3), views = m.first.map((f) => f.view), revs = [0, 0, 0], frames: Json[][] = m.first.map((f) => [...f.frames]);
  assert.deepEqual(m.first.map((f) => f.me), [0, 1, 2]);
  let over = false, wrong = 0;
  for (let n = 0; !over; n++) {
    const me = active(views[0] as never), other = (me + 1) % 3;
    if (n < 5) { assert.equal((await s.act(m.id, m.keys[other], revs[0], { t: "pass" })).status, 422); wrong++; }
    const r = await s.act(m.id, m.keys[me], revs[me], choose(m.first[0], views[me]));
    assert.equal(r.status, 200, r.text);
    for (let p = 0; p < 3; p++) {
      const got = p === me ? r : await s.news(m.id, m.keys[p], revs[p]);
      frames[p].push(...got.body.frames); revs[p] = got.body.rev; views[p] = got.body.frames.at(-1).view; over = got.body.status === "finished";
    }
    s.clock.now += 5000;
  }
  assert.equal(wrong, 5);
  assert.equal(JSON.stringify(frames[1]), JSON.stringify(frames[0]));
  assert.equal(JSON.stringify(frames[2]), JSON.stringify(frames[0]));
  const end = (await s.call("GET", `/api/sessions/${m.id}`, m.keys[2])).body;
  assert.equal(end.verified, true);
  assert.equal(end.report.seats.length, 4);
  assert.equal(s.store.matches.size, 0, "nothing is kept as a record");
  assert.equal((await s.call("GET", "/api/records")).body.totals.matches, 0);
  assert.equal((await s.news(m.id, m.keys[1], revs[1])).body.frames.length, 0, "no news after the end");
});

test("a match started alone counts, with three or four factions", async () => {
  const s = server();
  for (const factions of [3, 4]) {
    const m = await s.match(1, factions, "shards"); let { view } = m.first[0], rev = 0, r;
    do { r = await s.act(m.id, m.keys[0], rev, choose(m.first[0], view)); assert.equal(r.status, 200, r.text); rev = r.body.rev; view = r.body.frames.at(-1).view; } while (r.body.status === "active");
    assert.equal(r.body.report.seats.length, factions);
  }
  assert.equal((await s.call("GET", "/api/records")).body.totals.matches, 2);
});

test("an AI plays for someone who lost contact, until they return", async () => {
  const s = server(), m = await s.match(2, 3), away = active(m.first[0].view as never), here = 1 - away; let rev = 0;
  const wait = async (seconds: number) => { let r; for (let i = 0; i < seconds; i += 2) { s.clock.now += 2000; r = await s.news(m.id, m.keys[here], rev); if (r.body.frames.length) break; } return r!; };
  assert.equal((await wait(56)).body.frames.length, 0, "a short break costs nothing");
  assert.ok((await s.news(m.id, m.keys[here], rev)).body.idle[away] >= 56);
  let r = await wait(8);
  assert.equal(r.body.rev, 1); assert.equal(r.body.frames[0].f, away); assert.notEqual(r.body.frames[0].action.t, undefined);
  rev = r.body.rev;
  // The one who is here plays on. Once the other has been away for long, nobody waits a minute again.
  for (let i = 0; i < 3; i++) {
    s.clock.now += 40_000; r = await s.act(m.id, m.keys[here], rev, { t: "pass" }); assert.equal(r.status, 200, r.text); rev = r.body.rev;
    r = await wait(66); rev = r.body.rev; assert.equal(r.body.frames[0].f, away);
  }
  s.clock.now += 40_000; r = await s.act(m.id, m.keys[here], rev, { t: "pass" }); rev = r.body.rev;
  // Back again: what was missed arrives, and the next turn is theirs.
  const back = await s.news(m.id, m.keys[away], 0);
  assert.equal(back.body.rev, rev); assert.ok(back.body.frames.length > 6);
  assert.equal((await wait(20)).body.frames.length, 0, "the AI stops");
  assert.equal((await s.act(m.id, m.keys[away], rev, { t: "pass" })).status, 200);
});

test("two watchers cannot make the AI move twice, and an equal choice by a friend is not a repeat", async () => {
  const s = server(), m = await s.match(3, 3), first = active(m.first[0].view as never), others = [0, 1, 2].filter((x) => x !== first);
  for (let i = 0; i < 30; i++) { s.clock.now += 2000; await Promise.all(others.map((o) => s.news(m.id, m.keys[o], 0))); }
  const both = await Promise.all(others.map((o) => s.news(m.id, m.keys[o], 0)));
  assert.deepEqual(both.map((r) => r.body.rev), [1, 1]);
  assert.equal(JSON.stringify(both[0].body.frames), JSON.stringify(both[1].body.frames));
  const next = active(both[0].body.frames.at(-1).view), last = [0, 1, 2].find((x) => x !== next && x !== first)!;
  assert.equal((await s.act(m.id, m.keys[next], 1, { t: "pass" })).status, 200);
  assert.equal((await s.act(m.id, m.keys[next], 1, { t: "pass" })).status, 200, "a real repeat");
  assert.equal((await s.act(m.id, m.keys[last], 1, { t: "pass" })).status, 409, "somebody else's pass");
});

test("no reply or log line contains a key, a token or its hash", async () => {
  const s = server(), out: string[] = [], logs = ["log", "error"].map((k) => mock.method(console, k as "log", (...x: unknown[]) => { out.push(x.join(" ")); }));
  const m = await s.match(2), secret = JSON.parse(s.store.sessions.get(m.id)!), l = JSON.parse(s.store.lobbies.get(m.code)!);
  for (const k of m.keys) out.push((await s.news(m.id, k, -1)).text, (await s.call("GET", `/api/sessions/${m.id}`, k)).text, (await s.call("GET", `/api/lobbies/${m.code}`, k)).text, (await s.act(m.id, k, 0, { t: "pass" })).text);
  logs.forEach((x) => x.mock.restore());
  const text = out.join("\n");
  for (const hidden of [secret.key, ...m.keys, ...secret.players.filter(Boolean), ...l.players.filter(Boolean)]) assert.equal(text.includes(hidden), false);
  assert.equal(out.filter((x) => x.startsWith("{\"msg\"")).some((x) => x.includes(m.code)), false, "codes stay out of the logs");
});

test("a match stored before lobbies existed goes on as before", async () => {
  const s = server(), { body: m } = await s.call("POST", "/api/sessions", undefined, { map: "basin" }), stored = JSON.parse(s.store.sessions.get(m.id)!), me = m.seats.indexOf("human");
  stored.tokenHash = stored.players[me]; delete stored.players; delete stored.seen; s.store.sessions.set(m.id, JSON.stringify(stored));
  assert.equal((await s.call("GET", `/api/sessions/${m.id}`, m.token)).body.me, me);
  assert.equal((await s.call("GET", `/api/sessions/${m.id}`, token())).status, 404);
  s.clock.now += 3600e3;
  assert.equal((await s.news(m.id, m.token, 0)).body.rev, 0, "nobody plays for a person who is alone");
  let view = m.view, rev = 0, r;
  do { r = await s.act(m.id, m.token, rev, choose(m, view)); assert.equal(r.status, 200, r.text); rev = r.body.rev; view = r.body.frames.at(-1).view; } while (r.body.status === "active");
  assert.equal(r.body.verified, true);
  assert.equal((await s.call("GET", "/api/records")).body.totals.matches, 1);
});
