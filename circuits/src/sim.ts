// Independent TAP-02 simulator (NAND + LATCH; REF unsupported).
// Mirrors TapeOut's eval/step semantics:
//  - inputs/outputs/state are bit-packed LSB-first per byte; missing bytes read 0
//  - each LATCH outputs its CURRENT state bit; outputs are computed; then every
//    LATCH samples its D into newState
//  - outputs are the last nOut element signals

export type Decoded = {
  nIn: number;
  ops: Uint8Array; // 0 = nand, 1 = latch
  a: Uint32Array; // nand a / latch d
  b: Uint32Array; // nand b
  nState: number;
};

/** Parses variable-length records (NAND = 7 bytes, LATCH = 4 bytes). */
export function decode(netlist: Uint8Array, nIn: number): Decoded {
  const ops: number[] = [];
  const a: number[] = [];
  const b: number[] = [];
  let i = 0;
  let nState = 0;
  const u24 = (p: number) => (netlist[p] << 16) | (netlist[p + 1] << 8) | netlist[p + 2];
  while (i < netlist.length) {
    const op = netlist[i];
    if (op === 0x00) {
      if (i + 7 > netlist.length) throw new Error('truncated NAND');
      ops.push(0);
      a.push(u24(i + 1));
      b.push(u24(i + 4));
      i += 7;
    } else if (op === 0x01) {
      if (i + 4 > netlist.length) throw new Error('truncated LATCH');
      ops.push(1);
      a.push(u24(i + 1));
      b.push(0);
      nState++;
      i += 4;
    } else {
      throw new Error(`unsupported op 0x${op.toString(16)} at byte ${i}`);
    }
  }
  // Validate references like the contract does.
  const total = 2 + nIn + ops.length;
  for (let k = 0; k < ops.length; k++) {
    const self = 2 + nIn + k;
    if (ops[k] === 0) {
      if (a[k] >= self || b[k] >= self) throw new Error(`NAND: future signal at element ${k}`);
    } else if (a[k] >= total) {
      throw new Error(`LATCH d out of range at element ${k}`);
    }
  }
  return { nIn, ops: Uint8Array.from(ops), a: Uint32Array.from(a), b: Uint32Array.from(b), nState };
}

export function getBit(bytes: Uint8Array, i: number): number {
  const byte = i >> 3;
  return byte < bytes.length ? (bytes[byte] >> (i & 7)) & 1 : 0;
}

export function packBits(bits: number[]): Uint8Array {
  const out = new Uint8Array(Math.ceil(bits.length / 8));
  bits.forEach((v, i) => {
    if (v) out[i >> 3] |= 1 << (i & 7);
  });
  return out;
}

export function step(
  d: Decoded,
  nOut: number,
  state: Uint8Array,
  inputs: Uint8Array,
): { newState: Uint8Array; outputs: Uint8Array } {
  const n = 2 + d.nIn + d.ops.length;
  const sig = new Uint8Array(n);
  sig[0] = 0;
  sig[1] = 1;
  for (let i = 0; i < d.nIn; i++) sig[2 + i] = getBit(inputs, i);
  let latchIdx = 0;
  const latchPos: number[] = [];
  for (let k = 0; k < d.ops.length; k++) {
    const s = 2 + d.nIn + k;
    if (d.ops[k] === 0) {
      sig[s] = sig[d.a[k]] & sig[d.b[k]] ? 0 : 1;
    } else {
      sig[s] = getBit(state, latchIdx++);
      latchPos.push(k);
    }
  }
  const elemCount = d.ops.length;
  if (nOut > elemCount) throw new Error('too few signals for outputs');
  const outBits: number[] = [];
  for (let j = 0; j < nOut; j++) outBits.push(sig[2 + d.nIn + elemCount - nOut + j]);
  const newBits = latchPos.map((k) => sig[d.a[k]]);
  return { newState: packBits(newBits), outputs: packBits(outBits) };
}

export function evaluate(d: Decoded, nOut: number, inputs: Uint8Array): Uint8Array {
  if (d.nState > 0) throw new Error('has latch: use step');
  return step(d, nOut, new Uint8Array(0), inputs).outputs;
}
