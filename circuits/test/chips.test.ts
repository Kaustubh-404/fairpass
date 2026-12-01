import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHIPS, doorChip, escrowChip, resaleChip, saleChip } from '../src/chips/index.ts';
import type { ChipDef } from '../src/chips/types.ts';
import { decode, evaluate, step } from '../src/sim.ts';
import { packFields, unpackFields, type Values } from '../src/layout.ts';
import { near, rng, uniform } from './gen.ts';

const N = Number(process.env.FUZZ_N ?? 20000);

function check(chip: ChipDef, vectors: Values[]) {
  const c = chip.build();
  const d = decode(c.netlist, c.nIn);
  for (const v of vectors) {
    const got = unpackFields(c.outputs, evaluate(d, c.nOut, packFields(c.inputs, v)));
    const want = chip.reference(v).outputs;
    assert.deepEqual(got, want, `${chip.key} mismatch for ${JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x))}`);
  }
}

test('every chip builds within its declared interface', () => {
  for (const chip of CHIPS) {
    const c = chip.build();
    assert.equal(c.nIn, chip.inputs.reduce((s, f) => s + f.width, 0), chip.key);
    assert.ok(c.nIn <= 256, `${chip.key}: inputs must fit one uint256 (${c.nIn})`);
    assert.equal(c.nOut, chip.outputs.reduce((s, f) => s + f.width, 0), chip.key);
    assert.equal(c.nState, chip.stateBits, chip.key);
    // Deterministic: building twice yields identical bytes.
    assert.deepEqual(chip.build().netlist, c.netlist, `${chip.key} is not deterministic`);
  }
});

test('SaleChip matches its reference', () => {
  const r = rng(1);
  const vs: Values[] = [];
  for (let k = 0; k < N; k++) {
    const now = r.big(32);
    const cap = r.int(3) === 0 ? r.big(32) : BigInt(r.int(5000));
    const sold = near(r, cap, 32);
    const limit = r.int(4) === 0 ? 0n : BigInt(r.int(10));
    const bought = near(r, limit, 8);
    vs.push({
      now,
      saleStart: near(r, now, 32),
      saleEnd: near(r, now, 32),
      sold,
      capacity: cap,
      qty: r.pick([0n, 1n, 2n, 3n, BigInt(r.int(256))]),
      walletBought: bought,
      walletLimit: limit,
      cancelled: r.int(8) === 0 ? 1n : 0n,
    });
  }
  for (let k = 0; k < 2000; k++) vs.push(uniform(r, saleChip.inputs));
  check(saleChip, vs);
});

test('ResaleChip matches its reference', () => {
  const r = rng(2);
  const vs: Values[] = [];
  for (let k = 0; k < N; k++) {
    const face = r.int(3) === 0 ? r.big(32) : BigInt(r.int(100000));
    const capCode = BigInt(r.int(8));
    const shift = [99, 99, 4, 3, 2, 1, 0, 99][Number(capCode)];
    const max = shift === 99 ? face : face + (face >> BigInt(shift));
    const now = r.big(32);
    vs.push({
      price: near(r, max, 32),
      face,
      capCode,
      isGift: r.int(5) === 0 ? 1n : 0n,
      giftsAllowed: BigInt(r.int(2)),
      now,
      resaleDeadline: near(r, now, 32),
      used: r.int(8) === 0 ? 1n : 0n,
      cancelled: r.int(8) === 0 ? 1n : 0n,
    });
  }
  for (let k = 0; k < 2000; k++) vs.push(uniform(r, resaleChip.inputs));
  check(resaleChip, vs);
});

test('EscrowChip matches its reference', () => {
  const r = rng(3);
  const vs: Values[] = [];
  for (let k = 0; k < N; k++) {
    const now = r.big(32);
    const hold = r.int(3) === 0 ? r.big(24) : BigInt(r.int(200000));
    const sold = BigInt(r.int(10000));
    const attendCode = BigInt(r.int(8));
    const shift = [99, 0, 1, 2, 3, 4, 99, 99][Number(attendCode)];
    const req = shift === 99 ? 0n : sold >> BigInt(shift);
    const threshold = BigInt(r.int(30));
    vs.push({
      now,
      eventEnd: near(r, now - hold, 32),
      holdSecs: hold,
      sold,
      checkedIn: near(r, req, 32),
      attendCode,
      cancelled: r.int(6) === 0 ? 1n : 0n,
      delayDays: near(r, threshold, 16),
      thresholdDays: threshold,
      refundWindowEnd: near(r, now, 32),
      voluntaryDeadline: r.int(2) === 0 ? 0n : near(r, now, 32),
      used: r.int(5) === 0 ? 1n : 0n,
    });
  }
  for (let k = 0; k < 2000; k++) vs.push(uniform(r, escrowChip.inputs));
  check(escrowChip, vs);
});

test('DoorChip admits each ticket exactly once inside the door window', () => {
  const r = rng(4);
  const c = doorChip.build();
  const d = decode(c.netlist, c.nIn);
  for (let k = 0; k < N; k++) {
    const now = r.big(32);
    const v: Values = {
      scan: r.int(6) === 0 ? 0n : 1n,
      now,
      doorsOpen: near(r, now, 32),
      doorsClose: near(r, now, 32),
      cancelled: r.int(8) === 0 ? 1n : 0n,
    };
    const used = BigInt(r.int(2));
    const res = step(d, c.nOut, Uint8Array.of(Number(used)), packFields(c.inputs, v));
    const want = doorChip.reference(v, { used });
    assert.deepEqual(unpackFields(c.outputs, res.outputs), want.outputs);
    assert.equal(BigInt(res.newState[0] & 1), want.nextState!.used);
  }
  // A full lifecycle: first scan admits, every later scan is refused.
  const ok: Values = { scan: 1n, now: 100n, doorsOpen: 50n, doorsClose: 200n, cancelled: 0n };
  let state = new Uint8Array(0);
  const first = step(d, c.nOut, state, packFields(c.inputs, ok));
  assert.equal(first.outputs[0] & 1, 1);
  state = first.newState;
  for (let k = 0; k < 3; k++) {
    const again = step(d, c.nOut, state, packFields(c.inputs, ok));
    assert.equal(again.outputs[0] & 1, 0);
    assert.equal(again.newState[0] & 1, 1);
    state = again.newState;
  }
});

test('gate budget stays affordable onchain', () => {
  for (const chip of CHIPS) {
    const c = chip.build();
    // eval/step gas ≈ 50k + 2.5k × gates; keep every chip under ~10M gas.
    assert.ok(c.nandCount + c.latchCount < 4000, `${chip.key} has ${c.nandCount} gates`);
  }
});
