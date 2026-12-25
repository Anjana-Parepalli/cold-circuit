import { MAP_NAMES } from "../../engine/maps.ts";
import { RELEASE, type RobotType } from "../../engine/config.ts";
import { STYLES } from "../../ai/policy.ts";
// Weight applied to each combat robot by buildValue(), same formulas, to see when a Bulwark can ever rank first.
for (const [name, st] of Object.entries(STYLES)) for (const intr of [false, true]) for (const want of [false, true]) for (const tech of [false, true]) {
  const lean = { mortar: tech ? (want ? 1.25 : 0.4) : -1, raider: want && tech ? 0.7 : 1, bulwark: 0.45 + (intr ? 0.4 * st.defence : 0) };
  if (lean.bulwark > lean.raider) console.log(name, "intruders", intr, "wants mortar", want, "has mortar tech", tech, lean);
}
console.log("fleet goals", Object.entries(STYLES).map(([n, s]) => n + " " + (s.harvesters + s.army)).join(", "));
