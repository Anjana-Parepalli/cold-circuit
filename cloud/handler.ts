import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { RIVALS, type RivalName } from "../ai/policy.ts";
import { MAP_NAMES, type MapName } from "../engine/maps.ts";
import type { Chance } from "../engine/rng.ts";
import { IllegalAction } from "../engine/rules.ts";
import { type Action, active } from "../engine/state.ts";
import { parseAction, sameAction } from "../match/action.ts";
import { aiAction } from "../match/match.ts";
import { CURRENT, type Frame, type Seat, audit, isOver, open, rebuild, rulesFor, step, viewOf } from "../match/session.ts";
import { keyed } from "./keyed.ts";
import { type Lobby, type Session, type Store, dynamoStore } from "./store.ts";

const MAX_BODY = 1024;
/** A match can be resumed for this long after its last action. */
const LIFETIME_S = 48 * 3600;

const reply = (statusCode: number, body: unknown): APIGatewayProxyStructuredResultV2 =>
  ({ statusCode, headers: { "content-type": "application/json", "cache-control": "no-store" }, body: JSON.stringify(body) });
const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
const NO_MATCH = reply(404, { error: "No such match. It may have expired." });

const NO_LOBBY = reply(404, { error: "No lobby has this code. It may have closed or expired." });
/** Letters and digits that nobody mixes up. Eight of them give about 850 billion codes. */
const LETTERS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ", LOBBY_S = 2 * 3600;
/** The AI style that plays for someone who has lost contact. */
const STAND_IN: RivalName = "engineer";
/**
 * Seconds without contact before an AI plays for someone: `turn` on the first turn that waits for them, so that a short break costs
 * nothing, and from `gone` on at once. A browser tab in the background still reports about once a minute.
 */
const PATIENCE = { turn: 60, gone: 150 };

const isPerson = (s: Session, f: number) => s.setup.seats[f] === "human", people = (s: Session) => s.setup.seats.filter((x) => x === "human").length;
const seated = (s: Session): (string | null)[] => s.players ?? s.setup.seats.map((x) => (x === "human" ? s.tokenHash! : null));
const isToken = (token: string | undefined): token is string => /^[\w-]{43}$/.test(token ?? "");
const sameHash = (a: string, b: string | null) => b !== null && timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));

