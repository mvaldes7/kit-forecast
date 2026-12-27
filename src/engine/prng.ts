/**
 * Deterministic seeded random draw keyed by (seed, iteration, entityId, event).
 * Never uses Math.random(). Changing one loss probability does not reshuffle
 * unrelated entity/event outcomes for the same seed.
 */
function fnv1a32(str: string, initial: number): number {
  let hash = initial >>> 0;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

function splitMix32(x: number): number {
  let z = (x + 0x9e3779b9) >>> 0;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
  return (z ^ (z >>> 16)) >>> 0;
}

/**
 * Returns a deterministic float in [0, 1) for a specific (seed, iteration, entityId, event).
 */
export function hashDraw(
  seed: number,
  iteration: number,
  entityId: string,
  event: string
): number {
  let h = (0x811c9dc5 ^ (seed >>> 0)) >>> 0;
  h = Math.imul(h ^ (iteration >>> 0), 0x01000193) >>> 0;
  h = fnv1a32(entityId, h);
  h = fnv1a32("|" + event, h);
  const mixed = splitMix32(h);
  return mixed / 4294967296;
}
