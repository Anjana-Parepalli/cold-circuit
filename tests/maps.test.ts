import assert from "node:assert/strict";
import { test } from "node:test";
import { BASELINE } from "../engine/config.ts";
import { SNOW, distances } from "../engine/grid.ts";
import { MAP_NAMES, checkMap, generateMap } from "../engine/maps.ts";
import { seeded } from "../engine/rng.ts";
import { newMatch } from "../engine/state.ts";
import { draw } from "./helpers.ts";

for (const name of MAP_NAMES) test(`${name}: 20 seeds are valid, irregular, connected and reproducible`, () => {
  for (let seed = 100; seed < 120; seed++) {
    const m = generateMap(name, seeded(seed), BASELINE);
    assert.deepEqual(checkMap(m).reasons, []);
    assert.deepEqual(generateMap(name, seeded(seed), BASELINE), m);
    const land = m.terrain.filter((t) => t === SNOW).length;
    assert.ok(m.terrain.some((t) => t === 0), "has void outside the footprint");
    assert.equal(distances(m, m.hqs[0]).filter((d) => d >= 0).length, land, "no stranded land");
    assert.equal(new Set([...m.hqs, ...m.deposits.map((d) => d.pos)]).size, m.hqs.length + m.deposits.length, "no overlaps");
    const s = newMatch({ cfg: BASELINE, chance: seeded(seed), map: name });
    assert.equal(new Set([...s.robots, ...s.sites].map((e) => e.pos)).size, s.robots.length + s.sites.length);
    assert.ok(s.robots.every((r) => m.terrain[r.pos] === SNOW));
  }
});

test("three factions and other sizes also generate", () => {
  for (const [factions, size] of [[3, 15], [4, 13], [4, 19]]) {
    const cfg = { ...BASELINE, factions, size };
    for (const name of MAP_NAMES) assert.equal(generateMap(name, seeded(7), cfg).hqs.length, factions);
  }
});

test("checkMap rejects unreachable rivals, cramped HQs and chokes closed by deposits", () => {
  assert.ok(checkMap(draw(["0.. ..1", "... ...", "2.. ..."])).reasons.some((r) => /unreachable/.test(r)));
  assert.ok(checkMap(draw(["0......1", "........", "2......."])).reasons.some((r) => /approach/.test(r)));
  assert.ok(checkMap(draw(["... ...", ".0.f.1.", "... ..."])).reasons.some((r) => /cut it off/.test(r)));
});
