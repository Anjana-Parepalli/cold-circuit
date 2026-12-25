/** A match run by the server. The page sends choices and shows what comes back; it never decides anything. */
import type { RecentMatch, Totals } from "../cloud/store.ts";
import type { GameMap } from "../engine/grid.ts";
import type { MapName } from "../engine/maps.ts";
import type { Report } from "../match/report.ts";
import { type Frame, type MatchSession, type Seat, SessionError, type Snapshot, type TurnView } from "../match/session.ts";

export interface Ticket { id: string; token: string }
export interface Records { v: string; recent: RecentMatch[]; totals: Totals }
export type OnlineSession = MatchSession & { readonly kind: "online"; readonly ticket: Ticket; verified(): boolean | null };

interface Body { error?: string; id: string; token: string; v: string; map: GameMap; seats: Seat[]; rev: number; status: "active" | "finished"; view: TurnView; frames: Frame[]; report: Report | null; verified: boolean | null }

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Sends a request, repeating it when no proper answer arrives. Repeating is safe: the server applies an action once. */
async function call(path: string, options: { body?: unknown; token?: string } = {}, tries = 3): Promise<{ status: number; body: Body }> {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(path, {
        method: options.body === undefined ? "GET" : "POST", signal: AbortSignal.timeout(8000),
        headers: { ...(options.body === undefined ? {} : { "content-type": "application/json" }), ...(options.token ? { "x-match-token": options.token } : {}) },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
      });
      if (r.status < 500 && r.status !== 429) return { status: r.status, body: await r.json() };
    } catch { /* no connection, a timeout, or an answer that is not JSON */ }
    if (i >= tries) throw new SessionError("offline", "The server did not answer.");
    await wait(300 * 2 ** i);
  }
}

const gone = () => new SessionError("gone", "This match no longer exists. Matches expire 48 hours after the last action.");

function session(first: Body, ticket: Ticket, opening: Frame[]): OnlineSession {
  let now: Snapshot, verified: boolean | null;
  const keep = (b: Pick<Body, "rev" | "status" | "report" | "verified">, view: TurnView) => { now = { rev: b.rev, view, over: b.status === "finished", report: b.report }; verified = b.verified; };
  keep(first, first.view);
  return {
    kind: "online", ticket, setup: { v: first.v, map: first.map.name as MapName, seats: first.seats }, map: first.map, opening, start: null,
    now: () => now, verified: () => verified,
    async act(action) {
      const { status, body } = await call(`/api/sessions/${ticket.id}/actions`, { body: { rev: now.rev, action }, token: ticket.token });
      if (status === 200) { keep(body, body.frames.at(-1)!.view); return body.frames; }
      if (status === 404) throw gone();
      if (status === 409) { keep(body, body.view); throw new SessionError("stale", "The match had already moved on. You now see its current state."); }
      throw new SessionError("refused", body.error ?? "The server refused this action.");
    },
  };
}

export async function startOnline(map: MapName): Promise<OnlineSession> {
  const { status, body } = await call("/api/sessions", { body: { map } });
  if (status !== 201) throw new SessionError("refused", body.error ?? "The server could not start a match.");
  return session(body, { id: body.id, token: body.token }, body.frames);
}
export async function resumeOnline(ticket: Ticket): Promise<OnlineSession> {
  const { status, body } = await call(`/api/sessions/${ticket.id}`, { token: ticket.token });
  if (status !== 200) throw gone();
  return session(body, ticket, []);
}
export async function loadRecords(): Promise<Records> {
  const { status, body } = await call("/api/records", {}, 2);
  if (status !== 200) throw new SessionError("offline", "The server did not answer.");
  return body as unknown as Records;
}
