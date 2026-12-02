// Pure logic of the FairPass agent connector: event normalization, search filters, venue grouping,
// app links, plain-language verdicts, and the EIP-3009 typed data of a gasless purchase.
// No I/O here, so all of it is unit-tested (test/unit.test.ts).
import {
  compactSignatureToSignature,
  parseCompactSignature,
  parseSignature,
  type Address,
  type Hex,
} from 'viem';
import {
  buyNonce,
  describeRules,
  describeSlot,
  formatAmount,
  isVenueKind,
  maxResaleCents,
  parseMeta,
  RECEIVE_WITH_AUTHORIZATION_TYPES,
  STABLES,
  tokenDomain,
  tokensFor,
  ZERO,
  type Deployment,
  type EventMeta,
  type FilmInfo,
  type Kind,
  type RulesLike,
  type StableToken,
  type VenueInfo,
  type VenueKind,
} from '@fairpass/shared';

// ------------------------------------------------------------------ events

export interface Rules extends RulesLike {
  organizer: Address;
  token: Address;
}
export interface Schedule {
  saleStart: number;
  saleEnd: number;
  doorsOpen: number;
  start: number;
  end: number;
  originalStart: number;
}
export interface Status {
  sold: number;
  checkedIn: number;
  refunded: number;
  delayDays: number;
  postponeCount: number;
  cancelled: boolean;
  paidOut: boolean;
  partialPaid: boolean;
  refundWindowEnd: number;
  escrow: bigint;
  usedValue: bigint;
}

/** What FairPass.getEvent returns. */
export type RawEvent = readonly [Rules, Schedule, Status, string, string];

/** One event or venue slot, normalized. */
export interface Ev {
  id: bigint;
  rules: Rules;
  schedule: Schedule;
  status: Status;
  title: string;
  meta: EventMeta;
  free: boolean;
  /** The payment token, if it is one this deployment knows. */
  token?: StableToken;
  symbol: string;
  /** Face value in token units (6 decimals). FairPass prices are whole cents. */
  price: bigint;
}

/** Payment token of a deployment by address (the testnet dollar or a mainnet stablecoin). */
export function findToken(dep: Deployment, address: string): StableToken | undefined {
  const a = address.toLowerCase();
  return [...tokensFor(dep), ...STABLES].find((t) => t.address.toLowerCase() === a);
}

export function normalizeEvent(dep: Deployment, id: bigint, raw: RawEvent): Ev {
  const [rules, schedule, status, title, metadata] = raw;
  const free = rules.token.toLowerCase() === ZERO;
  const token = free ? undefined : findToken(dep, rules.token);
  return {
    id,
    rules,
    schedule,
    status,
    title,
    meta: parseMeta(metadata),
    free,
    token,
    symbol: token?.symbol ?? (free ? '' : 'USD'),
    price: BigInt(rules.priceCents) * 10_000n,
  };
}

/** Events titled "[test] …" are rehearsal events, left out of public lists (as in the app). */
export const isTestEvent = (e: { title: string }) => /^\s*\[test\]/i.test(e.title);

export const isUpcoming = (e: Ev, now: number) => e.schedule.end > now && !e.status.cancelled;

export const leftOf = (e: Ev) => Math.max(0, e.rules.capacity - e.status.sold);

export type SaleState = 'cancelled' | 'soldout' | 'notyet' | 'open' | 'ended';

/** Same model as the app's saleState. */
export function saleState(e: Ev, now: number): SaleState {
  if (e.status.cancelled) return 'cancelled';
  if (e.status.sold >= e.rules.capacity) return 'soldout';
  if (now < e.schedule.saleStart) return 'notyet';
  if (now > e.schedule.saleEnd) return 'ended';
  return 'open';
}

/** A slot someone could still book: seats left and sales not closed. */
export const isOpenSlot = (e: Ev, now: number) => {
  const s = saleState(e, now);
  return s === 'open' || s === 'notyet';
};

