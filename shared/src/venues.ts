// Venues: restaurants, courts and screenings. Every bookable time slot is an ordinary FairPass event,
// so the same four rule chips guard a table deposit, a court booking and a cinema seat. This module
// holds the presets that map each kind onto event rules, the slot generator used by createSlots, and
// the plain-language rule lines shown to guests.
import type { Lang } from './rules.ts';

export type Kind = 'event' | 'dining' | 'play' | 'movie';
export const VENUE_KINDS = ['dining', 'play', 'movie'] as const;
export type VenueKind = (typeof VENUE_KINDS)[number];
export const isVenueKind = (k: unknown): k is VenueKind => VENUE_KINDS.includes(k as VenueKind);

/** Venue details, copied into every slot's metadata (one organizer can run several venues). */
export interface VenueInfo {
  /** Short id, unique per organizer: lowercase letters, digits and dashes. */
  id: string;
  name: string;
  area?: string;
  /** Cuisines for a restaurant, sports for a court, formats for a cinema. */
  tags?: string[];
  /** Restaurants: typical bill for two, in whole token units. */
  costForTwo?: number;
  /** The restaurant counts the deposit toward the bill (a promise of the venue, not a chip rule). */
  depositOffBill?: boolean;
  about?: string;
}

/** A film shown at a screening. Sample films are made up for the demo and are labelled so. */
export interface FilmInfo {
  id: string;
  title: string;
  lang: string;
  cert: string;
  mins: number;
  genre?: string;
  format?: string;
  sample?: boolean;
}

export const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'venue';

// ------------------------------------------------------------------ presets

/** The rule fields of FairPass.EventParams, with times relative to the slot start (seconds). */
export interface SlotTemplate {
  price: bigint;
  capacity: number;
  walletLimit: number;
  capCode: number;
  giftsAllowed: boolean;
  resaleCutoff: number;
  royaltyBps: number;
  holdSecs: number;
  attendCode: number;
  thresholdDays: number;
  /** Seconds before the start until which guests may cancel for a full refund; 0 = never. */
  cancelBefore: number;
  /** Doors (arrival) open this many seconds before the start. */
  arriveBefore: number;
  /** The slot "ends" this many seconds after the start: the last moment to arrive. */
  length: number;
  /** Sales close this many seconds before the start. */
  saleCloses: number;
}

const MIN = 60;
const HOUR = 3600;

export interface DiningOpts { deposit: bigint; tables: number; cancelHours: number; lateMins: number }
export interface PlayOpts { price: bigint; courts: number; mins: number; cancelHours: number }
export interface MovieOpts { price: bigint; seats: number; mins: number; cancelHours: number }

/**
 * Restaurant table: a deposit holds the table. Free cancellation until `cancelHours` before; arrive
 * from 30 minutes before until `lateMins` after the time, or the deposit goes to the restaurant.
 * One table per wallet per slot; a booking can be handed to a friend, never sold.
 */
export const diningTemplate = (o: DiningOpts): SlotTemplate => ({
  price: o.deposit,
  capacity: o.tables,
  walletLimit: 1,
  capCode: 0,
  giftsAllowed: true,
  resaleCutoff: 0,
  royaltyBps: 0,
  holdSecs: HOUR,
  attendCode: 0,
  thresholdDays: 1,
  cancelBefore: o.cancelHours * HOUR,
  arriveBefore: 30 * MIN,
  length: o.lateMins * MIN,
  saleCloses: 15 * MIN,
});

/** Court or turf slot: pay to book, free cancellation until `cancelHours` before, check in during the slot. */
export const playTemplate = (o: PlayOpts): SlotTemplate => ({
  price: o.price,
  capacity: o.courts,
  walletLimit: 1,
  capCode: 1, // a friend can take it over at the same price, never more
  giftsAllowed: true,
  resaleCutoff: HOUR,
  royaltyBps: 0,
  holdSecs: HOUR,
  attendCode: 0,
  thresholdDays: 1,
  cancelBefore: o.cancelHours * HOUR,
  arriveBefore: 15 * MIN,
  length: o.mins * MIN,
  saleCloses: 0,
});

/** Screening: one ticket per seat, resale only at face value, cancel until `cancelHours` before. */
export const movieTemplate = (o: MovieOpts): SlotTemplate => ({
  price: o.price,
  capacity: o.seats,
  walletLimit: 10,
  capCode: 1,
  giftsAllowed: true,
  resaleCutoff: 30 * MIN,
  royaltyBps: 0,
  holdSecs: HOUR,
  attendCode: 0,
  thresholdDays: 1,
  cancelBefore: o.cancelHours * HOUR,
  arriveBefore: 30 * MIN,
  length: o.mins * MIN,
  saleCloses: 0,
});

