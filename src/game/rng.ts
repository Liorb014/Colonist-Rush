export type Rng = () => number;

const POSITION = Symbol('rng position');

/** Small seeded PRNG (mulberry32) so games and tests are reproducible. */
export function makeRng(seed: number): Rng {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return Object.assign(next, { [POSITION]: () => a });
}

/** How far a generator from `makeRng` has got: `makeRng(rngPosition(r))` carries on with the same numbers. */
export function rngPosition(rng: Rng): number | null {
  return (rng as Rng & { [POSITION]?: () => number })[POSITION]?.() ?? null;
}

export function randInt(rng: Rng, n: number): number {
  return Math.floor(rng() * n);
}

export function shuffle<T>(arr: T[], rng: Rng): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randInt(rng, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function pick<T>(arr: readonly T[], rng: Rng): T {
  return arr[randInt(rng, arr.length)];
}
