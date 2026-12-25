/** A match run by the server. The page sends choices and shows what comes back; it never decides anything. */
import type { RecentMatch, Totals } from "../cloud/store.ts";
import type { GameMap } from "../engine/grid.ts";
import type { MapName } from "../engine/maps.ts";
import type { Report } from "../match/report.ts";
import { type Frame, type MatchSession, type Seat, SessionError, type Snapshot, type TurnView } from "../match/session.ts";

export interface Ticket { id: string; token: string }
export interface Records { v: string; recent: RecentMatch[]; totals: Totals }
export type OnlineSession = MatchSession & {
  readonly kind: "online"; readonly ticket: Ticket; verified(): boolean | null;
  /** The faction this browser plays. */
  readonly me: number;
  /** Seconds since the server heard from each player; null for AI factions. */
  idle(): (number | null)[];
  /** Asks what friends did meanwhile, which also tells the server that this player is still here. With `only` set it does just that. */
  news(only?: "sign"): Promise<Frame[]>;
};
export interface LobbyTicket { code: string; token: string }
export interface LobbyView { code: string; map: MapName; factions: number; seats: ("host" | "friend" | "open")[]; me: number; status: "open" | "started"; id: string | null }
/** Hands the lobby's ticket and first view to the page. */
export interface LobbyEntry { ticket: LobbyTicket; view: LobbyView }

interface Body { error?: string; id: string; token: string; v: string; map: GameMap; seats: Seat[]; rev: number; status: "active" | "finished"; view: TurnView; frames: Frame[]; report: Report | null; verified: boolean | null; me: number; idle: (number | null)[] }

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
  let now: Snapshot, verified: boolean | null, idle: (number | null)[], acting = false;
  const keep = (b: Pick<Body, "rev" | "status" | "report" | "verified" | "idle">, view: TurnView) => { now = { rev: b.rev, view, over: b.status === "finished", report: b.report }; verified = b.verified; idle = b.idle; };
  keep(first, first.view);
  return {
    kind: "online", ticket, me: first.me, setup: { v: first.v, map: first.map.name as MapName, seats: first.seats }, map: first.map, opening, start: null,
    now: () => now, verified: () => verified, idle: () => idle,
    async news(only) {
      const since = now.rev, { status, body } = await call(`/api/sessions/${ticket.id}?since=${since}`, { token: ticket.token }, 1);
      if (status === 404) throw gone();
      // An action sent meanwhile brings its own answer.
      if (status !== 200 || acting || now.rev !== since) return [];
      idle = body.idle;
      if (only || !body.frames.length) return [];
      keep(body, body.frames.at(-1)!.view);
      return body.frames;
    },
    async act(action) {
      acting = true;
      const { status, body } = await call(`/api/sessions/${ticket.id}/actions`, { body: { rev: now.rev, action }, token: ticket.token }).finally(() => { acting = false; });
      if (status === 200) { keep(body, body.frames.at(-1)!.view); return body.frames; }
      if (status === 404) throw gone();
      if (status === 409) { keep(body, body.view); throw new SessionError("stale", "The match had already moved on. You now see its current state."); }
      throw new SessionError("refused", body.error ?? "The server refused this action.");
    },
  };
}

/** A match for one person, without a lobby. */
export async function startOnline(map: MapName, factions: number): Promise<OnlineSession> {
  const { status, body } = await call("/api/sessions", { body: { map, factions } });
  if (status !== 201) throw new SessionError("refused", body.error ?? "The server could not start a match.");
  return session(body, { id: body.id, token: body.token }, body.frames);
}
export async function resumeOnline(ticket: Ticket): Promise<OnlineSession> {
  const { status, body } = await call(`/api/sessions/${ticket.id}`, { token: ticket.token });
  if (status !== 200) throw gone();
  return session(body, ticket, []);
}
/** Enters a match that was started from a lobby, with everything that has happened in it. */
export async function enterOnline(ticket: Ticket): Promise<OnlineSession> {
  const { status, body } = await call(`/api/sessions/${ticket.id}?since=-1`, { token: ticket.token });
  if (status !== 200) throw gone();
  return session(body, ticket, body.frames);
}

// ---------------------------------------------------------------- lobbies

export const showCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;
/** Reads a code however it was typed. Null when it cannot be one. */
export const readCode = (text: string): string | null => { const c = text.toUpperCase().replace(/[^A-Z0-9]/g, ""); return /^[2-9A-HJKMNP-Z]{8}$/.test(c) ? c : null; };
/** The code travels behind the #, which browsers do not send to servers. */
export const inviteLink = (code: string) => `${location.origin}/#join=${code}`;
export const invited = (hash: string): string | null => (hash.startsWith("#join=") ? readCode(hash.slice(6)) : null);

const newToken = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
async function lobbyCall(path: string, token: string, body?: unknown): Promise<LobbyView> {
  const { status, body: b } = await call(path, { token, body });
  if (status === 404) throw new SessionError("gone", b.error ?? "This lobby no longer exists.");
  if (status >= 400) throw new SessionError("refused", b.error ?? "The server refused this.");
  return b as unknown as LobbyView;
}
export async function openLobby(map: MapName, factions: number): Promise<LobbyEntry> { const token = newToken(), view = await lobbyCall("/api/lobbies", token, { map, factions }); return { ticket: { code: view.code, token }, view }; }
/** The token is made here, so repeating a request whose answer was lost does not take a second seat. */
export async function joinLobby(code: string): Promise<LobbyEntry> { const token = newToken(); return { ticket: { code, token }, view: await lobbyCall(`/api/lobbies/${code}/join`, token, {}) }; }
export const viewLobby = (t: LobbyTicket) => lobbyCall(`/api/lobbies/${t.code}`, t.token);
export const stepLobby = (t: LobbyTicket, step: "settings" | "start" | "leave", body: unknown = {}) => lobbyCall(`/api/lobbies/${t.code}/${step}`, t.token, body);

export async function loadRecords(): Promise<Records> {
  const { status, body } = await call("/api/records", {}, 2);
  if (status !== 200) throw new SessionError("offline", "The server did not answer.");
  return body as unknown as Records;
}
