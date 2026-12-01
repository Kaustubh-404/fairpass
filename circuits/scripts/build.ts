// Builds every chip and writes:
//   out/<key>.json           netlist, interface, gate counts, keccak256 fingerprint
//   out/vectors/<key>.json   test vectors (packed inputs → expected outputs) for Solidity/fork tests
//   out/chips.json           index used by the app and deploy scripts
import { mkdirSync, writeFileSync } from 'node:fs';
import { keccak_256 } from '@noble/hashes/sha3';
import { CHIPS } from '../src/chips/index.ts';
import { decode, evaluate, step } from '../src/sim.ts';
import { packFields, toHex, type Values } from '../src/layout.ts';
import { near, rng } from '../test/gen.ts';

const outDir = new URL('../out/', import.meta.url);
mkdirSync(new URL('vectors/', outDir), { recursive: true });

const index: Record<string, unknown> = {};
for (const chip of CHIPS) {
  const c = chip.build();
  const d = decode(c.netlist, c.nIn);
  const netlistHex = toHex(c.netlist);
  const hash = toHex(keccak_256(c.netlist));
  const gates = c.nandCount + c.latchCount;
  const artifact = {
    key: chip.key,
    title: chip.title,
    summary: chip.summary,
    nIn: c.nIn,
    nOut: c.nOut,
    nState: c.nState,
    nand: c.nandCount,
    latch: c.latchCount,
    gates,
    estEvalGas: 50_000 + 2_500 * gates,
    inputs: chip.inputs,
    outputs: chip.outputs,
    netlist: netlistHex,
    netlistHash: hash,
  };
  writeFileSync(new URL(`${chip.key}.json`, outDir), JSON.stringify(artifact, null, 2));

  // Vectors: boundary-biased random values, with outputs from the simulator.
  const r = rng(0xfa1 + chip.key.length);
  const vectors: { values: number[]; inputs: string; state: string; outputs: string; newState: string }[] = [];
  for (let k = 0; k < 48; k++) {
    const v: Values = {};
    const pivot = r.big(31);
    for (const f of chip.inputs) v[f.name] = f.width >= 16 ? near(r, pivot, f.width) : r.big(f.width);
    const packed = packFields(chip.inputs, v);
    const values = chip.inputs.map((f) => Number(v[f.name]));
    if (c.nState > 0) {
      const state = Uint8Array.of(r.int(2));
      const res = step(d, c.nOut, state, packed);
      vectors.push({ values, inputs: toHex(packed), state: toHex(state), outputs: toHex(res.outputs), newState: toHex(res.newState) });
    } else {
      vectors.push({ values, inputs: toHex(packed), state: '0x', outputs: toHex(evaluate(d, c.nOut, packed)), newState: '0x' });
    }
  }
  writeFileSync(new URL(`vectors/${chip.key}.json`, outDir), JSON.stringify({ key: chip.key, vectors }, null, 2));

  index[chip.key] = { title: chip.title, nIn: c.nIn, nOut: c.nOut, nState: c.nState, gates, netlistHash: hash };
  console.log(
    `${chip.key.padEnd(7)} nIn=${String(c.nIn).padStart(3)} nOut=${c.nOut} nState=${c.nState} ` +
      `gates=${String(gates).padStart(5)} (~${((50_000 + 2_500 * gates) / 1e6).toFixed(2)}M gas/eval) bytes=${c.netlist.length} ${hash}`,
  );
}
writeFileSync(new URL('chips.json', outDir), JSON.stringify(index, null, 2));
