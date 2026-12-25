import { type RecentMatch, type Session, type Store, TOTALS, type Totals, contribution } from "./store.ts";

/** Stands in for DynamoDB in tests and local development, with the same conditions on every write. */
export function memoryStore(): Store & { sessions: Map<string, string>; matches: Map<string, Session> } {
  const sessions = new Map<string, string>(), matches = new Map<string, Session>(), recent: RecentMatch[] = [];
  const totals = Object.fromEntries(TOTALS.map((k) => [k, 0])) as Totals;
  const read = (id: string): Session | null => (sessions.has(id) ? JSON.parse(sessions.get(id)!) : null);
  const save = async (s: Session) => {
    const now = read(s.id);
    if (!now || now.status !== "active" || now.rev !== s.rev - 1) return false;
    sessions.set(s.id, JSON.stringify(s));
    return true;
  };
  return {
    sessions, matches, save,
    create: async (s) => { if (sessions.has(s.id)) throw new Error("exists"); sessions.set(s.id, JSON.stringify(s)); },
    load: async (id) => read(id),
    async finish(s) {
      if (!(await save(s))) return false;
      if (!s.verified) return true;
      const c = contribution(s);
      matches.set(s.id, s);
      recent.unshift(c.recent);
      for (const k of TOTALS) totals[k] += c.add[k];
      return true;
    },
    records: async () => ({ recent: recent.slice(0, 10), totals: { ...totals } }),
  };
}
