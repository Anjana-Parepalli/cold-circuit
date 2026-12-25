import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { RIVALS } from "../ai/policy.ts";
import { MAP_NAMES, type MapName } from "../engine/maps.ts";
import { IllegalAction } from "../engine/rules.ts";
import { parseAction, sameAction } from "../match/action.ts";
import { CURRENT, type Seat, audit, isOver, open, rebuild, step, viewOf } from "../match/session.ts";
import { keyed } from "./keyed.ts";
import { type Session, type Store, dynamoStore } from "./store.ts";

const MAX_BODY = 1024;
/** A match can be resumed for this long after its last action. */
const LIFETIME_S = 48 * 3600;

const reply = (statusCode: number, body: unknown): APIGatewayProxyStructuredResultV2 =>
  ({ statusCode, headers: { "content-type": "application/json", "cache-control": "no-store" }, body: JSON.stringify(body) });
const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
const NO_MATCH = reply(404, { error: "No such match. It may have expired." });

/** Everything about a session that its player may see. A new field is private until it is added here. */
const publicPart = (s: Session) => ({ v: s.setup.v, seats: s.setup.seats, rev: s.rev, status: s.status, view: viewOf(s.state), report: s.report, verified: s.verified });

export function createHandler(store: Store, originSecret: string | undefined, now = () => new Date()) {
  const log = (msg: string, fields: Record<string, unknown>) => console.log(JSON.stringify({ msg, ...fields }));
  const stamp = () => { const at = now(); return { updatedAt: at.toISOString(), expires: Math.floor(at.getTime() / 1000) + LIFETIME_S }; };

  async function create(body: Record<string, unknown>) {
    if (Object.keys(body).length !== 1 || !MAP_NAMES.includes(body.map as MapName)) return reply(400, { error: "Unknown map" });
    const started = performance.now(), id = randomBytes(16).toString("base64url"), token = randomBytes(32).toString("base64url"), key = randomBytes(32);
    const seats: Seat[] = [...RIVALS];
    seats.splice(randomInt(RIVALS.length + 1), 0, "human");
    const { table, frames } = open({ v: CURRENT, map: body.map as MapName, seats }, keyed(key)), time = stamp();
    const s: Session = { id, setup: table.setup, key: key.toString("hex"), tokenHash: sha256(token), status: "active", rev: 0, actions: [], state: table.state, report: null, verified: null, createdAt: time.updatedAt, ...time };
    await store.create(s);
    log("created", { id, map: s.setup.map, ms: Math.round(performance.now() - started) });
    return reply(201, { id, token, map: s.state.map, frames, ...publicPart(s) });
  }

  async function find(id: string, token: string | undefined): Promise<Session | null> {
    const s = await store.load(id);
    if (!s || !token || s.expires * 1000 <= now().getTime()) return null;
    return timingSafeEqual(Buffer.from(sha256(token), "hex"), Buffer.from(s.tokenHash, "hex")) ? s : null;
  }

  async function act(id: string, token: string | undefined, body: Record<string, unknown>) {
    const { rev, action: raw, ...rest } = body, action = parseAction(raw);
    if (!Number.isInteger(rev) || (rev as number) < 0 || Object.keys(rest).length) return reply(400, { error: "Bad request" });
    if (typeof action === "string") return reply(400, { error: action });
    // A lost race means someone else saved first: look again, and answer from what is stored now.
    for (let attempt = 0; attempt < 3; attempt++) {
      const started = performance.now(), s = await find(id, token);
      if (!s) return NO_MATCH;
      const chance = keyed(Buffer.from(s.key, "hex"));
      if (rev === s.rev - 1 && sameAction(action, s.actions[s.rev - 1])) {
        // Already applied, so its reply was lost. Everything is deterministic: work the same frames out again.
        const { frames } = step(rebuild(s.setup, s.actions.slice(0, -1), chance).table, action, chance);
        log("repeated", { id, rev: s.rev });
        return reply(200, { rev: s.rev, status: s.status, frames, report: s.report, verified: s.verified });
      }
      if (rev !== s.rev || s.status !== "active") return reply(409, { error: "This match has moved on.", ...publicPart(s) });
      let next;
      try { next = step({ setup: s.setup, state: s.state, actions: s.actions }, action, chance); } catch (e) {
        if (e instanceof IllegalAction) return reply(422, { error: e.message });
        throw e;
      }
      const done = isOver(next.table), checked = done ? audit(next.table, chance) : null;
      const saved: Session = {
        ...s, ...stamp(), rev: s.rev + 1, actions: next.table.actions, state: next.table.state,
        status: done ? "finished" : "active", report: checked?.report ?? null, verified: checked?.ok ?? null,
      };
      if (checked && !checked.ok) console.error(JSON.stringify({ msg: "audit mismatch, nothing recorded", id, rev: saved.rev }));
      if (!(await (done ? store.finish(saved) : store.save(saved)))) continue;
      log(done ? "finished" : "acted", { id, rev: saved.rev, turns: next.frames.length, ms: Math.round(performance.now() - started) });
      return reply(200, { rev: saved.rev, status: saved.status, frames: next.frames, report: saved.report, verified: saved.verified });
    }
    return reply(503, { error: "Busy. Try again." });
  }

  return async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> => {
    if (originSecret && event.headers["x-origin-verify"] !== originSecret) return reply(403, { error: "Forbidden" });
    const method = event.requestContext.http.method, path = event.rawPath, token = event.headers["x-match-token"];
    const [, id, acting] = /^\/api\/sessions\/([\w-]{22})(\/actions)?$/.exec(path) ?? [];
    try {
      if (method === "GET" && path === "/api/records") return reply(200, { v: CURRENT, ...(await store.records(CURRENT)) });
      if (method === "GET" && id && !acting) {
        const s = await find(id, token);
        return s ? reply(200, { map: s.state.map, ...publicPart(s) }) : NO_MATCH;
      }
      if (method !== "POST" || !(acting || path === "/api/sessions")) return reply(404, { error: "Not found" });
      const raw = event.isBase64Encoded ? Buffer.from(event.body ?? "", "base64").toString("utf8") : event.body ?? "";
      if (Buffer.byteLength(raw) > MAX_BODY) return reply(413, { error: "Request is too large" });
      let body: unknown;
      try { body = JSON.parse(raw); } catch { return reply(400, { error: "Body is not JSON" }); }
      if (typeof body !== "object" || body === null || Array.isArray(body)) return reply(400, { error: "Bad request" });
      return acting ? await act(id, token, body as Record<string, unknown>) : await create(body as Record<string, unknown>);
    } catch (e) {
      console.error(JSON.stringify({ msg: "error", route: `${method} ${id ? "/api/sessions/*" : path.slice(0, 80)}`, error: e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 300) : "unknown" }));
      return reply(500, { error: "Something went wrong. Try again." });
    }
  };
}

export const handler = process.env.TABLE ? createHandler(dynamoStore(process.env.TABLE), process.env.ORIGIN_SECRET) : undefined;
