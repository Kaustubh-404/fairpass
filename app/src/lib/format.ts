import { formatAmount, type Lang } from '@fairpass/shared';
import type { Address } from 'viem';

export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const sameAddr = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

const loc = (lang: Lang) => (lang === 'zh' ? 'zh-CN' : 'en-GB');

/** "Sat 12 Dec 2026, 19:30 GMT+8" in the viewer's own time zone. */
export function fmtDateTime(ts: number, lang: Lang, withYear = true) {
  return new Intl.DateTimeFormat(loc(lang), {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: withYear ? 'numeric' : undefined,
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'shortOffset',
  }).format(new Date(ts * 1000));
}

export function fmtTime(ts: number, lang: Lang) {
  return new Intl.DateTimeFormat(loc(lang), { hour: '2-digit', minute: '2-digit' }).format(new Date(ts * 1000));
}

export function fmtDay(ts: number, lang: Lang) {
  return new Intl.DateTimeFormat(loc(lang), { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(ts * 1000));
}

/** "23 Dec" / "12月23日". */
export function fmtDayMonth(ts: number, lang: Lang) {
  return new Intl.DateTimeFormat(loc(lang), { day: 'numeric', month: 'short' }).format(new Date(ts * 1000));
}

/** Pieces for the poster/stub date block. */
export function dateParts(ts: number, lang: Lang) {
  const d = new Date(ts * 1000);
  return {
    day: String(d.getDate()),
    month: new Intl.DateTimeFormat(loc(lang), { month: 'short' }).format(d),
    weekday: new Intl.DateTimeFormat(loc(lang), { weekday: 'short' }).format(d),
    time: fmtTime(ts, lang),
  };
}

export const money = (units: bigint, symbol: string) => `${formatAmount(units)} ${symbol}`;

/** "in 3 days", "2 hours ago" (coarse). */
export function relTime(ts: number, now: number, lang: Lang) {
  const rtf = new Intl.RelativeTimeFormat(lang === 'zh' ? 'zh-CN' : 'en', { numeric: 'auto' });
  const d = ts - now;
  const a = Math.abs(d);
  if (a < 3600) return rtf.format(Math.round(d / 60), 'minute');
  if (a < 86400 * 2) return rtf.format(Math.round(d / 3600), 'hour');
  return rtf.format(Math.round(d / 86400), 'day');
}

/** <input type="datetime-local"> value ↔ unix seconds, in local time. */
export function toLocalInput(ts: number) {
  const d = new Date(ts * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
export function fromLocalInput(v: string): number {
  const t = new Date(v).getTime();
  return Number.isFinite(t) ? Math.floor(t / 1000) : 0;
}

export const isAddress40 = (s: string): s is Address => /^0x[0-9a-fA-F]{40}$/.test(s.trim());