// ------------------------------------------------------------------ money and time

/** Face value of `qty` tickets as text, e.g. "20.00 tUSD" or "Free". */
export function priceText(e: Ev, qty = 1): string {
  if (e.free) return 'Free';
  return `${formatAmount(e.price * BigInt(qty))} ${e.symbol}`;
}

export const iso = (unix: number) => new Date(unix * 1000).toISOString().replace('.000Z', 'Z');

/** "Tue 15 Dec 2026, 19:30 UTC" in the given IANA time zone. */
export function when(unix: number, tz = 'UTC'): string {
  const d = new Date(unix * 1000);
  const date = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: tz });
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz, timeZoneName: 'short' });
  return `${date}, ${time}`;
}

/** "Tue 15 Dec 2026, 19:30 UTC to 22:30 UTC" (the end date only when it differs). */
export function span(start: number, end: number, tz = 'UTC'): string {
  const a = when(start, tz);
  const b = when(end, tz);
  const day = (x: string) => x.slice(0, x.lastIndexOf(', '));
  return day(a) === day(b) ? `${a} to ${b.slice(b.lastIndexOf(', ') + 2)}` : `${a} to ${b}`;
}

/**
 * An ISO date or date-time as unix seconds. A bare date ("2026-12-24") means midnight UTC, or the
 * last second of that day when `endOfDay` (so `to: "2026-12-24"` includes the whole day).
 */
export function parseWhen(s: string, endOfDay = false): number {
  const t = s.trim();
  const ms = Date.parse(t);
  if (Number.isNaN(ms)) throw new Error(`"${s}" is not an ISO date. Use 2026-12-24 or 2026-12-24T19:00:00Z.`);
  const secs = Math.floor(ms / 1000);
  return endOfDay && /^\d{4}-\d{2}-\d{2}$/.test(t) ? secs + 86_399 : secs;
}

// ------------------------------------------------------------------ links

export function makeLinks(appUrl: string) {
  const app = appUrl.replace(/\/+$/, '');
  return {
    event: (id: bigint | number) => `${app}/#/e/${id}`,
    venue: (organizer: string, placeId: string) => `${app}/#/v/${organizer}/${placeId}`,
    slot: (organizer: string, placeId: string, id: bigint | number) => `${app}/#/v/${organizer}/${placeId}?slot=${id}`,
    film: (filmId: string) => `${app}/#/movies/${filmId}`,
    pay: (organizer: string, placeId: string) => `${app}/#/pay/${organizer}/${placeId}`,
    ticket: (ticketId: bigint | number) => `${app}/#/me/${ticketId}`,
    market: () => `${app}/#/market`,
  };
}
export type Links = ReturnType<typeof makeLinks>;

/** Where a person books this: a restaurant table or a court on its venue page, anything else on the event page. */
export function bookingLink(l: Links, e: Ev): string {
  const p = e.meta.place;
  if ((e.meta.kind === 'dining' || e.meta.kind === 'play') && p) return l.slot(e.rules.organizer, p.id, e.id);
  return l.event(e.id);
}

// ------------------------------------------------------------------ search

export interface SearchFilter {
  kind?: Kind;
  city?: string;
  query?: string;
  /** Unix seconds: only events starting at or after. */
  from?: number;
  /** Unix seconds: only events starting at or before. */
  to?: number;
}

/** All the text a query can match: title, venue, area, film, genre, tags, category, organizer name. */
function haystack(e: Ev): string {
  const m = e.meta;
  return [
    e.title,
    m.venue,
    m.city,
    m.place?.name,
    m.place?.area,
    ...(m.place?.tags ?? []),
    m.film?.title,
    m.film?.genre,
    m.film?.lang,
    m.category,
    m.organizer,
    m.kind === 'event' ? '' : m.kind,
  ]
    .filter(Boolean)
    .join(' \u0001 ')
    .toLowerCase();
}

