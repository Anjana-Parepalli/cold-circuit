import assert from "node:assert/strict";
import { test } from "node:test";
import { legalActions, validate } from "../engine/rules.ts";
import { robotAt, liveDeposit } from "../engine/state.ts";
import { sameAction } from "../match/action.ts";
import { localSession } from "../match/local.ts";
import { rulesFor } from "../match/session.ts";
import { LESSONS, PRACTICE, arrowAt, pointersOf } from "../web/tutorial.ts";

test("the practice match unfolds exactly as the lessons say, under the current rules", async () => {
  const live = localSession(PRACTICE), cfg = rulesFor(PRACTICE), seen: string[] = [];
  assert.equal(live.opening.length, 0, "the player begins");
  for (const lesson of LESSONS) {
    const s = { ...live.now().view, map: live.map }, text = typeof lesson.text === "string" ? lesson.text : lesson.text(s, cfg), me = s.factions[0];
    assert.doesNotMatch(text, /undefined|NaN/);
    assert.ok(text.length < 260, `${lesson.title} stays short`);
    if (lesson.title === "Fuel keeps you alive") assert.match(text, /gain 3 fuel and pay 4 for upkeep/);
    if (lesson.title === "A blizzard rolls in") assert.equal(s.event, "blizzard");
    const want = lesson.want;
    if (!want) continue;
    assert.equal(validate(s, cfg, want), null, lesson.title);
    assert.ok(legalActions(s, cfg).some((a) => sameAction(a, want)), "written the way the page writes it");
    if (want.t === "move" || want.t === "attack") {
      const unit = s.robots.find((r) => r.id === want.unit)!, goal = arrowAt(want, unit.id, s)!, there = liveDeposit(s, goal);
      assert.equal(unit.owner, 0);
      assert.equal(arrowAt(want, null, s), unit.pos, "first the robot");
      if (lesson.title === "Mine some fuel") assert.ok(unit.type === "harvester" && s.map.deposits[there].kind === "fuel");
      if (lesson.title === "Collect scrap") assert.ok(unit.type === "harvester" && s.map.deposits[there].kind === "scrap");
      if (want.t === "attack") { const foe = robotAt(s, goal)!; assert.ok(unit.type === "raider" && foe.type === "harvester" && foe.owner === 1, "Cobalt's Harvester"); }
    }
    const events = (await live.act(want)).flatMap((f) => f.events);
    if (lesson.title === "Finish the job") assert.ok(events.some((e) => e.k === "attack" && e.f === 0 && e.destroyed && e.salvage > 0));
    if (lesson.title === "Send out your Raider") assert.ok(events.some((e) => e.k === "spawn" && e.f === 0), "the new Harvester appears");
    assert.ok(!events.some((e) => e.k === "attack" && e.victim === 0), "nobody attacks the player meanwhile");
    assert.equal(live.now().view.factions[0].starvation, 0);
    assert.ok(live.now().view.factions[0].scrap >= 0 && me.alive);
    seen.push(want.t);
  }
  assert.deepEqual(seen, ["move", "build", "move", "attack", "attack", "move", "research"]);
  assert.ok(!live.now().over && live.now().view.factions[0].fuel > 40, "the player can go on from a healthy position");
});

test("every lesson has a pink arrow, on the map or beside a part of the page", () => {
  for (const l of LESSONS) assert.ok(pointersOf(l).length > 0 !== (l.tile !== undefined || l.want?.t === "move" || l.want?.t === "attack"), l.title);
  const s = { ...localSession(PRACTICE).now().view, map: localSession(PRACTICE).map };
  assert.equal(LESSONS[0].tile, s.sites.find((x) => x.owner === 0)!.pos, "the first arrow shows the player's headquarters");
});

test("every lesson can be completed, and by one thing only", () => {
  for (const l of LESSONS) assert.ok([l.want, l.look].filter(Boolean).length <= 1, l.title);
  assert.ok(!LESSONS.at(-1)!.want && !LESSONS.at(-1)!.look);
});
