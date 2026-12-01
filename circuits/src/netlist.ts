// TAP-02 netlist builder for TapeOut circuits.
//
// Wire format (verified against X Layer mainnet, CPU #0 circuit #1):
//   NAND  = 0x00 a:u24 b:u24        (big-endian u24 signal ids)
//   LATCH = 0x01 d:u24
// Signals: 0 = const0, 1 = const1, inputs are 2..1+nIn, then each element
// appends one output signal. Outputs are the LAST nOut element signals.
// A NAND may only read earlier signals; a LATCH `d` may point forward.

export type Sig = number;

export const C0: Sig = 0;
export const C1: Sig = 1;

export interface Field {
  name: string;
  width: number;
}

type NandElem = { op: 'nand'; a: Sig; b: Sig; out: Sig };
type LatchElem = { op: 'latch'; d: Sig | null; out: Sig };
type Elem = NandElem | LatchElem;

export interface BuiltCircuit {
  netlist: Uint8Array;
  nIn: number;
  nOut: number;
  nState: number;
  nandCount: number;
  latchCount: number;
  inputs: Field[];
  outputs: Field[];
}

export class Builder {
  readonly nIn: number;
  readonly fields: Field[];
  readonly in: Record<string, Sig[]> = {};

  private elems: Elem[] = [];
  private nextSig: Sig;
  private cache = new Map<string, Sig>();
  // notOf.get(s) === x  means  s = NOT x
  private notOf = new Map<Sig, Sig>();
  private elemByOut = new Map<Sig, Elem>();
  private finished = false;

  constructor(fields: Field[]) {
    this.fields = fields;
    let next = 2;
    for (const f of fields) {
      if (f.width <= 0) throw new Error(`field ${f.name}: width must be > 0`);
      if (this.in[f.name]) throw new Error(`duplicate field ${f.name}`);
      const bits: Sig[] = [];
      for (let i = 0; i < f.width; i++) bits.push(next++);
      this.in[f.name] = bits;
    }
    this.nIn = next - 2;
    this.nextSig = next;
  }

  // ---------- primitive emission ----------

  private emitNand(a: Sig, b: Sig): Sig {
    this.assertOpen();
    this.assertExists(a);
    this.assertExists(b);
    const out = this.nextSig++;
    const e: NandElem = { op: 'nand', a, b, out };
    this.elems.push(e);
    this.elemByOut.set(out, e);
    return out;
  }

  /** Hash-consed, constant-folded NAND. */
  nand(a: Sig, b: Sig): Sig {
    if (a === C0 || b === C0) return C1;
    if (a === C1 && b === C1) return C0;
    if (a === C1) return this.not(b);
    if (b === C1) return this.not(a);
    if (a === b) return this.not(a);
    if (this.notOf.get(a) === b || this.notOf.get(b) === a) return C1; // x NAND !x = 1
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const key = `n${lo},${hi}`;
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;
    const out = this.emitNand(lo, hi);
    this.cache.set(key, out);
    return out;
  }

  not(a: Sig): Sig {
    if (a === C0) return C1;
    if (a === C1) return C0;
    const inner = this.notOf.get(a);
    if (inner !== undefined) return inner; // NOT NOT x = x
    const key = `n${a},${a}`;
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;
    const out = this.emitNand(a, a);
    this.cache.set(key, out);
    this.notOf.set(out, a);
    return out;
  }

  and(a: Sig, b: Sig): Sig {
    return this.not(this.nand(a, b));
  }

  or(a: Sig, b: Sig): Sig {
    return this.nand(this.not(a), this.not(b));
  }

  nor(a: Sig, b: Sig): Sig {
    return this.not(this.or(a, b));
  }

  xor(a: Sig, b: Sig): Sig {
    if (a === C0) return b;
    if (b === C0) return a;
    if (a === C1) return this.not(b);
    if (b === C1) return this.not(a);
    if (a === b) return C0;
    const t = this.nand(a, b);
    return this.nand(this.nand(a, t), this.nand(b, t));
  }

