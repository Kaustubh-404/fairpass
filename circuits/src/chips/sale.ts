// SaleChip: may this primary purchase go ahead?
//
// allow = !cancelled
//       & saleStart <= now <= saleEnd
//       & qty > 0
//       & sold + qty <= capacity
//       & (walletLimit == 0  |  walletBought + qty <= walletLimit)
import { Builder } from '../netlist.ts';
import { add, ge, isZero, nonZero } from '../arith.ts';
import { big, type ChipDef } from './types.ts';

const inputs = [
  { name: 'now', width: 32 },
  { name: 'saleStart', width: 32 },
  { name: 'saleEnd', width: 32 },
  { name: 'sold', width: 32 },
  { name: 'capacity', width: 32 },
  { name: 'qty', width: 8 },
  { name: 'walletBought', width: 8 },
  { name: 'walletLimit', width: 8 },
  { name: 'cancelled', width: 1 },
];
const outputs = [{ name: 'allow', width: 1 }];

export const saleChip: ChipDef = {
  key: 'sale',
  title: 'FairPass Sale Rules v1',
  summary:
    'Tickets sell only inside the sale window, never beyond capacity, and never beyond the per-wallet limit. Nothing sells once the event is cancelled.',
  inputs,
  outputs,
  stateBits: 0,
  build() {
    const b = new Builder(inputs);
    const i = b.in;
    const windowOk = b.and(ge(b, i.now, i.saleStart), ge(b, i.saleEnd, i.now));
    const capacityOk = ge(b, i.capacity, add(b, i.sold, i.qty));
    const walletOk = b.or(isZero(b, i.walletLimit), ge(b, i.walletLimit, add(b, i.walletBought, i.qty)));
    const allow = b.andAll([b.not(i.cancelled[0]), windowOk, nonZero(b, i.qty), capacityOk, walletOk]);
    return b.finish([{ field: outputs[0], bits: [allow] }]);
  },
  reference(v) {
    const now = big(v.now);
    const allow =
      big(v.cancelled) === 0n &&
      big(v.saleStart) <= now &&
      now <= big(v.saleEnd) &&
      big(v.qty) > 0n &&
      big(v.sold) + big(v.qty) <= big(v.capacity) &&
      (big(v.walletLimit) === 0n || big(v.walletBought) + big(v.qty) <= big(v.walletLimit));
    return { outputs: { allow: allow ? 1n : 0n } };
  },
};
