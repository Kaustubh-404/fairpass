// ResaleChip: may this ticket change hands (resale or gift)?
//
// capCode → maximum resale price:
//   0 resale disabled      4 face + 25%     (face + face>>2)
//   1 face value only      5 face + 50%     (face + face>>1)
//   2 face + 6.25%         6 face + 100%    (face + face)
//   3 face + 12.5%         7 resale disabled
// Powers of two keep the chip small (no multiplier) and every cap is exact.
//
// allow = !used & !cancelled & now <= resaleDeadline
//       & ( isGift ? giftsAllowed : (capCode in 1..6 & 0 < price <= max(face, capCode)) )
import { Builder } from '../netlist.ts';
import { add, decode, ge, nonZero, selectOneHot, shr } from '../arith.ts';
import { big, type ChipDef } from './types.ts';

const inputs = [
  { name: 'price', width: 32 },
  { name: 'face', width: 32 },
  { name: 'capCode', width: 3 },
  { name: 'isGift', width: 1 },
  { name: 'giftsAllowed', width: 1 },
  { name: 'now', width: 32 },
  { name: 'resaleDeadline', width: 32 },
  { name: 'used', width: 1 },
  { name: 'cancelled', width: 1 },
];
const outputs = [{ name: 'allow', width: 1 }];

/** Shift amount per cap code; null = no markup (face only); undefined = disabled. */
export const CAP_SHIFT: Record<number, number | null | undefined> = {
  0: undefined,
  1: null,
  2: 4,
  3: 3,
  4: 2,
  5: 1,
  6: 0,
  7: undefined,
};

export function maxResalePrice(face: bigint, capCode: number): bigint | null {
  const s = CAP_SHIFT[capCode];
  if (s === undefined) return null;
  if (s === null) return face;
  return face + (face >> BigInt(s));
}

export const resaleChip: ChipDef = {
  key: 'resale',
  title: 'FairPass Resale Rules v1',
  summary:
    'Resale is capped at the price the organizer locked in. Used tickets, cancelled events and resales after the deadline are always refused.',
  inputs,
  outputs,
  stateBits: 0,
  build() {
    const b = new Builder(inputs);
    const i = b.in;
    const line = decode(b, i.capCode);
    const options = [2, 3, 4, 5, 6].map((code) => ({
      sel: line[code],
      value: shr(i.face, CAP_SHIFT[code] as number),
    }));
    const markup = selectOneHot(b, options, 32);
    const maxPrice = add(b, i.face, markup); // 33 bits
    const enabled = b.orAll([1, 2, 3, 4, 5, 6].map((c) => line[c]));
    const priceOk = b.and(nonZero(b, i.price), ge(b, maxPrice, i.price));
    const resaleOk = b.and(enabled, priceOk);
    const transferOk = b.mux(i.isGift[0], resaleOk, i.giftsAllowed[0]);
    const allow = b.andAll([
      b.not(i.used[0]),
      b.not(i.cancelled[0]),
      ge(b, i.resaleDeadline, i.now),
      transferOk,
    ]);
    return b.finish([{ field: outputs[0], bits: [allow] }]);
  },
  reference(v) {
    const max = maxResalePrice(big(v.face), Number(big(v.capCode)));
    const price = big(v.price);
    const resaleOk = max !== null && price > 0n && price <= max;
    const transferOk = big(v.isGift) === 1n ? big(v.giftsAllowed) === 1n : resaleOk;
    const allow =
      big(v.used) === 0n && big(v.cancelled) === 0n && big(v.now) <= big(v.resaleDeadline) && transferOk;
    return { outputs: { allow: allow ? 1n : 0n } };
  },
};
