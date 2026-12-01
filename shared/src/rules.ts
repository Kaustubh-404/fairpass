// Plain-language descriptions of an event's locked rules, in English and Chinese.
// Codes mirror circuits/src/chips/{resale,escrow}.ts exactly.

export type Lang = 'en' | 'zh';

export interface RulesLike {
  priceCents: number;
  capacity: number;
  walletLimit: number;
  capCode: number;
  giftsAllowed: boolean;
  selfCheckIn: boolean;
  royaltyBps: number;
  attendCode: number;
  holdSecs: number;
  resaleCutoff: number;
  thresholdDays: number;
  voluntaryDeadline: number;
}

/** Resale cap per capCode as a fraction of face value (null = resale disabled). */
export const CAP_OPTIONS: { code: number; markupBps: number | null; en: string; zh: string }[] = [
  { code: 0, markupBps: null, en: 'No resale', zh: '禁止转售' },
  { code: 1, markupBps: 0, en: 'Face value only', zh: '只能按原价转售' },
  { code: 2, markupBps: 625, en: 'Face + 6.25%', zh: '最高原价 +6.25%' },
  { code: 3, markupBps: 1250, en: 'Face + 12.5%', zh: '最高原价 +12.5%' },
  { code: 4, markupBps: 2500, en: 'Face + 25%', zh: '最高原价 +25%' },
  { code: 5, markupBps: 5000, en: 'Face + 50%', zh: '最高原价 +50%' },
  { code: 6, markupBps: 10000, en: 'Face + 100%', zh: '最高原价 +100%' },
];

export const ATTEND_OPTIONS: { code: number; shareBps: number; en: string; zh: string }[] = [
  { code: 0, shareBps: 0, en: 'No attendance check', zh: '不检查到场率' },
  { code: 5, shareBps: 625, en: '6.25% of tickets checked in', zh: '至少 6.25% 的票入场' },
  { code: 4, shareBps: 1250, en: '12.5% of tickets checked in', zh: '至少 12.5% 的票入场' },
  { code: 3, shareBps: 2500, en: '25% of tickets checked in', zh: '至少 25% 的票入场' },
  { code: 2, shareBps: 5000, en: '50% of tickets checked in', zh: '至少 50% 的票入场' },
  { code: 1, shareBps: 10000, en: '100% of tickets checked in', zh: '全部票入场' },
];

/** Max resale price in cents for a face value, or null if resale is disabled. Exact chip math. */
export function maxResaleCents(faceCents: number, capCode: number): number | null {
  const shift: Record<number, number | null> = { 1: null, 2: 4, 3: 3, 4: 2, 5: 1, 6: 0 };
  if (!(capCode in shift)) return null;
  const s = shift[capCode];
  return s === null ? faceCents : faceCents + (faceCents >> s);
}

/** Minimum check-ins for full payout, exactly as the EscrowChip computes it. */
export function requiredCheckIns(sold: number, attendCode: number): number {
  const shift: Record<number, number> = { 1: 0, 2: 1, 3: 2, 4: 3, 5: 4 };
  return attendCode in shift ? sold >> shift[attendCode] : 0;
}

const money = (cents: number) => (cents / 100).toFixed(2);

/**
 * A length of time in words, one style everywhere: whole days as days ("3 days"), otherwise whole
 * hours ("1 hour", "6 hours"), otherwise minutes. Chinese: "3 天", "1 小时", "30 分钟".
 */
export function fmtDuration(secs: number, lang: Lang = 'en'): string {
  const zh = lang === 'zh';
  const unit = (n: number, en: string, cn: string) => (zh ? `${n} ${cn}` : `${n} ${en}${n === 1 ? '' : 's'}`);
  if (secs >= 86_400 && secs % 86_400 === 0) return unit(secs / 86_400, 'day', '天');
  if (secs >= 3_600 && secs % 3_600 === 0) return unit(secs / 3_600, 'hour', '小时');
  return unit(Math.max(1, Math.round(secs / 60)), 'minute', '分钟');
}

export interface RuleLine {
  chip: 'sale' | 'resale' | 'escrow' | 'door';
  title: string;
  detail: string;
}

