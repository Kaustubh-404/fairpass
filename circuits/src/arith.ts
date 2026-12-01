// Unsigned bit-vector arithmetic on a Builder. Vectors are LSB-first.
import { Builder, C0, C1, type Sig } from './netlist.ts';

export type Vec = Sig[];

export function zext(v: Vec, width: number): Vec {
  if (v.length > width) throw new Error(`zext: ${v.length} > ${width}`);
  return v.concat(new Array(width - v.length).fill(C0));
}

/** Logical shift right by a constant. */
export function shr(v: Vec, k: number): Vec {
  return zext(v.slice(k), v.length);
}

/** a + b, result width = max(width)+1 (no overflow). */
export function add(b: Builder, x: Vec, y: Vec): Vec {
  const w = Math.max(x.length, y.length);
  const a = zext(x, w);
  const c = zext(y, w);
  const out: Vec = [];
  let carry: Sig = C0;
  for (let i = 0; i < w; i++) {
    const [s, co] = fullAdder(b, a[i], c[i], carry);
    out.push(s);
    carry = co;
  }
  out.push(carry);
  return out;
}

/** 9-NAND full adder; constant folding in the Builder shrinks it when inputs are constant. */
export function fullAdder(b: Builder, x: Sig, y: Sig, cin: Sig): [Sig, Sig] {
  const t1 = b.nand(x, y);
  const t2 = b.nand(x, t1);
  const t3 = b.nand(y, t1);
  const s1 = b.nand(t2, t3); // x xor y
  const t4 = b.nand(s1, cin);
  const t5 = b.nand(s1, t4);
  const t6 = b.nand(cin, t4);
  const sum = b.nand(t5, t6);
  const cout = b.nand(t1, t4);
  return [sum, cout];
}

/**
 * x >= y (unsigned). Carry-out of x + ~y + 1, computed with a carry-only chain:
 * c' = maj(x_i, ~y_i, c) = NAND( NAND(x_i, ~y_i), NAND(c, NAND(~x_i, y_i)) ).
 */
export function ge(b: Builder, x: Vec, y: Vec): Sig {
  const w = Math.max(x.length, y.length);
  const a = zext(x, w);
  const c = zext(y, w);
  let carry: Sig = C1;
  for (let i = 0; i < w; i++) {
    const n1 = b.nand(a[i], b.not(c[i]));
    const n2 = b.nand(b.not(a[i]), c[i]);
    const n3 = b.nand(carry, n2);
    carry = b.nand(n1, n3);
  }
  return carry;
}

export function le(b: Builder, x: Vec, y: Vec): Sig {
  return ge(b, y, x);
}

export function isZero(b: Builder, v: Vec): Sig {
  return b.not(b.orAll(v));
}

export function nonZero(b: Builder, v: Vec): Sig {
  return b.orAll(v);
}

/** One-hot decode of a small code: line[k] = (v == k). */
export function decode(b: Builder, v: Vec): Sig[] {
  const lines: Sig[] = [];
  for (let k = 0; k < 1 << v.length; k++) {
    const terms = v.map((bit, i) => (((k >> i) & 1) === 1 ? bit : b.not(bit)));
    lines.push(b.andAll(terms));
  }
  return lines;
}

/**
 * Select one of several vectors by one-hot select lines (OR of ANDs).
 * Lines not listed contribute zero.
 */
export function selectOneHot(b: Builder, options: { sel: Sig; value: Vec }[], width: number): Vec {
  const out: Vec = [];
  for (let j = 0; j < width; j++) {
    const terms = options.map((o) => b.and(o.sel, j < o.value.length ? o.value[j] : C0));
    out.push(b.orAll(terms));
  }
  return out;
}
