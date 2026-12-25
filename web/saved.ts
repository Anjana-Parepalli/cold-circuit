/** Matches in progress, kept in this browser so that a reload loses nothing. */
import { type Replay, parseReplay } from "../match/replay.ts";
import type { Ticket } from "./online.ts";

const LOCAL = "cold-circuit/local", ONLINE = "cold-circuit/online", SPEED = "cold-circuit/speed", SOUND = "cold-circuit/sound";
// Storage can be full, blocked or edited by hand. The game works without it.
const read = (key: string): unknown => { try { return JSON.parse(localStorage.getItem(key) ?? "null"); } catch { return null; } };
const write = (key: string, value: unknown) => { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)); } catch { /* play on */ } };

export const savedLocal = (): Replay | null => { const r = parseReplay(read(LOCAL)); return typeof r === "string" ? null : r; };
export const savedOnline = (): Ticket | null => { const t = read(ONLINE) as Ticket | null; return typeof t?.id === "string" && typeof t.token === "string" ? { id: t.id, token: t.token } : null; };
/** Seconds per AI turn. A preference, not part of a match. */
export const savedSpeed = (): number => { const v = read(SPEED); return typeof v === "number" && v >= 0 && v <= 5 ? v : 0.7; };
export const saveSpeed = (seconds: number) => write(SPEED, seconds);
/** On unless someone turned it off. */
export const savedSound = (): boolean => read(SOUND) !== false;
export const saveSound = (on: boolean) => write(SOUND, on);
export const saveLocal = (r: Replay | null) => write(LOCAL, r);
export const saveOnline = (t: Ticket | null) => write(ONLINE, t);
