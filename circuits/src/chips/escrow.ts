// EscrowChip: who may the escrowed ticket money go to right now?
//
// releaseAt   = eventEnd + holdSecs
// matured     = now >= releaseAt
// required    = attendance floor from attendCode, as a share of tickets sold:
//               0 none | 1 100% | 2 50% | 3 25% | 4 12.5% | 5 6.25% | 6,7 none
// attended    = checkedIn >= floor(sold * share)
// postponed   = delayDays > 0 & delayDays >= thresholdDays
//
// release (to organizer, everything)        = !cancelled & matured & attended
// partial (to organizer, used tickets only)  = !cancelled & matured & !attended
// refund  (this ticket)  = cancelled
//                          | !used & ( (postponed & now <= refundWindowEnd)
//                                    | now <= voluntaryDeadline
//                                    | (matured & !attended) )
// A cancelled event refunds every ticket, used or not, so no money can ever be stranded.
import { Builder } from '../netlist.ts';
import { add, decode, ge, nonZero, selectOneHot, shr } from '../arith.ts';
import { big, type ChipDef } from './types.ts';

const inputs = [
  { name: 'now', width: 32 },
  { name: 'eventEnd', width: 32 },
  { name: 'holdSecs', width: 24 },
  { name: 'sold', width: 32 },
  { name: 'checkedIn', width: 32 },
  { name: 'attendCode', width: 3 },
  { name: 'cancelled', width: 1 },
  { name: 'delayDays', width: 16 },
  { name: 'thresholdDays', width: 16 },
  { name: 'refundWindowEnd', width: 32 },
  { name: 'voluntaryDeadline', width: 32 },
  { name: 'used', width: 1 },
];
const outputs = [
  { name: 'release', width: 1 },
  { name: 'refund', width: 1 },
  { name: 'partial', width: 1 },
];

/** Attendance share per code as a right-shift of `sold`; undefined = no requirement. */
export const ATTEND_SHIFT: Record<number, number | undefined> = {
  0: undefined,
  1: 0,
  2: 1,
  3: 2,
  4: 3,
  5: 4,
  6: undefined,
  7: undefined,
};

export function requiredAttendance(sold: bigint, code: number): bigint {
  const s = ATTEND_SHIFT[code];
  return s === undefined ? 0n : sold >> BigInt(s);
}

export const escrowChip: ChipDef = {
  key: 'escrow',
  title: 'FairPass Escrow Rules v1',
  summary:
    'Ticket money stays locked until the event is over and the hold period has passed. The organizer is paid in full only if enough ticket holders actually got in; otherwise the organizer is paid only for tickets that were used, and every unused ticket can be refunded. Cancellation always refunds every ticket in full, and a big postponement opens refunds until the new date.',
  inputs,
  outputs,
  stateBits: 0,
  build() {
    const b = new Builder(inputs);
    const i = b.in;
    const releaseAt = add(b, i.eventEnd, i.holdSecs); // 33 bits
    const matured = ge(b, i.now, releaseAt);

    const line = decode(b, i.attendCode);
    const required = selectOneHot(
      b,
      [1, 2, 3, 4, 5].map((code) => ({ sel: line[code], value: shr(i.sold, ATTEND_SHIFT[code] as number) })),
      32,
    );
    const attended = ge(b, i.checkedIn, required);

    const postponed = b.and(nonZero(b, i.delayDays), ge(b, i.delayDays, i.thresholdDays));
    const cancelled = i.cancelled[0];

    const release = b.andAll([b.not(cancelled), matured, attended]);
    const unusedReason = b.orAll([
      b.and(postponed, ge(b, i.refundWindowEnd, i.now)),
      ge(b, i.voluntaryDeadline, i.now),
      b.and(matured, b.not(attended)),
    ]);
    const refund = b.or(cancelled, b.and(b.not(i.used[0]), unusedReason));
    const partial = b.andAll([b.not(cancelled), matured, b.not(attended)]);
    return b.finish([
      { field: outputs[0], bits: [release] },
      { field: outputs[1], bits: [refund] },
      { field: outputs[2], bits: [partial] },
    ]);
  },
  reference(v) {
    const now = big(v.now);
    const matured = now >= big(v.eventEnd) + big(v.holdSecs);
    const attended = big(v.checkedIn) >= requiredAttendance(big(v.sold), Number(big(v.attendCode)));
    const delay = big(v.delayDays);
    const postponed = delay > 0n && delay >= big(v.thresholdDays);
    const cancelled = big(v.cancelled) === 1n;
    const release = !cancelled && matured && attended;
    const refund =
      cancelled ||
      (big(v.used) === 0n &&
        ((postponed && now <= big(v.refundWindowEnd)) || now <= big(v.voluntaryDeadline) || (matured && !attended)));
    const partial = !cancelled && matured && !attended;
    return { outputs: { release: release ? 1n : 0n, refund: refund ? 1n : 0n, partial: partial ? 1n : 0n } };
  },
};
