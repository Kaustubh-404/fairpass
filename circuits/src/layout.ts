// Packs named field values into TapeOut's LSB-first input bytes, in field order.
// The same layout is mirrored in contracts/src/RuleChips.sol (one uint256 accumulator).
import type { Field } from './netlist.ts';
import { getBit } from './sim.ts';

export type Values = Record<string, bigint | number | boolean>;

export function totalWidth(fields: Field[]): number {
  return fields.reduce((s, f) => s + f.width, 0);
}

export function packFields(fields: Field[], values: Values): Uint8Array {
  const width = totalWidth(fields);
  let acc = 0n;
  let off = 0n;
  for (const f of fields) {
    const raw = values[f.name];
    if (raw === undefined) throw new Error(`missing value for ${f.name}`);
    const v = typeof raw === 'boolean' ? (raw ? 1n : 0n) : BigInt(raw);
    if (v < 0n || v >= 1n << BigInt(f.width)) throw new Error(`${f.name}=${v} does not fit in ${f.width} bits`);
    acc |= v << off;
    off += BigInt(f.width);
  }
  const out = new Uint8Array(Math.ceil(width / 8));
  for (let i = 0; i < out.length; i++) out[i] = Number((acc >> BigInt(8 * i)) & 0xffn);
  return out;
}

export function unpackFields(fields: Field[], bytes: Uint8Array): Record<string, bigint> {
  const res: Record<string, bigint> = {};
  let off = 0;
  for (const f of fields) {
    let v = 0n;
    for (let i = 0; i < f.width; i++) if (getBit(bytes, off + i)) v |= 1n << BigInt(i);
    res[f.name] = v;
    off += f.width;
  }
  return res;
}

export function toHex(bytes: Uint8Array): `0x${string}` {
  return `0x${Buffer.from(bytes).toString('hex')}`;
}

export function fromHex(hex: string): Uint8Array {
  return Uint8Array.from(Buffer.from(hex.replace(/^0x/, ''), 'hex'));
}
