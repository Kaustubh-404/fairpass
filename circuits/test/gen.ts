// Deterministic, boundary-biased value generators for chip tests.
import type { Field } from '../src/netlist.ts';
import type { Values } from '../src/layout.ts';

export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  const next = () => {
    // xorshift32
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s;
  };
  const big = (bits: number): bigint => {
    let v = 0n;
    for (let i = 0; i < bits; i += 32) v = (v << 32n) | BigInt(next());
    return v & ((1n << BigInt(bits)) - 1n);
  };
  return {
    u32: next,
    int: (n: number) => next() % n,
    big,
    pick<T>(xs: T[]): T {
      return xs[next() % xs.length];
    },
  };
}

type R = ReturnType<typeof rng>;

const mask = (w: number) => (1n << BigInt(w)) - 1n;
const clamp = (v: bigint, w: number) => (v < 0n ? 0n : v > mask(w) ? mask(w) : v);

/** A value near `pivot`: equal, ±1, ±small, or uniform random. */
export function near(r: R, pivot: bigint, width: number): bigint {
  switch (r.int(7)) {
    case 0:
      return clamp(pivot, width);
    case 1:
      return clamp(pivot + 1n, width);
    case 2:
      return clamp(pivot - 1n, width);
    case 3:
      return clamp(pivot + BigInt(r.int(1000)), width);
    case 4:
      return clamp(pivot - BigInt(r.int(1000)), width);
    case 5:
      return r.pick([0n, 1n, mask(width), mask(width) - 1n]);
    default:
      return r.big(width);
  }
}

/** Uniform random values for every field. */
export function uniform(r: R, fields: Field[]): Values {
  const v: Values = {};
  for (const f of fields) v[f.name] = r.big(f.width);
  return v;
}
