// DoorChip (sequential, 1 LATCH per ticket): single-use entry.
//
// state: used
// admit = scan & !used & !cancelled & doorsOpen <= now <= doorsClose
// used' = used | admit
import { Builder } from '../netlist.ts';
import { ge } from '../arith.ts';
import { big, type ChipDef } from './types.ts';

const inputs = [
  { name: 'scan', width: 1 },
  { name: 'now', width: 32 },
  { name: 'doorsOpen', width: 32 },
  { name: 'doorsClose', width: 32 },
  { name: 'cancelled', width: 1 },
];
const outputs = [{ name: 'admit', width: 1 }];

export const doorChip: ChipDef = {
  key: 'door',
  title: 'FairPass Door Rules v1',
  summary:
    'Each ticket opens the door exactly once, only while doors are open, and never for a cancelled event. The used mark is stored in the chip state and can never be cleared.',
  inputs,
  outputs,
  stateBits: 1,
  build() {
    const b = new Builder(inputs);
    const i = b.in;
    const used = b.latch();
    const admit = b.andAll([
      i.scan[0],
      b.not(used),
      b.not(i.cancelled[0]),
      ge(b, i.now, i.doorsOpen),
      ge(b, i.doorsClose, i.now),
    ]);
    b.setLatchD(used, b.or(used, admit));
    return b.finish([{ field: outputs[0], bits: [admit] }]);
  },
  reference(v, state) {
    const used = big(state?.used);
    const now = big(v.now);
    const admit =
      big(v.scan) === 1n && used === 0n && big(v.cancelled) === 0n && big(v.doorsOpen) <= now && now <= big(v.doorsClose);
    return { outputs: { admit: admit ? 1n : 0n }, nextState: { used: used === 1n || admit ? 1n : 0n } };
  },
};