export function createHandler(store: Store, originSecret: string | undefined, now = () => new Date(), patience = PATIENCE) {
  const log = (msg: string, fields: Record<string, unknown>) => console.log(JSON.stringify({ msg, ...fields }));
  const seconds = () => Math.floor(now().getTime() / 1000);
  const stamp = () => ({ updatedAt: now().toISOString(), expires: seconds() + LIFETIME_S });
  /** Seconds since each player was heard from; null for AI factions. */
  const idle = (s: Session) => s.setup.seats.map((x, f) => (x === "human" ? Math.max(0, seconds() - (s.seen?.[f] ?? seconds())) : null));
  /** Everything about a session that player `me` may see. A new field is private until it is added here. */
  const publicPart = (s: Session, me: number) => ({ v: s.setup.v, seats: s.setup.seats, me, rev: s.rev, status: s.status, view: viewOf(s.state), report: s.report, verified: s.verified, idle: idle(s) });
  /** What follows from a choice. */
  const outcome = (s: Session, me: number, frames: Frame[]) => ({ rev: s.rev, status: s.status, frames, report: s.report, verified: s.verified, me, idle: idle(s) });

  /** Starts a match. `players` holds a token hash for each faction that a person plays. */
  async function begin(map: MapName, players: (string | null)[]): Promise<{ s: Session; frames: Frame[] }> {
    const key = randomBytes(32), rivals = [...RIVALS];
    const seats = players.map((p): Seat => (p ? "human" : rivals.splice(rivals.length > 1 ? randomInt(rivals.length) : 0, 1)[0]));
    const { table, frames } = open({ v: CURRENT, map, seats }, keyed(key)), time = stamp();
    const s: Session = {
      id: randomBytes(16).toString("base64url"), setup: table.setup, key: key.toString("hex"), players, status: "active", rev: 0, actions: [], state: table.state, report: null, verified: null, createdAt: time.updatedAt, ...time,
      seen: Object.fromEntries(players.flatMap((p, f) => (p ? [[f, seconds()]] : []))),
    };
    await store.create(s);
    return { s, frames };
  }

  /** A match for one person, without a lobby. */
  async function create(body: Record<string, unknown>) {
    const { map, factions = 4, ...rest } = body;
    if (Object.keys(rest).length || !MAP_NAMES.includes(map as MapName) || !isCount(factions)) return reply(400, { error: "Unknown map" });
    const started = performance.now(), token = randomBytes(32).toString("base64url"), me = randomInt(factions);
    const { s, frames } = await begin(map as MapName, Array.from({ length: factions }, (_, f) => (f === me ? sha256(token) : null)));
    log("created", { id: s.id, map, ms: Math.round(performance.now() - started) });
    return reply(201, { id: s.id, token, map: s.state.map, frames, ...publicPart(s, me) });
  }

  async function find(id: string, token: string | undefined): Promise<{ s: Session; me: number } | null> {
    const s = await store.load(id);
    if (!s || !token || s.expires <= seconds()) return null;
    const hash = sha256(token), me = seated(s).findIndex((p) => sameHash(hash, p));
    if (me < 0) return null;
    // Every request is a sign of life. Writing it down now and then is enough.
    if (s.seen && people(s) > 1 && s.status === "active" && seconds() - (s.seen[me] ?? 0) >= 10) { await store.seen(id, me, seconds()); s.seen[me] = seconds(); }
    return { s, me };
  }

  /** Applies a choice of the active faction and saves the result. Null when another request was first. Throws IllegalAction. */
  async function advance(s: Session, action: Action, chance: Chance): Promise<{ s: Session; frames: Frame[] } | null> {
    const next = step({ setup: s.setup, state: s.state, actions: s.actions }, action, chance), done = isOver(next.table), checked = done ? audit(next.table, chance) : null;
    const saved: Session = {
      ...s, ...stamp(), rev: s.rev + 1, actions: next.table.actions, state: next.table.state,
      status: done ? "finished" : "active", report: checked?.report ?? null, verified: checked?.ok ?? null,
    };
    if (checked && !checked.ok) console.error(JSON.stringify({ msg: "audit mismatch, nothing recorded", id: s.id, rev: saved.rev }));
    return (await (done ? store.finish(saved) : store.save(saved))) ? { s: saved, frames: next.frames } : null;
  }

  async function act(id: string, token: string | undefined, body: Record<string, unknown>) {
    const { rev, action: raw, ...rest } = body, action = parseAction(raw);
    if (!Number.isInteger(rev) || (rev as number) < 0 || Object.keys(rest).length) return reply(400, { error: "Bad request" });
    if (typeof action === "string") return reply(400, { error: action });
    // A lost race means someone else saved first: look again, and answer from what is stored now.
    for (let attempt = 0; attempt < 3; attempt++) {
      const started = performance.now(), found = await find(id, token);
      if (!found) return NO_MATCH;
      const { s, me } = found, chance = keyed(Buffer.from(s.key, "hex"));
      if (rev === s.rev - 1 && sameAction(action, s.actions[s.rev - 1])) {
        // Already applied, so its reply was lost. Everything is deterministic: work the same frames out again.
        const before = rebuild(s.setup, s.actions.slice(0, -1), chance).table;
        // Unless a friend happened to make the same choice.
        if (active(before.state) === me) { log("repeated", { id, rev: s.rev }); return reply(200, outcome(s, me, step(before, action, chance).frames)); }
      }
      if (rev !== s.rev || s.status !== "active") return reply(409, { error: "This match has moved on.", ...publicPart(s, me) });
      if (active(s.state) !== me) return reply(422, { error: "It is not your turn" });
      let next;
      try { next = await advance(s, action, chance); } catch (e) {
        if (e instanceof IllegalAction) return reply(422, { error: e.message });
        throw e;
      }
      if (!next) continue;
      log(next.s.status === "finished" ? "finished" : "acted", { id, rev: next.s.rev, turns: next.frames.length, ms: Math.round(performance.now() - started) });
      return reply(200, outcome(next.s, me, next.frames));
    }
    return reply(503, { error: "Busy. Try again." });
  }

  /** Whether the match waits for a player who has lost contact. */
  const deserted = (s: Session): boolean => {
    const f = active(s.state);
    if (s.status !== "active" || people(s) < 2 || !s.seen || !isPerson(s, f)) return false;
    const away = seconds() - (s.seen[f] ?? 0), waited = seconds() - Math.floor(Date.parse(s.updatedAt) / 1000);
    return away >= patience.gone || (away >= patience.turn && waited >= patience.turn);
  };

  /** What happened since revision `since`; -1 asks for everything. Whoever asks also moves a match on that waits for somebody absent. */
  async function news(id: string, token: string | undefined, since: number) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const found = await find(id, token);
      if (!found) return NO_MATCH;
      let { s } = found; const { me } = found, chance = keyed(Buffer.from(s.key, "hex"));
      if (deserted(s)) {
        // Stored like the absent player's own choice, so replaying the match needs to know nothing about it.
        const next = await advance(s, aiAction(s.state, rulesFor(s.setup), chance, STAND_IN), chance);
        if (!next) continue;
        s = next.s; log("stood in", { id, rev: s.rev });
      }
      if (since > s.rev) return reply(400, { error: "Bad request" });
      if (since === s.rev) return reply(200, outcome(s, me, []));
      let { table, frames } = since < 0 ? open(s.setup, chance) : { table: rebuild(s.setup, s.actions.slice(0, since), chance).table, frames: [] as Frame[] };
      for (const a of s.actions.slice(Math.max(0, since))) { const next = step(table, a, chance); table = next.table; frames = frames.concat(next.frames); }
      return reply(200, since < 0 ? { map: s.state.map, frames, ...publicPart(s, me) } : outcome(s, me, frames));
    }
    return reply(503, { error: "Busy. Try again." });
  }

  // ---------------------------------------------------------------- lobbies

  /** What everyone in a lobby may see. */
  const lobbyPart = (l: Lobby, me: number) => ({ code: l.code, map: l.map, factions: l.factions, seats: l.players.map((p, f) => (f === 0 ? "host" : p ? "friend" : "open")), me, status: l.status, id: l.id });
  const isCount = (n: unknown): n is number => n === 3 || n === 4;

  async function openLobby(token: string | undefined, body: Record<string, unknown>) {
    const { map, factions, ...rest } = body;
    if (Object.keys(rest).length || !MAP_NAMES.includes(map as MapName) || !isCount(factions) || !isToken(token)) return reply(400, { error: "Bad request" });
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
      const l: Lobby = { code, map: map as MapName, factions, players: [sha256(token), ...Array(factions - 1).fill(null)], status: "open", id: null, n: 0, expires: seconds() + LOBBY_S };
      if (await store.createLobby(l)) { log("lobby opened", { map, factions }); return reply(201, lobbyPart(l, 0)); }
    }
    return reply(503, { error: "Busy. Try again." });
  }

  async function lobby(code: string, token: string | undefined, step: string | undefined, body: Record<string, unknown>) {
    if (!isToken(token)) return reply(400, { error: "Bad request" });
    const { map, factions, ...rest } = body;
    if (Object.keys(rest).length || (step === "settings" ? !MAP_NAMES.includes(map as MapName) || !isCount(factions) : Object.keys(body).length)) return reply(400, { error: "Bad request" });
    const hash = sha256(token);
    for (let attempt = 0; attempt < 6; attempt++) {
      const l = await store.loadLobby(code);
      if (!l || l.expires <= seconds() || l.status === "closed") return NO_LOBBY;
      const me = l.players.findIndex((p) => sameHash(hash, p)), change = async (to: Partial<Lobby>, seat = me) => { const next = { ...l, ...to, n: l.n + 1 }; return (await store.saveLobby(next)) ? reply(200, lobbyPart(next, seat)) : null; };
      let done: APIGatewayProxyStructuredResultV2 | null;
      if (step === "join") {
        // Joining again with the same token is a repeated request.
        if (me >= 0) return reply(200, lobbyPart(l, me));
        const free = l.players.indexOf(null);
        if (l.status !== "open") return reply(409, { error: "This match has already started." });
        if (free < 0) return reply(409, { error: "This lobby is full." });
        done = await change({ players: l.players.map((p, f) => (f === free ? hash : p)) }, free);
      } else if (me < 0) return NO_LOBBY;
      else if (!step || l.status !== "open") return reply(200, lobbyPart(l, me));
      else if (step === "leave") done = await change(me === 0 ? { status: "closed" } : { players: l.players.map((p, f) => (f === me ? null : p)) });
      else if (me !== 0) return reply(403, { error: "Only the host can do this." });
      else if (step === "settings") {
        const friends = l.players.slice(1).filter((p) => p !== null), room = (factions as number) - 1;
        if (friends.length > room) return reply(409, { error: "Too many friends have joined for 3 factions." });
        done = await change({ map: map as MapName, factions: factions as number, players: factions === l.factions ? l.players : [l.players[0], ...friends, ...Array(room - friends.length).fill(null)] });
      } else {
        // The match first: if a friend joins or leaves meanwhile, this one is forgotten and the next try seats everybody.
        const { s } = await begin(l.map, l.players);
        done = await change({ status: "started", id: s.id });
        if (done) log("created", { id: s.id, map: l.map, people: people(s), factions: l.factions });
      }
      if (done) return done;
    }
    return reply(503, { error: "Busy. Try again." });
  }

  return async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> => {
    if (originSecret && event.headers["x-origin-verify"] !== originSecret) return reply(403, { error: "Forbidden" });
    const method = event.requestContext.http.method, path = event.rawPath, token = event.headers["x-match-token"];
    const [, id, acting] = /^\/api\/sessions\/([\w-]{22})(\/actions)?$/.exec(path) ?? [], [, code, step] = /^\/api\/lobbies\/([2-9A-HJKMNP-Z]{8})(?:\/(join|settings|start|leave))?$/.exec(path) ?? [];
    try {
      if (method === "GET" && path === "/api/records") return reply(200, { v: CURRENT, ...(await store.records(CURRENT)) });
      if (method === "GET" && id && !acting) {
        const query = new URLSearchParams(event.rawQueryString ?? ""), since = query.get("since");
        if (since !== null) return /^(-1|\d{1,4})$/.test(since) ? await news(id, token, Number(since)) : reply(400, { error: "Bad request" });
        const found = await find(id, token);
        return found ? reply(200, { map: found.s.state.map, ...publicPart(found.s, found.me) }) : NO_MATCH;
      }
      if (method === "GET" && code && !step) return await lobby(code, token, undefined, {});
      if (method !== "POST" || !(acting || step || path === "/api/sessions" || path === "/api/lobbies")) return reply(404, { error: "Not found" });
      const raw = event.isBase64Encoded ? Buffer.from(event.body ?? "", "base64").toString("utf8") : event.body ?? "";
      if (Buffer.byteLength(raw) > MAX_BODY) return reply(413, { error: "Request is too large" });
      let body: unknown;
      try { body = JSON.parse(raw); } catch { return reply(400, { error: "Body is not JSON" }); }
      if (typeof body !== "object" || body === null || Array.isArray(body)) return reply(400, { error: "Bad request" });
      const fields = body as Record<string, unknown>;
      return acting ? await act(id, token, fields) : step ? await lobby(code, token, step, fields) : path === "/api/lobbies" ? await openLobby(token, fields) : await create(fields);
    } catch (e) {
      console.error(JSON.stringify({ msg: "error", route: `${method} ${id ? "/api/sessions/*" : code ? "/api/lobbies/*" : path.slice(0, 80)}`, error: e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 300) : "unknown" }));
      return reply(500, { error: "Something went wrong. Try again." });
    }
  };
}

export const handler = process.env.TABLE ? createHandler(dynamoStore(process.env.TABLE), process.env.ORIGIN_SECRET) : undefined;