export function matches(e: Ev, f: SearchFilter): boolean {
  if (f.kind && e.meta.kind !== f.kind) return false;
  if (f.from !== undefined && e.schedule.start < f.from) return false;
  if (f.to !== undefined && e.schedule.start > f.to) return false;
  if (f.city) {
    const c = f.city.trim().toLowerCase();
    const where = [e.meta.city, e.meta.venue, e.meta.place?.area].filter(Boolean).join(' ').toLowerCase();
    if (c && !where.includes(c)) return false;
  }
  if (f.query) {
    const h = haystack(e);
    // Every word must appear somewhere ("italian indiranagar" finds an Italian place in Indiranagar).
    const words = f.query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.every((w) => h.includes(w))) return false;
  }
  return true;
}

/** Upcoming, public events matching the filter, soonest first. */
export function searchEvents(evs: Ev[], f: SearchFilter, now: number, limit: number): { total: number; items: Ev[] } {
  const hits = evs
    .filter((e) => isUpcoming(e, now) && !isTestEvent(e) && matches(e, f))
    .sort((a, b) => a.schedule.start - b.schedule.start || Number(a.id - b.id));
  return { total: hits.length, items: hits.slice(0, limit) };
}

// ------------------------------------------------------------------ venues

export interface VenueGroup {
  /** "<organizer lowercase>/<place id>". */
  key: string;
  kind: VenueKind;
  organizer: Address;
  place: VenueInfo;
  city?: string;
  /** Upcoming slots, soonest first. */
  slots: Ev[];
  /** Films showing (cinemas). */
  films: FilmInfo[];
}

/**
 * Groups upcoming venue slots by (organizer, place id): one entry per restaurant, court or cinema.
 * Venue details come from the newest slot, so an organizer's later edits win.
 */
export function groupVenues(evs: Ev[], now: number): VenueGroup[] {
  const groups = new Map<string, VenueGroup & { newest: bigint }>();
  for (const e of evs) {
    const kind = e.meta.kind;
    const place = e.meta.place;
    if (!isVenueKind(kind) || !place || isTestEvent(e) || !isUpcoming(e, now)) continue;
    const key = `${e.rules.organizer.toLowerCase()}/${place.id}`;
    let g = groups.get(key);
    if (!g) {
      g = { key, kind, organizer: e.rules.organizer, place, city: e.meta.city, slots: [], films: [], newest: e.id };
      groups.set(key, g);
    } else if (e.id > g.newest) {
      Object.assign(g, { kind, place, city: e.meta.city ?? g.city, newest: e.id });
    }
    g.slots.push(e);
    const film = e.meta.film;
    if (film && !g.films.some((f) => f.id === film.id)) g.films.push(film);
  }
  const out = [...groups.values()].map(({ newest: _n, ...g }) => ({
    ...g,
    slots: g.slots.sort((a, b) => a.schedule.start - b.schedule.start || Number(a.id - b.id)),
  }));
  return out.sort((a, b) => a.slots[0].schedule.start - b.slots[0].schedule.start);
}

export function venueMatches(g: VenueGroup, f: { kind?: VenueKind; city?: string; query?: string }): boolean {
  if (f.kind && g.kind !== f.kind) return false;
  if (f.city) {
    const c = f.city.trim().toLowerCase();
    if (c && ![g.city, g.place.area, g.place.name].filter(Boolean).join(' ').toLowerCase().includes(c)) return false;
  }
  if (f.query) {
    const h = [g.place.name, g.place.area, g.city, g.place.about, ...(g.place.tags ?? []), ...g.films.flatMap((x) => [x.title, x.genre]), g.kind]
      .filter(Boolean)
      .join(' \u0001 ')
      .toLowerCase();
    if (!f.query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => h.includes(w))) return false;
  }
  return true;
}

// ------------------------------------------------------------------ rules in words

export const CHIP_NAMES = { sale: 'Sale chip', resale: 'Resale chip', escrow: 'Escrow chip', door: 'Door chip' } as const;
type ChipKey = keyof typeof CHIP_NAMES;