export function describeRules(r: RulesLike, symbol: string, lang: Lang = 'en'): RuleLine[] {
  const free = r.priceCents === 0;
  const cap = maxResaleCents(r.priceCents, r.capCode);
  const att = ATTEND_OPTIONS.find((o) => o.code === r.attendCode) ?? ATTEND_OPTIONS[0];
  const zh = lang === 'zh';
  const hours = (secs: number) => fmtDuration(secs, lang);
  const lines: RuleLine[] = [];

  lines.push({
    chip: 'sale',
    title: zh ? '售票规则' : 'Sale',
    detail: zh
      ? `共 ${r.capacity} 张${r.walletLimit ? `，每个钱包最多 ${r.walletLimit} 张` : ''}。活动取消后停止售票。`
      : `${r.capacity} tickets${r.walletLimit ? `, at most ${r.walletLimit} per wallet` : ''}. Sales stop if the event is cancelled.`,
  });

  if (free) {
    lines.push({
      chip: 'resale',
      title: zh ? '转售' : 'Resale',
      detail: zh ? '免费票永远不能转售。' : 'Free tickets can never be resold.',
    });
  } else if (cap === null) {
    lines.push({
      chip: 'resale',
      title: zh ? '转售' : 'Resale',
      detail: zh ? '这场活动禁止转售。' : 'Resale is switched off for this event.',
    });
  } else {
    lines.push({
      chip: 'resale',
      title: zh ? '转售上限' : 'Resale cap',
      detail: zh
        ? `转售价最高 ${money(cap)} ${symbol}，${r.resaleCutoff ? `开场前 ${hours(r.resaleCutoff)}` : '开场时'}停止转售。${r.royaltyBps ? `主办方每笔转售分得 ${r.royaltyBps / 100}%。` : ''}`
        : `Resale is capped at ${money(cap)} ${symbol} and closes ${r.resaleCutoff ? `${hours(r.resaleCutoff)} before the start` : 'at the start'}.${r.royaltyBps ? ` The organizer earns ${r.royaltyBps / 100}% of each resale.` : ''}`,
    });
  }
  lines.push({
    chip: 'resale',
    title: zh ? '赠送' : 'Gifting',
    detail: r.giftsAllowed
      ? zh ? '可以把票免费送给朋友。' : 'You can give your ticket to a friend for free.'
      : zh ? '这场活动不允许赠票。' : 'Tickets cannot be gifted for this event.',
  });

  if (!free) {
    const refunds: string[] = [];
    refunds.push(zh ? '活动取消：全额退款' : 'Cancelled: full refund');
    refunds.push(
      zh
        ? `延期 ${r.thresholdDays || 1} 天或以上：新开场前可全额退款`
        : `Postponed ${r.thresholdDays || 1}+ days: full refund until the new start`,
    );
    if (r.voluntaryDeadline > 0) {
      const d = new Date(r.voluntaryDeadline * 1000).toUTCString().slice(5, 22);
      refunds.push(zh ? `${d} UTC 前可无理由退款` : `Change of mind: refundable until ${d} UTC`);
    }
    lines.push({ chip: 'escrow', title: zh ? '退款' : 'Refunds', detail: refunds.join(zh ? '；' : '. ') + (zh ? '。' : '.') });
    lines.push({
      chip: 'escrow',
      title: zh ? '主办方收款' : 'Organizer payout',
      detail:
        r.attendCode === 0 || att.shareBps === 0
          ? zh
            ? `票款锁定到活动结束后 ${hours(r.holdSecs)}，然后才支付给主办方。`
            : `Ticket money is locked until ${hours(r.holdSecs)} after the event ends, then paid to the organizer.`
          : zh
            ? `票款锁定到活动结束后 ${hours(r.holdSecs)}。只有${att.zh}，主办方才拿到全款；否则只拿到已入场票的钱，其余持票人可退款。`
            : `Ticket money is locked until ${hours(r.holdSecs)} after the event ends. The organizer is paid in full only if ${att.en.toLowerCase()}; otherwise only for tickets that were used, and everyone else can refund.`,
    });
  }

  lines.push({
    chip: 'door',
    title: zh ? '入场' : 'Entry',
    detail: r.selfCheckIn
      ? zh ? '线上活动：持票人自己签到，每张票只能用一次。' : 'Online event: holders check themselves in. Each ticket works once.'
      : zh ? '每张票只能入场一次，只在开门时间内有效。' : 'Each ticket opens the door once, and only while doors are open.',
  });
  return lines;
}

/** How a resale price is split, exactly as FairPass._settleResale computes it (token units). */
export function resaleSplit(price: bigint, royaltyBps: number): { fee: bigint; royalty: bigint; seller: bigint } {
  const fee = (price * 100n) / 10_000n; // RESALE_FEE_BPS = 1%
  const royalty = (price * BigInt(royaltyBps)) / 10_000n;
  return { fee, royalty, seller: price - fee - royalty };
}

/**
 * Delay in whole days that FairPass.postpone records (rounded up from the original start),
 * and whether the EscrowChip would then open refunds (delayDays > 0 and >= thresholdDays).
 */
export function postponeEffect(originalStart: number, newStart: number, thresholdDays: number): { delayDays: number; opensRefunds: boolean } {
  const delayDays = Math.min(65_535, Math.ceil(Math.max(0, newStart - originalStart) / 86_400));
  return { delayDays, opensRefunds: delayDays > 0 && delayDays >= thresholdDays };
}