/** EventParams for a slot that starts at `start` (unix seconds), sales opening at `saleStart`. */
export function slotParams(t: SlotTemplate, token: `0x${string}`, start: number, saleStart: number) {
  const cancel = t.cancelBefore ? start - t.cancelBefore : 0;
  return {
    token,
    price: t.price,
    capacity: t.capacity,
    walletLimit: t.walletLimit,
    saleStart,
    saleEnd: start - t.saleCloses,
    doorsOpen: start - t.arriveBefore,
    start,
    end: start + t.length,
    capCode: t.capCode,
    giftsAllowed: t.giftsAllowed,
    resaleCutoff: t.resaleCutoff,
    royaltyBps: t.royaltyBps,
    holdSecs: t.holdSecs,
    attendCode: t.attendCode,
    thresholdDays: t.thresholdDays,
    // A deadline that has already passed (a slot booked less than cancelHours ahead) means no refunds.
    voluntaryDeadline: cancel > saleStart ? cancel : 0,
    selfCheckIn: false,
  };
}

/** Maximum slots per createSlots transaction (the contract allows 48; 24 keeps gas modest). */
export const SLOTS_PER_TX = 24;

/**
 * Slot start times for `days` days from `firstDay` (local midnight, unix seconds) at the given
 * times of day ("HH:MM"), skipping any that start before `notBefore`. Sorted ascending.
 */
export function slotStarts(firstDay: number, days: number, times: string[], notBefore: number): number[] {
  const mins = times
    .map((t) => /^(\d{1,2}):(\d{2})$/.exec(t.trim()))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => Number(m[1]) * 60 + Number(m[2]))
    .filter((m) => m >= 0 && m < 24 * 60);
  const out: number[] = [];
  for (let d = 0; d < days; d++) for (const m of [...new Set(mins)]) out.push(firstDay + d * 86_400 + m * 60);
  return out.filter((s) => s >= notBefore).sort((a, b) => a - b);
}

/** Splits slot starts into createSlots calls: a template start plus ascending offsets. */
export function slotBatches(starts: number[], perTx = SLOTS_PER_TX): { start: number; offsets: number[] }[] {
  const out: { start: number; offsets: number[] }[] = [];
  for (let i = 0; i < starts.length; i += perTx) {
    const chunk = starts.slice(i, i + perTx);
    out.push({ start: chunk[0], offsets: chunk.map((s) => s - chunk[0]) });
  }
  return out;
}

// ------------------------------------------------------------------ wording

export interface VenueRuleLine {
  chip: 'sale' | 'resale' | 'escrow' | 'door';
  title: string;
  detail: string;
}

interface SlotLike {
  priceCents: number;
  capacity: number;
  capCode: number;
  giftsAllowed: boolean;
  voluntaryDeadline: number;
  start: number;
  end: number;
  doorsOpen: number;
}

const money = (cents: number) => (cents / 100).toFixed(2);
const hhmm = (unix: number, tz?: string) =>
  new Date(unix * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz });
const before = (secs: number, zh: boolean) => {
  const h = Math.round(secs / 3600);
  if (h >= 24 && h % 24 === 0) return zh ? `${h / 24} 天` : `${h / 24} day${h === 24 ? '' : 's'}`;
  return zh ? `${h} 小时` : `${h} hour${h === 1 ? '' : 's'}`;
};