export interface RuleView {
  rule: string;
  detail: string;
  /** The TapeOut logic circuit that enforces it on chain. */
  enforcedBy: string;
}

function chipLabel(dep: Deployment, chip: ChipKey): string {
  const id = { sale: dep.saleChip, resale: dep.resaleChip, escrow: dep.escrowChip, door: dep.doorChip }[chip];
  return `${CHIP_NAMES[chip]} (TapeOut circuit #${id})`;
}

/**
 * The locked rules in plain words, each with the chip that enforces it: describeSlot for venue
 * slots, describeRules for normal events. Times are shown in `tz`.
 */
export function ruleViews(dep: Deployment, e: Ev, tz = 'UTC'): RuleView[] {
  const kind = e.meta.kind;
  const lines = isVenueKind(kind)
    ? describeSlot(
        kind,
        { ...e.rules, start: e.schedule.start, end: e.schedule.end, doorsOpen: e.schedule.doorsOpen },
        e.symbol || 'USD',
        'en',
        false, // the deposit-off-the-bill promise is the venue's word, listed separately (venuePromises)
        tz,
      )
    : describeRules(e.rules, e.symbol || 'USD', 'en');
  return lines.map((l) => ({ rule: l.title, detail: l.detail, enforcedBy: chipLabel(dep, l.chip) }));
}

/** Promises the venue makes that no chip enforces. */
export function venuePromises(e: Ev): string[] {
  return e.meta.kind === 'dining' && e.meta.place?.depositOffBill
    ? ['The restaurant takes the deposit off your bill. This is the restaurant’s promise, not a chip rule.']
    : [];
}

// ------------------------------------------------------------------ verdicts in words

/**
 * Why the Sale chip would allow or refuse `qty` tickets now. The chip's answer is the truth; this
 * reads the same public inputs it uses (window, capacity, wallet limit, cancelled) to say why.
 * `bought` is what the buyer's wallet has already bought (undefined when no buyer was given).
 */
export function explainSale(e: Ev, qty: number, now: number, allowed: boolean, bought?: number, tz = 'UTC'): string {
  const left = leftOf(e);
  const limit = e.rules.walletLimit;
  const limitNote = limit
    ? bought === undefined
      ? ` Each wallet can buy at most ${limit} in total; pass a buyer address to check a specific wallet.`
      : ` Each wallet can buy at most ${limit}; this wallet has bought ${bought}.`
    : '';
  if (allowed) {
    return `Allowed: the Sale chip would sell ${qty} ticket${qty === 1 ? '' : 's'} right now (${left} left, ${priceText(e, qty)}).${limitNote}`;
  }
  const st = saleState(e, now);
  let why: string;
  if (st === 'cancelled') why = 'the event was cancelled, so nothing sells.';
  else if (st === 'soldout') why = 'it is sold out.';
  else if (st === 'notyet') why = `sales have not opened yet; they open ${when(e.schedule.saleStart, tz)}.`;
  else if (st === 'ended') why = `sales closed ${when(e.schedule.saleEnd, tz)}.`;
  else if (limit && bought !== undefined && bought + qty > limit)
    why = `the per-wallet limit is ${limit} and this wallet has already bought ${bought}${bought < limit ? `, so it can buy ${limit - bought} more` : ''}.`;
  else if (limit && qty > limit) why = `at most ${limit} per wallet.`;
  else if (qty > left) why = `only ${left} left.`;
  else why = 'the locked rules do not allow this purchase right now.';
  return `Refused by the Sale chip: ${why}`;
}

/**
 * Why the Resale chip would allow or refuse reselling an unused ticket at `price` (token units).
 * Inputs it uses: price vs the locked cap, the resale deadline (start − cutoff), cancelled.
 */
