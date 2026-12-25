/** Seeded randomness. Every stream is a 32-bit word, so random state is trivially serialisable. */
export function nextWord(word: number): number {
  return (word + 0x6d2b79f5) >>> 0;
}

/** Uniform value in [0, 1) for a word (mulberry32 output function). */
export function unit(word: number): number {
  let t = word;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Derives an independent stream from a seed and labels, so one consumer never shifts another. */
export function stream(seed: number, ...labels: (string | number)[]): number {
  let h = (seed >>> 0) ^ 0x9e3779b9;
  for (const ch of labels.join("|")) {
    h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193);
    h = (h ^ (h >>> 15)) >>> 0;
  }
  return Math.imul(h ^ (h >>> 13), 0x5bd1e995) >>> 0;
}

export type Rand = () => number;

export function randFrom(word: number): Rand {
  let w = word;
  return () => { w = nextWord(w); return unit(w); };
}

/**
 * Where a match's randomness comes from. Every set of labels names its own stream, so no consumer shifts another.
 * Seeded matches use `seeded`; matches run by the server use a secret key (cloud/keyed.ts).
 */
export interface Chance {
  rand(...labels: (string | number)[]): Rand;
  /** The single draw that decides the weather of a round, from round 2 on. */
  weather(round: number): number;
}

/** Repeatable and not secret: anyone holding the seed can compute everything. Used locally, in tests and in experiments. */
export const seeded = (seed: number): Chance => ({
  rand: (...labels) => randFrom(stream(seed, ...labels)),
  // Step round - 1 of the "events" stream, exactly as every experiment since X1 drew it.
  weather: (round) => unit((stream(seed, "events") + Math.imul(round - 1, 0x6d2b79f5)) >>> 0),
});

export function shuffle<T>(items: readonly T[], rand: Rand): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
