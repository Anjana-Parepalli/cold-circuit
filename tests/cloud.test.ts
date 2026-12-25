import assert from "node:assert/strict";
import { test } from "node:test";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { createHandler } from "../cloud/handler.ts";
import type { MatchRecord, Store } from "../cloud/store.ts";
import { FIRST, SECOND, callsignText } from "../match/callsign.ts";
import { record } from "./helpers.ts";

function memory(): Store & { saved: Map<string, MatchRecord> } {
  const saved = new Map<string, MatchRecord>();
  return {
    saved,
    save: async (r) => (saved.has(r.id) ? false : (saved.set(r.id, r), true)),
    records: async () => ({ board: [], totals: { matches: saved.size, victories: 0, defeats: 0, stalemates: 0, starved: 0 } }),
  };
}
const request = (method: string, path: string, body?: unknown, headers: Record<string, string> = { "x-origin-verify": "s3cret" }) =>
  ({ rawPath: path, headers, body: typeof body === "string" ? body : JSON.stringify(body), isBase64Encoded: false, requestContext: { http: { method } } }) as unknown as APIGatewayProxyEventV2;

test("handler verifies, stores once and reports the server's own score", async () => {
  const store = memory(), handle = createHandler(store, "s3cret"), { replay } = record(400, "caldera", 2);
  const first = await handle(request("POST", "/api/matches", { callsign: [0, 1], replay, score: 999999 }));
  assert.equal(first.statusCode, 201);
  const body = JSON.parse(first.body!);
  assert.notEqual(body.summary.score, 999999);
  const again = await handle(request("POST", "/api/matches", { callsign: [3, 3], replay }));
  assert.equal(again.statusCode, 200);
  assert.equal(JSON.parse(again.body!).fresh, false);
  assert.equal(store.saved.size, 1);
  assert.equal([...store.saved.values()][0].callsign, callsignText([0, 1]));
});

test("handler rejects bad input without storing anything", async () => {
  const store = memory(), handle = createHandler(store, "s3cret"), { replay } = record(401, "basin", 0);
  const post = async (b: unknown) => (await handle(request("POST", "/api/matches", b))).statusCode;
  assert.equal((await handle(request("POST", "/api/matches", { callsign: [0, 0], replay }, {}))).statusCode, 403);
  assert.equal(await post("{nope"), 400);
  assert.equal(await post("null"), 400);
  assert.equal(await post({ callsign: "Bobby", replay }), 400);
  assert.equal(await post({ callsign: [0, 99], replay }), 400);
  assert.equal(await post({ callsign: [0, 0], replay: { ...replay, v: "x" } }), 400);
  assert.equal(await post({ callsign: [0, 0], replay: { ...replay, seed: replay.seed + 1 } }), 422);
  assert.equal(await post("x".repeat(17000)), 413);
  assert.equal((await handle(request("GET", "/api/nothing"))).statusCode, 404);
  assert.equal(store.saved.size, 0);
  assert.equal((await handle(request("GET", "/api/records"))).statusCode, 200);
});

test("store failures return 500 without leaking details", async () => {
  const broken: Store = { save: async () => { throw new Error("table arn secret"); }, records: async () => { throw new Error("table arn secret"); } };
  const out = await createHandler(broken, undefined)(request("GET", "/api/records"));
  assert.equal(out.statusCode, 500);
  assert.doesNotMatch(out.body!, /arn/);
});

test("callsign lists have no duplicates", () => {
  assert.equal(new Set(FIRST).size, FIRST.length);
  assert.equal(new Set(SECOND).size, SECOND.length);
});
