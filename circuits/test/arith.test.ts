import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Builder } from '../src/netlist.ts';
import { add, decode as dec, ge, isZero, selectOneHot, shr } from '../src/arith.ts';
import { decode, evaluate } from '../src/sim.ts';
import { packFields, unpackFields } from '../src/layout.ts';

const W = 4;
const fields = [
  { name: 'x', width: W },
  { name: 'y', width: W },
];

function exhaustive(build: (b: Builder) => { name: string; bits: number[] }[], check: (x: bigint, y: bigint, o: Record<string, bigint>) => void) {
  const b = new Builder(fields);
  const outs = build(b);
  const c = b.finish(outs.map((o) => ({ field: { name: o.name, width: o.bits.length }, bits: o.bits })));
  const d = decode(c.netlist, c.nIn);
  for (let x = 0n; x < 1n << BigInt(W); x++) {
    for (let y = 0n; y < 1n << BigInt(W); y++) {
      const out = evaluate(d, c.nOut, packFields(fields, { x, y }));
      check(x, y, unpackFields(c.outputs, out));
    }
  }
}

test('add is exact for all 4-bit pairs', () => {
  exhaustive(
    (b) => [{ name: 's', bits: add(b, b.in.x, b.in.y) }],
    (x, y, o) => assert.equal(o.s, x + y),
  );
});

test('ge is exact for all 4-bit pairs', () => {
  exhaustive(
    (b) => [
      { name: 'ge', bits: [ge(b, b.in.x, b.in.y)] },
      { name: 'le', bits: [ge(b, b.in.y, b.in.x)] },
    ],
    (x, y, o) => {
      assert.equal(o.ge, x >= y ? 1n : 0n, `ge ${x} ${y}`);
      assert.equal(o.le, x <= y ? 1n : 0n, `le ${x} ${y}`);
    },
  );
});

test('isZero, decode, shr and selectOneHot', () => {
  exhaustive(
    (b) => [
      { name: 'z', bits: [isZero(b, b.in.x)] },
      { name: 'line', bits: dec(b, b.in.y.slice(0, 2)) },
      { name: 'sh', bits: shr(b.in.x, 1) },
      {
        name: 'sel',
        bits: selectOneHot(
          b,
          [
            { sel: b.in.y[0], value: b.in.x },
            { sel: b.in.y[1], value: shr(b.in.x, 2) },
          ],
          W,
        ),
      },
    ],
    (x, y, o) => {
      assert.equal(o.z, x === 0n ? 1n : 0n);
      assert.equal(o.line, 1n << (y & 3n));
      assert.equal(o.sh, x >> 1n);
      const expectSel = ((y & 1n) === 1n ? x : 0n) | ((y & 2n) === 2n ? x >> 2n : 0n);
      assert.equal(o.sel, expectSel);
    },
  );
});

test('outputs that are inputs or constants are buffered correctly', () => {
  const b = new Builder(fields);
  const c = b.finish([
    { field: { name: 'xcopy', width: W }, bits: b.in.x },
    { field: { name: 'k', width: 2 }, bits: [0, 1] },
  ]);
  const d = decode(c.netlist, c.nIn);
  const o = unpackFields(c.outputs, evaluate(d, c.nOut, packFields(fields, { x: 9, y: 0 })));
  assert.equal(o.xcopy, 9n);
  assert.equal(o.k, 2n);
});
