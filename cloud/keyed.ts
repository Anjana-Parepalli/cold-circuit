import { createHmac } from "node:crypto";
import type { Chance } from "../engine/rng.ts";

/**
 * Randomness for matches run by the server. Every number comes from HMAC-SHA-256 of a secret 256-bit key and a message that
 * names the domain, the labels and a block counter. Knowing any of the numbers says nothing about the others without the key.
 * JSON keeps the message unambiguous: ("ai", 1, 23) and ("ai", 12, 3) can never collide.
 */
export function keyed(key: Uint8Array): Chance {
  if (key.length !== 32) throw new Error("A match key has 32 bytes");
  const rand: Chance["rand"] = (...labels) => {
    let block = Buffer.alloc(0), at = 0, n = 0;
    return () => {
      if (at === block.length) {
        block = createHmac("sha256", key).update(JSON.stringify(["cold-circuit/1", labels, n++])).digest();
        at = 0;
      }
      at += 4;
      return block.readUInt32BE(at - 4) / 4294967296;
    };
  };
  return { rand, weather: (round) => rand("weather", round)() };
}
