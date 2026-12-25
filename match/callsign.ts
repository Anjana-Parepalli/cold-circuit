/** Players choose a generated callsign, so the leaderboard never stores free text or personal data. */
export const FIRST = ["Amber", "Arctic", "Ashen", "Boreal", "Brass", "Cinder", "Cobalt", "Copper", "Drift", "Ember", "Feral", "Flint", "Frost", "Glacial", "Hollow", "Iron", "Lunar", "North", "Pale", "Polar", "Quiet", "Rime", "Rust", "Silent", "Slate", "Solar", "Steel", "Storm", "Tundra", "Umber", "Velvet", "Winter"] as const;
export const SECOND = ["Anvil", "Badger", "Beacon", "Bison", "Comet", "Condor", "Crane", "Falcon", "Ferret", "Fox", "Gannet", "Harrier", "Heron", "Ibex", "Kestrel", "Lantern", "Lynx", "Magpie", "Marten", "Moth", "Orca", "Osprey", "Otter", "Owl", "Piston", "Raven", "Rook", "Sable", "Sparrow", "Walrus", "Wolf", "Wren"] as const;

export type Callsign = [number, number];
export const callsignText = ([a, b]: Callsign): string => `${FIRST[a]} ${SECOND[b]}`;
export const isCallsign = (v: unknown): v is Callsign =>
  Array.isArray(v) && v.length === 2 && Number.isInteger(v[0]) && Number.isInteger(v[1]) && v[0] >= 0 && v[0] < FIRST.length && v[1] >= 0 && v[1] < SECOND.length;
