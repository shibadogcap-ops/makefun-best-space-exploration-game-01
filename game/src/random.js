// STARLIGHT DRIFT — seeded randomness.
// mulberry32: tiny, fast, deterministic. Every generated system/hazard layout
// comes from a seed so a run's galaxy is stable.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A seeded RNG with convenience helpers bound to one stream. */
export function makeRng(seed) {
  const next = mulberry32(seed);
  return {
    /** float in [0, 1) */
    next,
    /** float in [min, max) */
    range(min, max) {
      return min + next() * (max - min);
    },
    /** int in [min, max] inclusive */
    int(min, max) {
      return Math.floor(min + next() * (max - min + 1));
    },
    /** true with probability p */
    chance(p) {
      return next() < p;
    },
    /** uniform pick from a non-empty array */
    pick(arr) {
      return arr[Math.floor(next() * arr.length)];
    },
    /** in-place Fisher-Yates shuffle, returns the same array */
    shuffle(arr) {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        const tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
      }
      return arr;
    },
    /** gaussian-ish value in [-1, 1] (sum of two uniforms) */
    centered() {
      return next() + next() - 1;
    },
  };
}
