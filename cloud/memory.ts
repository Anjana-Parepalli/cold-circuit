import { type Lobby, type RecentMatch, type Session, type Store, TOTALS, type Totals, contribution, counts } from "./store.ts";

/** Stands in for DynamoDB in tests and local development, with the same conditions on every write. */
export function memoryStore(): Store & { sessions: Map<string, string>; matches: Map<string, Session>; lobbies: Map<string, string> } {
  const sessions = new Map<string, string>(), matches = new Map<string, Session>(), lobbies = new Map<string, string>(), recent: RecentMatch[] = [];
  const totals = Object.fromEntries(TOTALS.map((k) => [k, 0])) as Totals;
  const read = (id: string): Session | null => (sessions.has(id) ? JSON.parse(sessions.get(id)!) : null);
  const save = async (s: Session) => {
    const now = read(s.id);
    if (!now || now.status !== "active" || now.rev !== s.rev - 1) return false;
    sessions.set(s.id, JSON.stringify({ ...s, seen: now.seen }));
    return true;
  };
  const lobby = (code: string): Lobby | null => (lobbies.has(code) ? JSON.parse(lobbies.get(code)!) : null);
  return {
    sessions, matches, lobbies, save,
    seen: async (id, f, at) => { const s = read(id); if (s?.seen) sessions.set(id, JSON.stringify({ ...s, seen: { ...s.seen, [f]: at } })); },
    createLobby: async (l) => { if (lobbies.has(l.code)) return false; lobbies.set(l.code, JSON.stringify(l)); return true; },
    loadLobby: async (code) => lobby(code),
    saveLobby: async (l) => { if (lobby(l.code)?.n !== l.n - 1) return false; lobbies.set(l.code, JSON.stringify(l)); return true; },
    create: async (s) => { if (sessions.has(s.id)) throw new Error("exists"); sessions.set(s.id, JSON.stringify(s)); },
    load: async (id) => read(id),
    async finish(s) {
      if (!(await save(s))) return false;
      if (!counts(s)) return true;
      const c = contribution(s);
      matches.set(s.id, s);
      recent.unshift(c.recent);
      for (const k of TOTALS) totals[k] += c.add[k];
      return true;
    },
    records: async () => ({ recent: recent.slice(0, 10), totals: { ...totals } }),
  };
}
