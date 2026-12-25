/** Matches in progress, kept in this browser so that a reload loses nothing. */
import { type Replay, parseReplay } from "../match/replay.ts";
import type { LobbyTicket, Ticket } from "./online.ts";

const LOCAL = "cold-circuit/local", ONLINE = "cold-circuit/online", LOBBY = "cold-circuit/lobby", PACE = "cold-circuit/pace", SOUND = "cold-circuit/sound";
// Storage can be full, blocked or edited by hand. The game works without it.
const read = (key: string): unknown => { try { return JSON.parse(localStorage.getItem(key) ?? "null"); } catch { return null; } };
const write = (key: string, value: unknown) => { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)); } catch { /* play on */ } };

export const savedLocal = (): Replay | null => { const r = parseReplay(read(LOCAL)); return typeof r === "string" ? null : r; };
export const savedOnline = (): Ticket | null => { const t = read(ONLINE) as Ticket | null; return typeof t?.id === "string" && typeof t.token === "string" ? { id: t.id, token: t.token } : null; };
/** Seconds per AI turn: a preference, not part of a match. An earlier version allowed 0 and stored it as `cold-circuit/speed`, which is no longer read. */
export const FASTEST = 1, SLOWEST = 5, USUAL = 1.5;
export const savedSpeed = (): number => { const v = read(PACE); return typeof v === "number" && v >= FASTEST && v <= SLOWEST ? v : USUAL; };
export const saveSpeed = (seconds: number) => write(PACE, seconds);
/** On unless someone turned it off. */
export const savedSound = (): boolean => read(SOUND) !== false;
export const saveSound = (on: boolean) => write(SOUND, on);
export const saveLocal = (r: Replay | null) => write(LOCAL, r);
export const savedLobby = (): LobbyTicket | null => { const t = read(LOBBY) as LobbyTicket | null; return typeof t?.code === "string" && typeof t.token === "string" ? { code: t.code, token: t.token } : null; };
export const saveLobby = (t: LobbyTicket | null) => write(LOBBY, t);
export const saveOnline = (t: Ticket | null) => write(ONLINE, t);
