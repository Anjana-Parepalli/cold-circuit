import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { POLICIES, STYLES } from "../ai/policy.ts";
import { BASELINE, type Config, RELEASE } from "../engine/config.ts";
import { MAP_NAMES } from "../engine/maps.ts";
import { legalActions, validate } from "../engine/rules.ts";
import { type Action, type GameState, active, newMatch } from "../engine/state.ts";
import { autoplay } from "../match/match.ts";
import { type Replay, parseReplay, verify } from "../match/replay.ts";
import { randFrom, seeded } from "../engine/rng.ts";
import { apply, record } from "./helpers.ts";

function invariants(s: GameState, cfg: Config): void {
  const tiles = [...s.robots, ...s.sites].map((e) => e.pos);
  assert.equal(new Set(tiles).size, tiles.length, "one entity per tile");
  assert.ok(tiles.every((p) => s.map.terrain[p] === 1), "nothing stands off the land");
  assert.ok(s.remaining.every((v, i) => v >= 0 && v <= s.map.deposits[i].amount));
  for (const f of s.factions) {
    assert.ok(f.fuel >= 0 && f.scrap >= 0 && Number.isInteger(f.fuel) && Number.isInteger(f.scrap));
    const own = s.robots.filter((r) => r.owner === f.id).length + s.sites.filter((x) => x.owner === f.id && x.order).length;
    assert.ok(own <= cfg.robotCap, "robot cap includes orders");
    assert.ok(s.sites.filter((x) => x.owner === f.id && x.kind === "factory").length <= cfg.factory.cap);
    if (!f.alive) assert.equal(own + s.sites.filter((x) => x.owner === f.id).length, 0, "the dead leave nothing");
  }
  assert.ok(s.robots.every((r) => r.hp > 0 && r.hp <= cfg.robots[r.type].hp));
}

test("invariants hold through random and skilled play on every map, with 3 and 4 factions", () => {
  for (const map of MAP_NAMES) for (const factions of [3, 4]) for (const policy of ["random", "engineer"] as const) {
    const cfg = { ...BASELINE, factions };
    const end = autoplay({ cfg, chance: seeded(31), map }, Array(factions).fill(policy), (s) => invariants(s, cfg));
    assert.ok(end.result);
  }
});

test("legalActions and validate agree in both directions", () => {
  let s = newMatch({ cfg: BASELINE, chance: seeded(5), map: "basin" });
  const rand = randFrom(9);
  for (let i = 0; i < 120 && !s.result; i++) {
    const legal = legalActions(s, BASELINE), keys = new Set(legal.map((a) => JSON.stringify(a)));
    for (const a of legal) assert.equal(validate(s, BASELINE, a), null, JSON.stringify(a));
    for (const r of s.robots) for (let k = 0; k < 6; k++) {
      const p = Math.floor(rand() * s.map.terrain.length);
      for (const a of [{ t: "move", unit: r.id, to: p }, { t: "attack", unit: r.id, target: p }] as Action[]) {
        assert.equal(validate(s, BASELINE, a) === null, keys.has(JSON.stringify(a)), JSON.stringify(a));
      }
    }
    s = apply(s, BASELINE, legal[Math.floor(rand() * legal.length)]).state;
  }
});

test("policies always return legal actions and are pure functions of what they see", () => {
  let s = newMatch({ cfg: BASELINE, chance: seeded(77), map: "shards" });
  const names = Object.keys(STYLES) as (keyof typeof STYLES)[];
  while (!s.result) {
    const name = names[active(s) % names.length], view = s, before = JSON.stringify(view);
    const a = POLICIES[name](view, BASELINE, active(s), randFrom(1)), b = POLICIES[name](structuredClone(view), BASELINE, active(s), randFrom(1));
    assert.equal(validate(s, BASELINE, a), null);
    assert.deepEqual(a, b);
    assert.equal(JSON.stringify(view), before, "policies do not change state");
    s = apply(s, BASELINE, a).state;
  }
});

test("the same setup replays to the same final state", () => {
  const seats = ["warlord", "tycoon", "engineer", "random"] as const;
  for (const map of MAP_NAMES) {
    const a = autoplay({ cfg: BASELINE, chance: seeded(12), map }, [...seats]), b = autoplay({ cfg: BASELINE, chance: seeded(12), map }, [...seats]);
    assert.equal(JSON.stringify(a), JSON.stringify(b));
  }
});

test("verify rebuilds the recorded match exactly, from any seat", () => {
  for (let seat = 0; seat < 4; seat++) for (const stand of ["warlord", "random"] as const) {
    const { replay, end } = record(200 + seat, MAP_NAMES[seat], seat, stand);
    const wire = parseReplay(JSON.parse(JSON.stringify(replay)));
    assert.notEqual(typeof wire, "string", String(wire));
    const { state, report } = verify(wire as Replay);
    assert.equal(JSON.stringify(state), JSON.stringify(end));
    assert.ok(["victory", "defeat", "stalemate"].includes(report.seats[seat].outcome));
  }
});

test("verify refuses unfinished, padded, altered and malformed replays", () => {
  const { replay } = record(300, "basin", 1);
  assert.throws(() => verify({ ...replay, actions: replay.actions.slice(0, -1) }), /not finished/);
  assert.throws(() => verify({ ...replay, actions: [...replay.actions, { t: "pass" }] }), /match is over/);
  assert.throws(() => verify({ ...replay, actions: [{ t: "move", unit: 1, to: 0 }, ...replay.actions.slice(1)] }), /illegal/);
  for (const [patch, why] of [
    [{ v: "cc-0" }, /version/], [{ v: "__proto__" }, /version/], [{ seed: -1 }, /seed/], [{ seed: 1.5 }, /seed/], [{ map: "moon" }, /map/], [{ seats: ["human"] }, /seats/],
    [{ seats: ["human", "random", "random", "random"] }, /seats/], [{ seats: ["warlord", "warlord", "tycoon", "engineer"] }, /seats/], [{ format: 3 }, /format/], [{ actions: Array(76).fill({ t: "pass" }) }, /action list/], [{ actions: [1] }, /Bad action/], [{ actions: [{ t: "pass", note: "hello" }] }, /Wrong fields/],
  ] as const) assert.match(parseReplay({ ...replay, ...patch }) as string, why);
  for (const junk of [null, 1, "x", [], {}]) assert.equal(typeof parseReplay(junk), "string");
});

test("format 1 replays, with one human seat and three rivals, still read the same", () => {
  const { replay } = record(301, "caldera", 2), { format: _f, seats, ...rest } = replay;
  assert.deepEqual(parseReplay({ ...rest, seat: 2, rivals: seats.filter((s) => s !== "human") }), replay);
  assert.match(parseReplay({ ...rest, seat: 4, rivals: ["warlord", "tycoon", "engineer"] }) as string, /seat/);
  assert.match(parseReplay({ ...rest, seat: 0, rivals: ["warlord"] }) as string, /rivals/);
});

test("seeded matches are unchanged since the experiments: fingerprint taken before randomness became replaceable", () => {
  const h = createHash("sha256");
  for (const cfg of [BASELINE, RELEASE, { ...RELEASE, factions: 3 }]) for (const map of MAP_NAMES) for (const seed of [11, 4021])
    h.update(JSON.stringify(autoplay({ cfg, chance: seeded(seed), map }, (["warlord", "tycoon", "engineer", "random"] as const).slice(0, cfg.factions))));
  assert.equal(h.digest("hex"), "17de887886ccc8965c42caeb1b44cdb03f1e3e51f020a4fe1ab555402ecf51a9");
});