export function explainResale(e: Ev, price: bigint, now: number, allowed: boolean, tz = 'UTC'): string {
  const cents = price / 10_000n;
  const asked = `${formatAmount(price)} ${e.symbol}`;
  const capCents = e.free ? null : maxResaleCents(e.rules.priceCents, e.rules.capCode);
  const cap = capCents === null ? null : `${formatAmount(BigInt(capCents) * 10_000n)} ${e.symbol}`;
  const deadline = e.schedule.start - e.rules.resaleCutoff;
  if (allowed) return `Allowed: the Resale chip would accept a resale at ${asked} right now (cap ${cap}, resale closes ${when(deadline, tz)}).`;
  let why: string;
  if (e.free) why = 'free tickets can never be resold.';
  else if (capCents === null) why = 'resale is switched off for this event (a ticket can only be gifted, if gifts are allowed).';
  else if (price === 0n || price % 10_000n !== 0n) why = 'the price must be a positive whole number of cents.';
  else if (cents > BigInt(capCents)) why = `${asked} is above the locked cap of ${cap}.`;
  else if (e.status.cancelled) why = 'the event was cancelled.';
  else if (now > deadline) why = `resale closed ${when(deadline, tz)}.`;
  else why = 'the locked rules do not allow this resale right now.';
  return `Refused by the Resale chip: ${why}`;
}

// ------------------------------------------------------------------ gasless purchase

export interface BuyParams {
  dep: Deployment;
  token: StableToken;
  eventId: bigint;
  qty: number;
  buyer: Address;
  /** Total price in token units. */
  value: bigint;
  validBefore: bigint;
  salt: Hex;
}

/**
 * The EIP-3009 ReceiveWithAuthorization the buyer signs for FairPass.buyWithAuthorization. Its nonce
 * is buyNonce(…), which binds the payment to this event, quantity, buyer and salt: the relayer
 * cannot redirect it to anything else.
 */
export function buyTypedData(p: BuyParams) {
  return {
    domain: tokenDomain(p.token, p.dep.chainId),
    types: RECEIVE_WITH_AUTHORIZATION_TYPES,
    primaryType: 'ReceiveWithAuthorization' as const,
    message: {
      from: p.buyer,
      to: p.dep.fairpass,
      value: p.value,
      validAfter: 0n,
      validBefore: p.validBefore,
      nonce: buyNonce(p.dep.fairpass, p.eventId, p.qty, p.buyer, p.salt, p.dep.chainId),
    },
  };
}
export type BuyTypedData = ReturnType<typeof buyTypedData>;

/** The typed data as plain JSON (uint256 as decimal strings), ready for any EIP-712 signer. */
export function typedDataJson(td: BuyTypedData) {
  const m = td.message;
  return {
    domain: td.domain,
    types: td.types,
    primaryType: td.primaryType,
    message: { ...m, value: m.value.toString(), validAfter: m.validAfter.toString(), validBefore: m.validBefore.toString() },
  };
}

/** The EIP712Domain type, for signers that want it listed (raw eth_signTypedData_v4). */
export const EIP712_DOMAIN_TYPE = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
] as const;

/**
 * Splits a signature into the v/r/s FairPass passes to the token. Accepts 65-byte signatures with
 * v = 27/28 or 0/1, and 64-byte EIP-2098 compact signatures. v always comes out as 27 or 28.
 */
export function splitSignature(sig: Hex): { v: number; r: Hex; s: Hex } {
  if (!/^0x[0-9a-fA-F]*$/.test(sig)) throw new Error('Signature must be 0x-prefixed hex.');
  const hexLen = sig.length - 2;
  if (hexLen === 128) {
    const full = compactSignatureToSignature(parseCompactSignature(sig));
    return { v: Number(full.yParity) + 27, r: full.r, s: full.s };
  }
  if (hexLen !== 130) throw new Error('Signature must be 65 bytes (or 64 bytes, EIP-2098 compact).');
  const { r, s, v, yParity } = parseSignature(sig);
  const parity = yParity ?? (v === 28n ? 1 : 0);
  return { v: parity + 27, r, s };
}