/** What a guest is promised for a slot, in the venue's own words. Each line names the chip that enforces it. */
export function describeSlot(kind: VenueKind, s: SlotLike, symbol: string, lang: Lang = 'en', depositOffBill = false, tz?: string): VenueRuleLine[] {
  const zh = lang === 'zh';
  const p = money(s.priceCents);
  const cancel = s.voluntaryDeadline
    ? zh
      ? `开始前 ${before(s.start - s.voluntaryDeadline, true)}之前可免费取消，全额退款。`
      : `Free cancellation until ${before(s.start - s.voluntaryDeadline, false)} before, with a full refund.`
    : zh
      ? '订好后不能取消。'
      : 'No cancellation once booked.';
  const venueCancels = zh ? '如果场地取消，全额自动可退。' : 'If the venue cancels, you get every cent back.';
  const lines: VenueRuleLine[] = [];
  if (kind === 'dining') {
    lines.push({
      chip: 'sale',
      title: zh ? '订座押金' : 'Table deposit',
      detail: zh
        ? `${p} ${symbol} 押金保留一张桌子。每个钱包每个时段只能订一桌。`
        : `A ${p} ${symbol} deposit holds one table. One table per wallet per time slot.`,
    });
    lines.push({ chip: 'escrow', title: zh ? '取消' : 'Cancelling', detail: `${cancel} ${venueCancels}` });
    lines.push({
      chip: 'door',
      title: zh ? '到店' : 'Arriving',
      detail: zh
        ? `请在 ${hhmm(s.doorsOpen, tz)} 到 ${hhmm(s.end, tz)} 之间到店扫码。没到的话，押金归餐厅。`
        : `Arrive between ${hhmm(s.doorsOpen, tz)} and ${hhmm(s.end, tz)} and show your pass. A no-show's deposit goes to the restaurant.`,
    });
    lines.push({
      chip: 'resale',
      title: zh ? '转给朋友' : 'Passing it on',
      detail: zh ? '可以把预订免费转给朋友，但不能卖。' : 'You can hand the booking to a friend for free, never sell it.',
    });
    if (depositOffBill)
      lines.push({
        chip: 'escrow',
        title: zh ? '押金抵账' : 'Deposit off the bill',
        detail: zh ? '餐厅承诺押金可抵扣账单（这是餐厅的承诺，不是芯片规则）。' : 'The restaurant takes the deposit off your bill (its promise, not a chip rule).',
      });
  } else if (kind === 'play') {
    lines.push({
      chip: 'sale',
      title: zh ? '订场' : 'Booking',
      detail: zh ? `${p} ${symbol} 订一个时段，共 ${s.capacity} 片场地。` : `${p} ${symbol} books the slot. ${s.capacity} court${s.capacity === 1 ? '' : 's'} per slot.`,
    });
    lines.push({ chip: 'escrow', title: zh ? '取消' : 'Cancelling', detail: `${cancel} ${zh ? '下雨或场地关闭时，场地取消，全额退款。' : 'Rain or closure: the venue cancels and you get a full refund.'}` });
    lines.push({
      chip: 'door',
      title: zh ? '签到' : 'Check-in',
      detail: zh ? `${hhmm(s.doorsOpen, tz)} 到 ${hhmm(s.end, tz)} 之间签到。` : `Check in between ${hhmm(s.doorsOpen, tz)} and ${hhmm(s.end, tz)}.`,
    });
    lines.push({
      chip: 'resale',
      title: zh ? '转让' : 'Can’t make it?',
      detail: zh ? '可以按原价转给别人，不能加价。' : 'Pass it on at the price you paid, never more.',
    });
  } else {
    lines.push({
      chip: 'sale',
      title: zh ? '座位' : 'Seats',
      detail: zh ? `每张 ${p} ${symbol}，共 ${s.capacity} 个座位，每个钱包最多 10 张。` : `${p} ${symbol} a seat, ${s.capacity} seats, at most 10 per wallet.`,
    });
    lines.push({ chip: 'escrow', title: zh ? '取消' : 'Cancelling', detail: `${cancel} ${venueCancels}` });
    lines.push({
      chip: 'resale',
      title: zh ? '转售' : 'Resale',
      detail: zh ? '只能按原价转售，开场前 30 分钟停止。' : 'Resale only at the price you paid, until 30 minutes before.',
    });
    lines.push({
      chip: 'door',
      title: zh ? '入场' : 'Entry',
      detail: zh ? '每张票只能入场一次。' : 'Each ticket gets in once.',
    });
  }
  return lines;
}

// ------------------------------------------------------------------ seats (screenings)

/** Seat layout for a screening of `capacity` seats: rows A, B, C… of up to 10 seats. */
export function seatGrid(capacity: number): { rows: number; cols: number } {
  const cols = Math.min(10, Math.max(1, capacity));
  return { rows: Math.ceil(capacity / cols), cols };
}

/** Every seat label of a screening, in row order: A1…A10, B1…; the last row may be short. */
export function seatLabels(capacity: number): string[] {
  const { cols } = seatGrid(capacity);
  const out: string[] = [];
  for (let i = 0; i < Math.min(capacity, 26 * cols); i++) out.push(`${String.fromCharCode(65 + Math.floor(i / cols))}${(i % cols) + 1}`);
  return out;
}

export const SEAT_RE = /^[A-Z]([1-9]|10)$/;
