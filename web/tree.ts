import { type Config, TECH_IDS, type TechId } from "../engine/config.ts";

/** Where a technology stands: `x` from 0 to 1 across the pane, `line` from the top. */
export interface Place { t: TechId; x: number; line: number; needs: TechId[] }

/**
 * Lays the technologies out from starters down to advanced ones, using only the links in the rules. One with a single
 * requirement stands below it; one with several stands between them, on a line of its own so that no two boxes overlap.
 */
export function placeTechs(cfg: Config): Place[] {
  const ids = TECH_IDS.filter((t) => cfg.techs[t]), at = new Map<TechId, Place>(), needs = (t: TechId) => cfg.techs[t]!.needs ?? [];
  const depth = (t: TechId): number => Math.max(-1, ...needs(t).map(depth)) + 1, roots = ids.filter((t) => !needs(t).length);
  roots.forEach((t, i) => at.set(t, { t, x: ((i % 3) + 0.5) / 3, line: Math.floor(i / 3), needs: [] }));
  let line = Math.ceil(roots.length / 3);
  for (let d = 1; ids.some((t) => depth(t) === d); d++) for (const several of [true, false]) {
    const here = ids.filter((t) => depth(t) === d && needs(t).length > 1 === several);
    for (const t of here) at.set(t, { t, x: needs(t).reduce((sum, n) => sum + at.get(n)!.x, 0) / needs(t).length, line, needs: needs(t) });
    if (here.length) line++;
  }
  return [...at.values()].sort((a, b) => a.line - b.line || a.x - b.x);
}
