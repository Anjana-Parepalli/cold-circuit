import { MAP_NAMES, generateMap } from "../../engine/maps.ts";
import { RELEASE } from "../../engine/config.ts";
import { autoplay } from "../../match/match.ts";
const hash = (t: string) => { let h = 2166136261; for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619) >>> 0; return h.toString(16); };
const maps: string[] = [], ends: string[] = [];
for (let seed = 1; seed <= 150; seed++) for (const m of MAP_NAMES) maps.push(hash(JSON.stringify(generateMap(m, seed, RELEASE))));
for (let seed = 1; seed <= 60; seed++) ends.push(hash(JSON.stringify(autoplay({ cfg: RELEASE, seed, map: MAP_NAMES[seed % 4] }, ["warlord", "tycoon", "engineer", "engineer"]))));
const say = (globalThis as any).print ?? console.log;
say("maps " + maps.length + " " + hash(maps.join()) + " | full matches " + ends.length + " " + hash(ends.join()));
