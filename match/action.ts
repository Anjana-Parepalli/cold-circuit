import { ROBOT_TYPES, TECH_IDS } from "../engine/config.ts";
import type { Action } from "../engine/state.ts";

const id = (v: unknown) => Number.isInteger(v) && (v as number) > 0 && (v as number) < 1e6;
const tile = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) < 1e4;
const robot = (v: unknown) => ROBOT_TYPES.includes(v as never);
const tech = (v: unknown) => TECH_IDS.includes(v as never);

/** The exact fields of every action, in their canonical order. */
const SHAPES: Record<Action["t"], [string, (v: unknown) => boolean][]> = {
  move: [["unit", id], ["to", tile]],
  attack: [["unit", id], ["target", tile]],
  boost: [["unit", id]],
  build: [["site", id], ["robot", robot]],
  construct: [["unit", id], ["at", tile]],
  dismantle: [["site", id]],
  recycle: [["unit", id]],
  research: [["tech", tech]],
  pass: [],
};

/**
 * Checks an untrusted action and rebuilds it from its known fields, so equal actions are always equal text and nothing
 * else can be stored. Returns the reason when it is refused. Whether the action is legal is for the rules to say.
 */
export function parseAction(input: unknown): Action | string {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return "Bad action";
  const given = input as Record<string, unknown>, t = given.t;
  if (typeof t !== "string" || !Object.hasOwn(SHAPES, t)) return "Unknown action";
  const shape = SHAPES[t as Action["t"]], out: Record<string, unknown> = { t };
  if (Object.keys(given).length !== shape.length + 1) return `Wrong fields for ${t}`;
  for (const [name, ok] of shape) {
    if (!Object.hasOwn(given, name)) return `Wrong fields for ${t}`;
    if (!ok(given[name])) return `Bad ${name} for ${t}`;
    out[name] = given[name];
  }
  return out as Action;
}

export const sameAction = (a: Action, b: Action): boolean => JSON.stringify(a) === JSON.stringify(b);
