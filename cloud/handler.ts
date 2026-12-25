import { createHash } from "node:crypto";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { callsignText, isCallsign } from "../match/callsign.ts";
import { CURRENT, type Replay, parseReplay, verify } from "../match/replay.ts";
import { type Store, dynamoStore } from "./store.ts";

const MAX_BODY = 16 * 1024;

const reply = (statusCode: number, body: unknown): APIGatewayProxyStructuredResultV2 =>
  ({ statusCode, headers: { "content-type": "application/json", "cache-control": "no-store" }, body: JSON.stringify(body) });

/** The same replay always gets the same id, whatever its key order or callsign. */
const replayId = (r: Replay): string => createHash("sha256").update(JSON.stringify([r.v, r.seed, r.map, r.seat, r.rivals, r.actions])).digest("hex").slice(0, 32);

export function createHandler(store: Store, originSecret: string | undefined, now = () => new Date()) {
  return async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> => {
    if (originSecret && event.headers["x-origin-verify"] !== originSecret) return reply(403, { error: "Forbidden" });
    const route = `${event.requestContext.http.method} ${event.rawPath}`;
    try {
      if (route === "GET /api/records") return reply(200, { v: CURRENT.version, ...(await store.records(CURRENT.version)) });
      if (route !== "POST /api/matches") return reply(404, { error: "Not found" });
      const raw = event.isBase64Encoded ? Buffer.from(event.body ?? "", "base64").toString("utf8") : event.body ?? "";
      if (Buffer.byteLength(raw) > MAX_BODY) return reply(413, { error: "Replay is too large" });
      let body: { callsign?: unknown; replay?: unknown } | null;
      try { body = JSON.parse(raw); } catch { return reply(400, { error: "Body is not JSON" }); }
      if (!body || !isCallsign(body.callsign)) return reply(400, { error: "Unknown callsign" });
      const replay = parseReplay(body.replay);
      if (typeof replay === "string") return reply(400, { error: replay });
      const started = performance.now();
      let summary;
      try { summary = verify(replay).summary; } catch (e) { return reply(422, { error: (e as Error).message }); }
      const verifyMs = Math.round(performance.now() - started), id = replayId(replay);
      const fresh = await store.save({ id, v: replay.v, callsign: callsignText(body.callsign), map: replay.map, summary, replay: JSON.stringify(replay), at: now().toISOString() });
      console.log(JSON.stringify({ msg: "verified", id, fresh, verifyMs, actions: replay.actions.length, outcome: summary.outcome, score: summary.score }));
      return reply(fresh ? 201 : 200, { id, fresh, verifyMs, summary });
    } catch (e) {
      console.error(JSON.stringify({ msg: "error", route, error: String(e) }));
      return reply(500, { error: "Something went wrong" });
    }
  };
}

export const handler = process.env.TABLE ? createHandler(dynamoStore(process.env.TABLE), process.env.ORIGIN_SECRET) : undefined;