  /** sel ? whenOne : whenZero */
  mux(sel: Sig, whenZero: Sig, whenOne: Sig): Sig {
    if (sel === C0) return whenZero;
    if (sel === C1) return whenOne;
    if (whenZero === whenOne) return whenZero;
    return this.nand(this.nand(whenZero, this.not(sel)), this.nand(whenOne, sel));
  }

  andAll(xs: Sig[]): Sig {
    if (xs.length === 0) return C1;
    return this.reduceTree(xs, (a, b) => this.and(a, b));
  }

  orAll(xs: Sig[]): Sig {
    if (xs.length === 0) return C0;
    return this.reduceTree(xs, (a, b) => this.or(a, b));
  }

  private reduceTree(xs: Sig[], f: (a: Sig, b: Sig) => Sig): Sig {
    let layer = xs.slice();
    while (layer.length > 1) {
      const next: Sig[] = [];
      for (let i = 0; i < layer.length; i += 2) {
        next.push(i + 1 < layer.length ? f(layer[i], layer[i + 1]) : layer[i]);
      }
      layer = next;
    }
    return layer[0];
  }

  // ---------- sequential ----------

  /** Creates a LATCH element. Its output is the current state bit. Set its D later. */
  latch(): Sig {
    this.assertOpen();
    const out = this.nextSig++;
    const e: LatchElem = { op: 'latch', d: null, out };
    this.elems.push(e);
    this.elemByOut.set(out, e);
    return out;
  }

  setLatchD(q: Sig, d: Sig): void {
    const e = this.elemByOut.get(q);
    if (!e || e.op !== 'latch') throw new Error(`signal ${q} is not a latch`);
    if (e.d !== null) throw new Error(`latch ${q} already has D`);
    e.d = d;
  }

  // ---------- finishing ----------

  /**
   * Appends the output stage so that the outputs are the last nOut element
   * signals, in order. Each NAND-driven output is re-emitted (1 gate); any
   * other output (input, constant, latch) gets a NOT-NOT buffer (2 gates).
   */
  finish(outputs: { field: Field; bits: Sig[] }[]): BuiltCircuit {
    this.assertOpen();
    const outBits = outputs.flatMap((o) => {
      if (o.bits.length !== o.field.width) throw new Error(`output ${o.field.name}: width mismatch`);
      return o.bits;
    });
    if (outBits.length === 0) throw new Error('no outputs');

    // Phase 1: pre-inverters for outputs that are not NAND element outputs.
    const pre: (Sig | null)[] = outBits.map((s) => {
      const e = this.elemByOut.get(s);
      if (e && e.op === 'nand') return null;
      return this.emitNand(s, s);
    });
    // Phase 2: the contiguous output gates.
    outBits.forEach((s, i) => {
      const p = pre[i];
      if (p === null) {
        const e = this.elemByOut.get(s) as NandElem;
        this.emitNand(e.a, e.b);
      } else {
        this.emitNand(p, p);
      }
    });

    for (const e of this.elems) {
      if (e.op === 'latch' && e.d === null) throw new Error(`latch ${e.out} has no D`);
    }
    this.finished = true;

    const bytes: number[] = [];
    const u24 = (v: number) => {
      if (v < 0 || v > 0xffffff) throw new Error(`signal ${v} out of u24 range`);
      bytes.push((v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff);
    };
    let nandCount = 0;
    let latchCount = 0;
    for (const e of this.elems) {
      if (e.op === 'nand') {
        bytes.push(0x00);
        u24(e.a);
        u24(e.b);
        nandCount++;
      } else {
        bytes.push(0x01);
        u24(e.d as Sig);
        latchCount++;
      }
    }
    return {
      netlist: Uint8Array.from(bytes),
      nIn: this.nIn,
      nOut: outBits.length,
      nState: latchCount,
      nandCount,
      latchCount,
      inputs: this.fields,
      outputs: outputs.map((o) => o.field),
    };
  }

  private assertOpen() {
    if (this.finished) throw new Error('builder already finished');
  }

  private assertExists(s: Sig) {
    if (!Number.isInteger(s) || s < 0 || s >= this.nextSig) throw new Error(`unknown signal ${s}`);
  }
}
