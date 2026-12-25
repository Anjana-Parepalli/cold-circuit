import assert from "node:assert/strict";
import { test } from "node:test";
import type { GameEvent } from "../engine/rules.ts";
import { localSession } from "../match/local.ts";
import { cuesOf } from "../web/sound.ts";
import { LESSONS, PRACTICE } from "../web/tutorial.ts";

const me = (f: number): boolean => f === 0, names = (events: GameEvent[], brief = false, person = me) => cuesOf(events, person, brief).map((c) => c.sound).sort();
const move = (f: number, path: number[]): GameEvent => ({ k: "move", f, unit: 1, robot: "raider", path, emergency: false });
const bill = (f: number, paid: boolean): GameEvent => ({ k: "economy", f, fuel: 0, scrap: 0, upkeep: 4, paid, starvation: paid ? 0 : 1 });
const out = (f: number): GameEvent => ({ k: "eliminated", f, cause: "starved", by: null, fuel: 0, scrap: 0 });
const round = (event: "clear" | "blizzard" | "coldsnap"): GameEvent => ({ k: "round", round: 2, night: true, event });

test("actions have sounds, and rivals are quieter", () => {
  assert.deepEqual(cuesOf([move(0, [1, 2, 3])], me), [{ sound: "move", gain: 1, wait: 0, steps: 2 }]);
  assert.equal(cuesOf([move(2, [1, 2])], me)[0].gain, 0.5);
  assert.deepEqual(names([{ k: "research", f: 0, tech: "drills" }]), ["research"]);
  assert.deepEqual(names([{ k: "pass", f: 0 }]), []);
});

test("weather sounds when a round begins, also when many turns pass at once", () => {
  assert.deepEqual(names([move(0, [1, 2]), round("blizzard")]), ["blizzard", "move"]);
  assert.deepEqual(names([move(0, [1, 2]), round("blizzard"), move(1, [3, 4]), round("coldsnap")], true), ["coldsnap"], "only the latest weather");
});

test("only a person's own missed payment gives a warning", () => {
  assert.deepEqual(names([bill(0, false), bill(1, false)]), ["warning"]);
  assert.deepEqual(names([bill(0, true), bill(1, false)]), []);
});

test("the end of a match sounds like its outcome", () => {
  const won: GameEvent = { k: "result", result: { kind: "victory", winner: 0 } }, lost: GameEvent = { k: "result", result: { kind: "victory", winner: 1 } }, nobody: GameEvent = { k: "result", result: { kind: "stalemate", reason: "all starved" } };
  assert.deepEqual(names([out(1), round("blizzard"), won]), ["out", "victory"], "no weather for a round nobody plays");
  assert.deepEqual(names([out(0), lost]), ["defeat", "out"]);
  assert.deepEqual(names([out(0)]), ["defeat", "out"], "a person who is out has lost, whoever wins later");
  assert.deepEqual(names([out(0), out(1), nobody]), ["out", "over"]);
  assert.deepEqual(names([out(1), lost], false, () => false), ["out", "over"], "a spectator neither wins nor loses");
});

test("a real match: each sound at most once per turn, never more than a few", async () => {
  const s = localSession(PRACTICE), heard = new Set<string>();
  for (const l of LESSONS) if (l.want) for (const fr of await s.act(l.want)) {
    const cues = cuesOf(fr.events, me);
    assert.equal(new Set(cues.map((c) => c.sound)).size, cues.length); assert.ok(cues.length <= 4);
    cues.forEach((c) => heard.add(c.sound));
  }
  for (const x of ["move", "order", "hit", "destroyed", "ready", "blizzard", "research"]) assert.ok(heard.has(x), `the tutorial lets people hear "${x}"`);
});
