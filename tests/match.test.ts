import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { POLICIES, STYLES } from "../ai/policy.ts";
import { BASELINE, CC2, CC3, type Config, RELEASE, TECH_IDS } from "../engine/config.ts";
import { MAP_NAMES } from "../engine/maps.ts";
import { legalActions, validate } from "../engine/rules.ts";
import { type Action, type GameState, active, newMatch } from "../engine/state.ts";
import { placeTechs } from "../web/tree.ts";
import { aiAction, autoplay } from "../match/match.ts";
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
    [{ seats: ["human", "random", "random", "random"] }, /seats/], [{ seats: ["warlord", "warlord", "tycoon", "engineer"] }, /seats/], [{ format: 3 }, /format/], [{ actions: Array(126).fill({ t: "pass" }) }, /action list/], [{ actions: [1] }, /Bad action/], [{ actions: [{ t: "pass", note: "hello" }] }, /Wrong fields/],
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
  for (const cfg of [BASELINE, CC2, { ...CC2, factions: 3 }]) for (const map of MAP_NAMES) for (const seed of [11, 4021])
    h.update(JSON.stringify(autoplay({ cfg, chance: seeded(seed), map }, (["warlord", "tycoon", "engineer", "random"] as const).slice(0, cfg.factions))));
  assert.equal(h.digest("hex"), "17de887886ccc8965c42caeb1b44cdb03f1e3e51f020a4fe1ab555402ecf51a9");
});

test("cc-3 links the same technologies: only names and prerequisites differ from cc-2", () => {
  const plain = structuredClone(CC3), old = TECH_IDS.filter((t) => CC2.techs[t]);
  for (const t of old) { delete plain.techs[t]!.needs; plain.techs[t]!.name = CC2.techs[t]!.name; }
  assert.deepEqual({ ...plain, version: CC2.version }, CC2);
  assert.deepEqual(old.map((t) => CC3.techs[t]!.needs?.[0] ?? null), [null, null, null, "mortar", "treads", "drills"]);
});

test("cc-4 changes only what the owner asked for", () => {
  const { techs, robots, ...rest } = RELEASE, { techs: was, robots: before, ...same } = CC3;
  assert.deepEqual(rest, { ...same, version: "cc-4", maxRounds: 25, pack: 1, salvage: 0.25 });
  assert.deepEqual(robots, { ...before, raider: { ...before.raider, hp: 15 } });
  assert.deepEqual(Object.fromEntries(Object.entries(techs).filter(([t]) => t in was)), was);
  assert.equal(TECH_IDS.filter((t) => techs[t]).length, 11);
  assert.deepEqual(TECH_IDS.filter((t) => techs[t]!.needs && techs[t]!.needs!.length > 1), ["pack", "winter"]);
});

test("an advanced technology needs everything above it, for every kind of player", () => {
  let s = newMatch({ cfg: RELEASE, chance: seeded(3), map: "basin" });
  s.factions.forEach((f) => { f.scrap = 500; });
  assert.equal(validate(s, RELEASE, { t: "research", tech: "rounds" }), "Needs Ballistics I first");
  assert.equal(validate(s, RELEASE, { t: "research", tech: "pack" }), "Needs Ballistics II and Plating first");
  assert.equal(validate(s, CC2, { t: "research", tech: "rounds" }), null, "cc-2 stays as it was");
  assert.equal(validate(s, CC3, { t: "research", tech: "pack" }), "Unknown technology", "older rules do not know the new ones");
  assert.ok(!legalActions(s, RELEASE).some((a) => a.t === "research" && RELEASE.techs[a.tech]!.needs));
  const f = active(s);
  for (const tech of ["mortar", "rounds", "treads"] as const) { s = apply(s, RELEASE, { t: "research", tech }).state; s.slot = s.order.indexOf(f); }
  assert.equal(validate(s, RELEASE, { t: "research", tech: "pack" }), "Needs Plating first");
  s = apply(s, RELEASE, { t: "research", tech: "plating" }).state; s.slot = s.order.indexOf(f);
  assert.equal(validate(s, RELEASE, { t: "research", tech: "pack" }), null);
});

test("rivals research new technologies, always after what each one needs", () => {
  const seen = new Set<string>();
  for (const map of MAP_NAMES) for (let seed = 1; seed <= 12; seed++) {
    let s = newMatch({ cfg: RELEASE, chance: seeded(seed), map });
    const seats = ["warlord", "tycoon", "engineer", "engineer"] as const;
    while (!s.result) s = apply(s, RELEASE, aiAction(s, RELEASE, seeded(seed), seats[active(s)])).state;
    for (const { techs } of s.factions) techs.forEach((t, i) => { seen.add(t); for (const first of RELEASE.techs[t]!.needs ?? []) assert.ok(techs.indexOf(first) >= 0 && techs.indexOf(first) < i); });
  }
  // They rarely get further than this in a match; X9 reports how often.
  for (const t of ["longrange", "assembly"]) assert.ok(seen.has(t), [...seen].join());
});

test("the technology tree keeps its boxes apart under every rules version", () => {
  for (const cfg of [CC2, CC3, RELEASE]) {
    const places = placeTechs(cfg);
    assert.equal(places.length, Object.keys(cfg.techs).length);
    for (const a of places) {
      assert.ok(a.x > 0.15 && a.x < 0.85, `${a.t} stays inside`);
      for (const n of a.needs) assert.ok(places.find((p) => p.t === n)!.line < a.line, `${n} stands above ${a.t}`);
      for (const b of places) if (a !== b && a.line === b.line) assert.ok(Math.abs(a.x - b.x) > 0.31, `${a.t} and ${b.t}`);
    }
  }
});
