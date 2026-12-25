import assert from "node:assert/strict";
import { test } from "node:test";
import { RELEASE } from "../engine/config.ts";
import { seeded } from "../engine/rng.ts";
import { type GameState, forecast, newMatch } from "../engine/state.ts";
import { fuelAlarm } from "../web/fuel.ts";

/** A new match in which faction 0 has this much fuel. Nobody stands on a deposit, so it loses 1 fuel per cycle. */
const withFuel = (fuel: number, robots = 3): GameState => {
  const s = newMatch({ cfg: RELEASE, chance: seeded(5), map: "basin" });
  s.factions[0].fuel = fuel;
  const first = s.robots.find((r) => r.owner === 0)!;
  for (let i = 3; i < robots; i++) s.robots.push({ ...first, id: 900 + i, type: "raider" });
  return s;
};

test("the fuel warning follows the forecast the player sees", () => {
  const s = withFuel(40), next = forecast(s, RELEASE, 0);
  assert.equal(next.fuel - next.upkeep, -1);
  assert.equal(fuelAlarm(s, RELEASE, 0), null);
  assert.equal(fuelAlarm(withFuel(4), RELEASE, 0), null);
  assert.deepEqual(fuelAlarm(withFuel(3), RELEASE, 0), { level: "low", text: "Low fuel: 3 cycles left" });
  assert.deepEqual(fuelAlarm(withFuel(1), RELEASE, 0), { level: "low", text: "Low fuel: 1 cycle left" });
  assert.deepEqual(fuelAlarm(withFuel(0), RELEASE, 0), { level: "out", text: "Out of fuel" });
});

test("a large fleet is warned earlier, and told when it cannot pay", () => {
  assert.deepEqual(fuelAlarm(withFuel(16, 8), RELEASE, 0), { level: "low", text: "Low fuel: 2 cycles left" });
  assert.deepEqual(fuelAlarm(withFuel(5, 8), RELEASE, 0), { level: "out", text: "Not enough fuel for upkeep" });
});

test("nobody is warned about a faction that is already out", () => {
  const s = withFuel(0);
  s.factions[0].alive = false;
  assert.equal(fuelAlarm(s, RELEASE, 0), null);
});
