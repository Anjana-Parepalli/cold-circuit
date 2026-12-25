import type { Config } from "../engine/config.ts";
import { type PublicState, forecast } from "../engine/state.ts";

/** From this many cycles of fuel left, a player is warned. */
export const LOW_CYCLES = 3;
export interface FuelAlarm { level: "low" | "out"; text: string }

/** Whether a faction should worry about fuel: "out" when the next upkeep cannot be paid or the tank is empty, "low" shortly before that. */
export function fuelAlarm(s: PublicState, cfg: Config, f: number): FuelAlarm | null {
  const me = s.factions[f];
  if (!me.alive) return null;
  const next = forecast(s, cfg, f), net = next.fuel - next.upkeep;
  if (me.fuel === 0) return { level: "out", text: "Out of fuel" };
  if (me.fuel + net < 0) return { level: "out", text: "Not enough fuel for upkeep" };
  const left = net < 0 ? Math.floor(me.fuel / -net) : Infinity;
  if (left <= LOW_CYCLES) return { level: "low", text: `Low fuel: ${left} ${left === 1 ? "cycle" : "cycles"} left` };
  return me.fuel <= LOW_CYCLES ? { level: "low", text: "Low fuel" } : null;
}
