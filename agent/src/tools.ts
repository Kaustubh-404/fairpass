// The MCP tools. Every result carries a short text summary for people (and models), the same data
// as JSON text, and as structuredContent. No tool ever takes or stores a private key.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import * as z from 'zod';
import { encodeFunctionData, getAddress, isAddress, recoverTypedDataAddress, zeroAddress, type Address, type Hex } from 'viem';
import {
  chainFor,
  createRelayClient,
  explainError,
  FairPassAbi,
  formatAmount,
  isTestnet,
  maxResaleCents,
  parseAmount,
  randomSalt,
  VENUE_KINDS,
  type Kind,
} from '@fairpass/shared';
import { SCAN, type Chain } from './chain.ts';
import {
  bookingLink,
  buyTypedData,
  EIP712_DOMAIN_TYPE,
  explainResale,
  explainSale,
  groupVenues,
  isOpenSlot,
  isTestEvent,
  iso,
  leftOf,
  makeLinks,
  parseWhen,
  priceText,
  ruleViews,
  saleState,
  searchEvents,
  span,
  splitSignature,
  typedDataJson,
  venueMatches,
  venuePromises,
  when,
  type Ev,
  type Links,
  type VenueGroup,
} from './logic.ts';

export const VERSION = '0.1.0';

export const INSTRUCTIONS = `FairPass sells event tickets and venue bookings (restaurant tables, sports courts, cinema seats) on X Layer.
Each event's rules (sale window and limits, resale price cap, refunds, payout escrow, single-use entry) are locked on chain and enforced by TapeOut logic chips, so neither you nor the organizer can bend them.
Typical flow: search or list_venues -> get_event (explain the locked rules to the person) -> check_rules (ask the chips if a purchase or resale price would be allowed) -> book (gives the person a link to confirm in their own wallet).
Only if you control your own wallet: prepare_purchase -> sign the typed data -> submit_purchase. Never ask a person for a private key or seed phrase.`;

// ------------------------------------------------------------------ input schemas

const eventIdArg = z
  .union([z.number().int().positive(), z.string().regex(/^[1-9]\d{0,19}$/)])
  .describe('FairPass event id, from search or list_venues (e.g. 12). A venue time slot is also an event id.');
const addressArg = (what: string) =>
  z.string().regex(/^0x[0-9a-fA-F]{40}$/, 'Expected a 0x-prefixed 20-byte address').describe(what);
const qtyArg = z.number().int().min(1).max(20);
const isoDate = (what: string) =>
  z
    .string()
    .refine((s) => !Number.isNaN(Date.parse(s)), 'Use an ISO date like 2026-12-24 or 2026-12-24T19:00:00Z')
    .describe(what);

const toId = (v: number | string) => BigInt(v);
function toAddress(v: string, what = 'address'): Address {
  // Strict: a mixed-case address must carry a valid checksum (catches typos); all-lowercase is fine.
  if (!isAddress(v)) throw new Error(`The ${what} ${v} has an invalid checksum. Check it, or pass it in lowercase.`);
  return getAddress(v);
}

// ------------------------------------------------------------------ results

interface Out {
  summary: string;
  data: Record<string, unknown>;
  isError?: boolean;
}

function toResult(o: Out): CallToolResult {
  return {
    content: [
      { type: 'text', text: o.summary },
      { type: 'text', text: JSON.stringify(o.data) },
    ],
    structuredContent: o.data,
    ...(o.isError ? { isError: true } : {}),
  };
}

async function wrap(fn: () => Promise<Out>): Promise<CallToolResult> {
  try {
    return toResult(await fn());
  } catch (e) {
    return { content: [{ type: 'text', text: explainError(e) }], isError: true };
  }
}

// ------------------------------------------------------------------ views

const LEFT_WORD: Record<Kind, string> = { event: 'tickets', dining: 'tables', play: 'courts', movie: 'seats' };
const KIND_WORD: Record<Kind, string> = { event: 'event', dining: 'restaurant table', play: 'court booking', movie: 'screening' };
const VENUE_WORD = { dining: 'restaurant', play: 'court', movie: 'cinema' } as const;
const STATE_WORD = { open: 'on sale', notyet: 'not on sale yet', ended: 'sales closed', soldout: 'sold out', cancelled: 'cancelled' } as const;

const venueName = (e: Ev) => e.meta.place?.name ?? (e.meta.venue || undefined);

function eventView(e: Ev, now: number, l: Links) {
  return {
    eventId: Number(e.id),
    kind: e.meta.kind,
    title: e.title,
    venue: venueName(e),
    area: e.meta.place?.area,
    city: e.meta.city,
    online: e.meta.online || undefined,
    film: e.meta.film?.title,
    start: iso(e.schedule.start),
    startUnix: e.schedule.start,
    end: iso(e.schedule.end),
    price: e.free ? 'Free' : formatAmount(e.price),
    symbol: e.free ? undefined : e.symbol,
    priceIs: e.meta.kind === 'dining' ? 'deposit that holds one table' : undefined,
    left: leftOf(e),
    capacity: e.rules.capacity,
    saleState: saleState(e, now),
    link: bookingLink(l, e),
  };
}

/** One line per event: "#3 Title · Tue 15 Dec 2026, 19:30 UTC · Hall B · 10.00 tUSD · 199 tickets left". */
function eventLine(e: Ev, now: number, tz: string): string {
  const where = [venueName(e), e.meta.city].filter(Boolean).join(', ');
  const st = saleState(e, now);
  const price = e.meta.kind === 'dining' && !e.free ? `${priceText(e)} deposit` : priceText(e);
  const film = e.meta.film && !e.title.includes(e.meta.film.title) ? ` (${e.meta.film.title})` : '';
  return [
    `#${e.id} ${e.title}${film}`,
    when(e.schedule.start, tz),
    where,
    price,
    `${leftOf(e)} ${LEFT_WORD[e.meta.kind]} left${st === 'open' ? '' : ` (${STATE_WORD[st]})`}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

function venueView(g: VenueGroup, now: number, l: Links, slots: number) {
  const open = g.slots.filter((s) => isOpenSlot(s, now));
  const symbol = g.slots[0]?.symbol || 'USD';
  return {
    name: g.place.name,
    kind: g.kind,
    type: VENUE_WORD[g.kind],
    area: g.place.area,
    city: g.city,
    tags: g.place.tags,
    costForTwo: g.place.costForTwo ? `${g.place.costForTwo} ${symbol}` : undefined,
    depositOffBill: g.place.depositOffBill || undefined,
    about: g.place.about,
    organizer: g.organizer,
    placeId: g.place.id,
    link: g.kind === 'movie' ? undefined : l.venue(g.organizer, g.place.id),
    payBillLink: g.kind === 'dining' ? l.pay(g.organizer, g.place.id) : undefined,
    films: g.kind === 'movie' ? g.films.map((f) => ({ ...f, link: l.film(f.id) })) : undefined,
    openSlots: open.length,
    nextSlots: open.slice(0, slots).map((s) => ({
      eventId: Number(s.id),
      start: iso(s.schedule.start),
      startUnix: s.schedule.start,
      left: leftOf(s),
      price: s.free ? 'Free' : formatAmount(s.price),
      film: s.meta.film?.title,
      link: bookingLink(l, s),
    })),
  };
}

const testnetNote = (c: Chain) =>
  isTestnet(c.dep)
    ? 'X Layer testnet: prices are in tUSD, a free test dollar from the app’s faucet; the chips run on a TapeOut-compatible stand-in.'
    : undefined;

// ------------------------------------------------------------------ tools

export function createServer(chain: Chain): McpServer {
  const cfg = chain.cfg;
  const tz = cfg.tz;
  const l = makeLinks(cfg.appUrl);
  const server = new McpServer({ name: 'fairpass', title: 'FairPass', version: VERSION }, { instructions: INSTRUCTIONS });
  const read = { readOnlyHint: true, openWorldHint: true } as const;
  const explorerTx = (hash: string) => `${chainFor(chain.dep).blockExplorers?.default.url ?? 'https://www.oklink.com/xlayer'}/tx/${hash}`;

  // ---------------------------------------------------------------- search
  server.registerTool(
    'search',
    {
      title: 'Search events and venue slots',
      description:
        'Find upcoming FairPass events and bookable venue time slots (restaurant tables = "dining", sports courts = "play", cinema screenings = "movie", everything else = "event"). ' +
        `Scans the newest ${SCAN} listings and returns upcoming, not-cancelled ones, soonest first, with price, how many are left, and a link to the FairPass app. ` +
        'For a list of restaurants, courts or cinemas with their next open times, use list_venues instead.',
      inputSchema: {
        kind: z.enum(['event', 'dining', 'play', 'movie']).optional().describe('Only this kind of listing.'),
        city: z.string().max(80).optional().describe('City or neighbourhood, matched case-insensitively against the listing’s city, venue and area.'),
        query: z
          .string()
          .max(120)
          .optional()
          .describe('Words to match (case-insensitive, all must appear) against title, venue, area, film, genre, cuisine/sport tags and category.'),
        from: isoDate('Only listings starting at or after this ISO date/time (UTC unless an offset is given).').optional(),
        to: isoDate('Only listings starting at or before this ISO date/time. A bare date includes that whole day (UTC).').optional(),
        limit: z.number().int().min(1).max(50).default(20).describe('Maximum results (default 20, max 50).'),
      },
      annotations: { title: 'Search events and venue slots', ...read },
    },
    async (a) =>
      wrap(async () => {
        const [now, scan] = await Promise.all([chain.now(), chain.newestEvents(SCAN)]);
        const f = { kind: a.kind, city: a.city, query: a.query, from: a.from ? parseWhen(a.from) : undefined, to: a.to ? parseWhen(a.to, true) : undefined };
        const { total, items } = searchEvents(scan.events, f, now, a.limit);
        const hasSlots = scan.events.some((e) => e.meta.kind !== 'event');
        const notes = [
          a.kind && a.kind !== 'event' && !hasSlots ? `No venue slots (restaurants, courts, cinemas) are listed on this deployment yet.` : undefined,
          scan.failed ? `${scan.failed} listing(s) could not be read and were skipped.` : undefined,
          testnetNote(chain),
        ].filter((x): x is string => !!x);
        const head =
          total === 0
            ? 'No upcoming listings match.'
            : `${total} upcoming listing${total === 1 ? '' : 's'} match${total === 1 ? 'es' : ''}${total > items.length ? `; showing the first ${items.length}` : ''}:`;
        return {
          summary: [head, ...items.map((e) => `- ${eventLine(e, now, tz)}`), ...notes].join('\n'),
          data: {
            results: items.map((e) => eventView(e, now, l)),
            total,
            scanned: scan.events.length,
            totalListings: scan.count,
            notes,
          },
        };
      }),
  );

  // ---------------------------------------------------------------- list_venues
  server.registerTool(
    'list_venues',
    {
      title: 'List restaurants, courts and cinemas',
      description:
        'List venues that take bookings through FairPass: restaurants (dining), sports courts and turfs (play), and cinemas (movie). ' +
        'Each venue comes with its area, city, tags (cuisines, sports or formats), typical cost for two (restaurants), its next open time slots (start, how many left, eventId) and a link. ' +
        'Pass a slot’s eventId to get_event for its rules, or to book.',
      inputSchema: {
        kind: z.enum(VENUE_KINDS).optional().describe('dining = restaurants, play = courts and turfs, movie = cinemas.'),
        city: z.string().max(80).optional().describe('City or area, case-insensitive.'),
        query: z.string().max(120).optional().describe('Words to match against name, area, tags, description and films (all must appear).'),
        limit: z.number().int().min(1).max(50).default(20).describe('Maximum venues (default 20).'),
        slots: z.number().int().min(1).max(20).default(6).describe('Open slots to show per venue (default 6).'),
      },
      annotations: { title: 'List restaurants, courts and cinemas', ...read },
    },
    async (a) =>
      wrap(async () => {
        const [now, scan] = await Promise.all([chain.now(), chain.newestEvents(SCAN)]);
        const all = groupVenues(scan.events, now);
        const hits = all.filter((g) => venueMatches(g, a));
        const items = hits.slice(0, a.limit);
        const lines = items.map((g) => {
          const v = venueView(g, now, l, a.slots);
          const next = v.nextSlots.length
            ? v.nextSlots.map((s) => `${when(s.startUnix, tz)} (${s.left} left, #${s.eventId})`).join('; ')
            : 'no open slots';
          return `- ${v.name} (${v.type}${v.area ? `, ${v.area}` : ''}${v.city ? `, ${v.city}` : ''}): ${next}${v.link ? ` · ${v.link}` : ''}`;
        });
        const notes = [
          all.length === 0 ? 'No venue slots (restaurants, courts, cinemas) are listed on this deployment yet.' : undefined,
          testnetNote(chain),
        ].filter((x): x is string => !!x);
        const head = hits.length === 0 ? 'No venues match.' : `${hits.length} venue${hits.length === 1 ? '' : 's'}${hits.length > items.length ? `; showing ${items.length}` : ''}:`;
        return {
          summary: [head, ...lines, ...notes].join('\n'),
          data: { venues: items.map((g) => venueView(g, now, l, a.slots)), total: hits.length, notes },
        };
      }),
  );

  // ---------------------------------------------------------------- get_event
  server.registerTool(
    'get_event',
    {
      title: 'Event or slot details and locked rules',
      description:
        'Full details of one event or venue slot: schedule, price, how many are left, sale status, and its locked rules in plain words (sale limits, resale cap, cancellation and refunds, payout escrow, door entry). ' +
        'Each rule names the TapeOut chip that enforces it on chain; nobody, including the organizer, can change them after creation. Explain these to the person before they book.',
      inputSchema: { eventId: eventIdArg },
      annotations: { title: 'Event details and locked rules', ...read },
    },
    async (a) =>
      wrap(async () => {
        const id = toId(a.eventId);
        const [e, now] = await Promise.all([chain.getEvent(id), chain.now()]);
        const s = e.schedule;
        const st = saleState(e, now);
        const rules = ruleViews(chain.dep, e, tz);
        const promises = venuePromises(e);
        const p = e.meta.place;
        const f = e.meta.film;
        const postponed = s.start !== s.originalStart;
        const notes = [
          isTestEvent(e) ? 'This is a rehearsal event ("[test]"); it is not listed publicly.' : undefined,
          e.status.cancelled ? 'This event was cancelled. Ticket holders can refund in full.' : undefined,
          postponed ? `Postponed from ${when(s.originalStart, tz)} (${e.status.delayDays} day(s)).` : undefined,
          testnetNote(chain),
        ].filter((x): x is string => !!x);
        const where = [venueName(e), p?.area, e.meta.city].filter(Boolean).join(', ');
        const summary = [
          `#${e.id} ${e.title} (${KIND_WORD[e.meta.kind]}${where ? ` at ${where}` : ''})`,
          `${span(s.start, s.end, tz)} · ${e.meta.kind === 'dining' && !e.free ? `${priceText(e)} deposit` : priceText(e)} · ${leftOf(e)} of ${e.rules.capacity} ${LEFT_WORD[e.meta.kind]} left · ${STATE_WORD[st]}`,
          'Locked rules:',
          ...rules.map((r) => `- ${r.rule}: ${r.detail} [${r.enforcedBy}]`),
          ...promises.map((x) => `- ${x}`),
          `Book: ${bookingLink(l, e)}`,
          ...notes,
        ].join('\n');
        return {
          summary,
          data: {
            ...eventView(e, now, l),
            description: e.meta.description.slice(0, 1500) || undefined,
            category: e.meta.category,
            organizer: { address: e.rules.organizer, name: e.meta.organizer },
            place: p ? { ...p, link: e.meta.kind === 'movie' ? undefined : l.venue(e.rules.organizer, p.id) } : undefined,
            filmDetails: f ? { ...f, link: l.film(f.id) } : undefined,
            schedule: {
              saleStart: iso(s.saleStart),
              saleEnd: iso(s.saleEnd),
              doorsOpen: iso(s.doorsOpen),
              start: iso(s.start),
              end: iso(s.end),
              originalStart: postponed ? iso(s.originalStart) : undefined,
            },
            status: { sold: e.status.sold, checkedIn: e.status.checkedIn, refunded: e.status.refunded, cancelled: e.status.cancelled },
            walletLimit: e.rules.walletLimit || undefined,
            token: e.free ? undefined : e.rules.token,
            rules,
            venuePromises: promises.length ? promises : undefined,
            links: {
              book: bookingLink(l, e),
              event: l.event(e.id),
              film: f ? l.film(f.id) : undefined,
              payBill: e.meta.kind === 'dining' && p ? l.pay(e.rules.organizer, p.id) : undefined,
            },
            notes,
          },
        };
      }),
  );

  // ---------------------------------------------------------------- check_rules
  server.registerTool(
    'check_rules',
    {
      title: 'Ask the chips',
      description:
        'Ask the on-chain rule chips directly, for free (a read, no transaction): would buying `qty` tickets be allowed right now (Sale chip: sale window, capacity, per-wallet limit, cancellation)? ' +
        'Pass `buyer` to check a specific wallet’s per-wallet limit. If `resalePrice` is given, also asks the Resale chip whether reselling a ticket at that price would be allowed (price cap and resale deadline). ' +
        'Returns the chips’ yes/no verdicts with the reason in words.',
      inputSchema: {
        eventId: eventIdArg,
        qty: qtyArg.default(1).describe('Tickets to buy (1-20, default 1).'),
        buyer: addressArg('Wallet that would buy. Omit to check without a specific wallet.').optional(),
        resalePrice: z
          .string()
          .regex(/^\d{1,9}(\.\d{1,2})?$/, 'Use a decimal amount like "22.50" (whole cents)')
          .optional()
          .describe('A resale price per ticket in token units, e.g. "22.50" (stablecoin dollars, whole cents).'),
      },
      annotations: { title: 'Ask the chips', ...read },
    },
    async (a) =>
      wrap(async () => {
        const id = toId(a.eventId);
        const buyer = a.buyer ? toAddress(a.buyer, 'buyer') : undefined;
        const resaleUnits = a.resalePrice ? parseAmount(a.resalePrice) : undefined;
        const [e, now, allowed, bought, resaleOk] = await Promise.all([
          chain.getEvent(id),
          chain.now(),
          chain.previewSale(id, a.qty, buyer ?? zeroAddress),
          buyer ? chain.boughtBy(id, buyer) : Promise.resolve(undefined),
          resaleUnits !== undefined ? chain.previewResalePrice(id, resaleUnits) : Promise.resolve(undefined),
        ]);
        const sale = { allowed, qty: a.qty, buyer: buyer ?? null, alreadyBought: bought, explanation: explainSale(e, a.qty, now, allowed, bought, tz) };
        const capCents = e.free ? null : maxResaleCents(e.rules.priceCents, e.rules.capCode);
        const resale =
          resaleUnits !== undefined && resaleOk !== undefined
            ? {
                allowed: resaleOk,
                price: formatAmount(resaleUnits),
                cap: capCents === null ? null : formatAmount(BigInt(capCents) * 10_000n),
                symbol: e.symbol || undefined,
                closes: capCents === null ? undefined : iso(e.schedule.start - e.rules.resaleCutoff),
                explanation: explainResale(e, resaleUnits, now, resaleOk, tz),
              }
            : undefined;
        return {
          summary: [`#${e.id} ${e.title}`, sale.explanation, resale?.explanation].filter(Boolean).join('\n'),
          data: { eventId: Number(id), title: e.title, sale, resale, checkedAt: iso(now) },
        };
      }),
  );

  // ---------------------------------------------------------------- book
  server.registerTool(
    'book',
    {
      title: 'Book (link for the person to confirm)',
      description:
        'Prepare a booking for a person: returns the FairPass app link where they confirm and pay in their own wallet, the price summary, and the locked rules they agree to. ' +
        'This tool never takes keys and never spends money; the person stays in control. Use this whenever you are acting for a person (not for your own agent wallet).',
      inputSchema: {
        eventId: eventIdArg,
        qty: qtyArg.default(1).describe('How many tickets or seats (1-20, default 1). Restaurant tables and courts are one per wallet per slot.'),
      },
      annotations: { title: 'Book via the app', ...read },
    },
    async (a) =>
      wrap(async () => {
        const id = toId(a.eventId);
        const [e, now, allowed] = await Promise.all([chain.getEvent(id), chain.now(), chain.previewSale(id, a.qty, zeroAddress)]);
        const link = bookingLink(l, e);
        const rules = ruleViews(chain.dep, e, tz);
        const promises = venuePromises(e);
        const verdict = explainSale(e, a.qty, now, allowed, undefined, tz);
        const limit = e.rules.walletLimit;
        const unit = e.meta.kind === 'dining' ? 'table' : e.meta.kind === 'play' ? 'court slot' : e.meta.kind === 'movie' ? 'seat' : 'ticket';
        const what = e.free
          ? `${a.qty} free ${unit}${a.qty === 1 ? '' : 's'}`
          : `${a.qty} × ${priceText(e)} = ${priceText(e, a.qty)}${e.meta.kind === 'dining' ? ' deposit' : ''}`;
        const warnings = [
          limit && a.qty > limit ? `The rules allow at most ${limit} per wallet.` : undefined,
          !allowed ? verdict : undefined,
          saleState(e, now) === 'soldout' ? `Sold out. Resold tickets, if any, are on ${l.market()}.` : undefined,
        ].filter((x): x is string => !!x);
        const steps = [
          `Open ${link}`,
          `Choose ${a.qty} ${unit}${a.qty === 1 ? '' : 's'} and connect a wallet.`,
          e.free ? 'Claim: the app can sponsor the gas.' : 'Pay: the app can make it gas-free (the person signs a payment authorization and the FairPass relayer pays the gas), or pay from the wallet directly.',
          'The ticket arrives in the wallet and shows under My tickets.',
        ];
        const summary = [
          `Booking #${e.id} ${e.title}, ${when(e.schedule.start, tz)}: ${what}.`,
          ...warnings,
          `To book, the person opens ${link} and confirms in their own wallet.`,
          'By booking they agree to these locked rules:',
          ...rules.map((r) => `- ${r.rule}: ${r.detail}`),
          ...promises.map((x) => `- ${x}`),
          testnetNote(chain),
        ]
          .filter(Boolean)
          .join('\n');
        return {
          summary,
          data: {
            eventId: Number(id),
            title: e.title,
            kind: e.meta.kind,
            start: iso(e.schedule.start),
            link,
            qty: a.qty,
            free: e.free,
            unitPrice: e.free ? 'Free' : formatAmount(e.price),
            total: e.free ? 'Free' : formatAmount(e.price * BigInt(a.qty)),
            symbol: e.free ? undefined : e.symbol,
            saleCheck: { allowed, explanation: verdict },
            rules,
            venuePromises: promises.length ? promises : undefined,
            steps,
            warnings,
            notes: [testnetNote(chain)].filter(Boolean),
          },
        };
      }),
  );

  // ---------------------------------------------------------------- prepare_purchase
  server.registerTool(
    'prepare_purchase',
    {
      title: 'Prepare a gasless purchase (agent’s own wallet)',
      description:
        'Only for an agent that controls its OWN wallet (an agent wallet). Never use this with a person’s keys; for people, use book. ' +
        'Checks with the Sale chip that `buyer` may buy `qty` tickets now, then returns EIP-712 typed data (an EIP-3009 ReceiveWithAuthorization on the payment stablecoin) for `buyer` to sign, plus the salt. ' +
        'The payment authorization is bound to this exact event, quantity, buyer and salt, so it cannot be redirected. Sign `typedData` with the buyer key (eth_signTypedData_v4), then call submit_purchase within the hour. ' +
        'Per-wallet limits, capacity and the sale window are enforced on chain by the Sale chip, so an agent cannot hoard tickets: purchases over the limit are refused. Free events are claimed in the app instead.',
      inputSchema: {
        eventId: eventIdArg,
        qty: qtyArg.describe('Tickets to buy (1-20; the event’s per-wallet limit applies).'),
        buyer: addressArg('The agent wallet that pays and receives the tickets. It must sign the typed data.'),
      },
      annotations: { title: 'Prepare a gasless purchase', ...read },
    },
    async (a) =>
      wrap(async () => {
        const id = toId(a.eventId);
        const buyer = toAddress(a.buyer, 'buyer');
        const [e, now, allowed, bought] = await Promise.all([
          chain.getEvent(id),
          chain.now(),
          chain.previewSale(id, a.qty, buyer),
          chain.boughtBy(id, buyer),
        ]);
        if (e.free) {
          const link = bookingLink(l, e);
          return {
            summary: `#${e.id} ${e.title} is free. Free tickets are claimed in the app (${link}) with a signed claim, not a payment; nothing to prepare here.`,
            data: { eventId: Number(id), free: true, link },
          };
        }
        if (!e.token) throw new Error(`This event is paid in a token this connector does not know (${e.rules.token}).`);
        const verdict = explainSale(e, a.qty, now, allowed, bought, tz);
        if (!allowed) return { summary: verdict, data: { eventId: Number(id), allowed: false, explanation: verdict }, isError: true };
        const value = e.price * BigInt(a.qty);
        const validBefore = BigInt(now + 3600);
        const salt = randomSalt();
        const td = buyTypedData({ dep: chain.dep, token: e.token, eventId: id, qty: a.qty, buyer, value, validBefore, salt });
        const balance = await chain.balanceOf(e.token.address, buyer).catch(() => undefined);
        const warnings = [
          balance !== undefined && balance < value
            ? `The buyer holds ${formatAmount(balance)} ${e.symbol} but needs ${formatAmount(value)} ${e.symbol}; the purchase will fail until it is funded.${isTestnet(chain.dep) ? ' On testnet, get free tUSD from the app’s faucet.' : ''}`
            : undefined,
        ].filter((x): x is string => !!x);
        return {
          summary: [
            `Ready: ${a.qty} × ${priceText(e)} = ${formatAmount(value)} ${e.symbol} for #${e.id} ${e.title}. ${verdict}`,
            ...warnings,
            `Sign typedData with ${buyer}, then call submit_purchase with eventId ${id}, qty ${a.qty}, buyer, salt ${salt}, validBefore ${validBefore} and the signature (before ${iso(Number(validBefore))}).`,
          ].join('\n'),
          data: {
            eventId: Number(id),
            qty: a.qty,
            buyer,
            salt,
            validBefore: validBefore.toString(),
            expires: iso(Number(validBefore)),
            value: value.toString(),
            amount: formatAmount(value),
            symbol: e.symbol,
            token: e.token.address,
            buyerBalance: balance === undefined ? undefined : formatAmount(balance),
            typedData: typedDataJson(td),
            eip712DomainType: EIP712_DOMAIN_TYPE,
            signing:
              'EIP-712: sign typedData with the buyer key (viem signTypedData / ethers signTypedData take it as is; for raw eth_signTypedData_v4 add eip712DomainType as types.EIP712Domain).',
            next: 'submit_purchase({ eventId, qty, buyer, salt, validBefore, signature })',
            warnings,
          },
        };
      }),
  );

  // ---------------------------------------------------------------- submit_purchase
  server.registerTool(
    'submit_purchase',
    {
      title: 'Submit a signed gasless purchase (agent’s own wallet)',
      description:
        'Second step after prepare_purchase, for an agent with its own wallet. Takes the same eventId, qty, buyer, salt and validBefore plus the buyer’s EIP-712 signature, ' +
        'checks the signature locally, asks the Sale chip again, and hands it to the FairPass relayer, which pays the gas and calls buyWithAuthorization. ' +
        'Returns the transaction hash and ticket ids, or the reason it failed. The chips enforce the per-wallet limit, capacity and sale window on chain, so a purchase beyond them is refused.',
      inputSchema: {
        eventId: eventIdArg,
        qty: qtyArg.describe('Same qty as in prepare_purchase.'),
        buyer: addressArg('Same buyer as in prepare_purchase (the signer).'),
        salt: z.string().regex(/^0x[0-9a-fA-F]{64}$/, 'Expected the 32-byte salt from prepare_purchase').describe('The salt from prepare_purchase.'),
        validBefore: z
          .union([z.number().int().positive(), z.string().regex(/^\d{1,20}$/)])
          .describe('The validBefore from prepare_purchase (unix seconds).'),
        signature: z
          .string()
          .regex(/^0x([0-9a-fA-F]{128}|[0-9a-fA-F]{130})$/, 'Expected a 65-byte (or 64-byte compact) hex signature')
          .describe('The buyer’s EIP-712 signature of typedData, 0x-prefixed hex.'),
      },
      annotations: { title: 'Submit a gasless purchase', readOnlyHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (a) =>
      wrap(async () => {
        const id = toId(a.eventId);
        const buyer = toAddress(a.buyer, 'buyer');
        const salt = a.salt as Hex;
        const validBefore = BigInt(a.validBefore);
        const [e, now] = await Promise.all([chain.getEvent(id), chain.now()]);
        if (e.free) throw new Error(`#${e.id} is free: claim it in the app (${bookingLink(l, e)}).`);
        if (!e.token) throw new Error(`This event is paid in a token this connector does not know (${e.rules.token}).`);
        if (validBefore <= BigInt(now + 30)) throw new Error('This payment authorization has expired (or is about to). Call prepare_purchase again and sign the new typed data.');
        const { v, r, s } = splitSignature(a.signature as Hex);
        const value = e.price * BigInt(a.qty);
        const td = buyTypedData({ dep: chain.dep, token: e.token, eventId: id, qty: a.qty, buyer, value, validBefore, salt });
        const signer = await recoverTypedDataAddress({ ...td, signature: { r, s, yParity: v - 27 } });
        if (signer.toLowerCase() !== buyer.toLowerCase()) {
          // A smart-contract wallet may still be valid (ERC-1271 on the token); leave that to the chain.
          const code = await chain.client.getCode({ address: buyer }).catch(() => undefined);
          if (!code || code === '0x')
            throw new Error(
              `The signature was made by ${signer}, not ${buyer}, or for different values. Sign exactly the typedData from prepare_purchase (same eventId, qty, buyer, salt and validBefore).`,
            );
        }
        const [allowed, bought] = await Promise.all([chain.previewSale(id, a.qty, buyer), chain.boughtBy(id, buyer)]);
        if (!allowed) {
          const why = explainSale(e, a.qty, now, false, bought, tz);
          return { summary: why, data: { eventId: Number(id), submitted: false, explanation: why }, isError: true };
        }
        const auth = { validAfter: '0', validBefore: validBefore.toString(), v, r, s };
        if (!cfg.relayerUrl) {
          const data = encodeFunctionData({
            abi: FairPassAbi,
            functionName: 'buyWithAuthorization',
            args: [id, a.qty, buyer, salt, { validAfter: 0n, validBefore, v, r, s }],
          });
          return {
            summary: `Nothing was submitted: this connector has no relayer (RELAYER_URL). The buyer wallet can send this transaction itself (it needs a little OKB for gas): to ${chain.dep.fairpass}, data in the result.`,
            data: { eventId: Number(id), submitted: false, reason: 'no relayer configured', tx: { to: chain.dep.fairpass, data, chainId: chain.dep.chainId } },
            isError: true,
          };
        }
        let res;
        try {
          res = await createRelayClient(cfg.relayerUrl).relay('buy', { eventId: id.toString(), qty: a.qty, buyer, salt, auth });
        } catch {
          throw new Error('The FairPass relayer is unreachable. The signed authorization is still valid until it expires; try submit_purchase again shortly.');
        }
        if (!res.ok) return { summary: `The relayer refused: ${res.error}`, data: { eventId: Number(id), submitted: false, error: res.error, code: res.code }, isError: true };
        const ticketIds = (res.ticketIds ?? []).map(Number);
        return {
          summary: [
            `Bought ${a.qty} ticket${a.qty === 1 ? '' : 's'} for #${e.id} ${e.title} (${formatAmount(value)} ${e.symbol}).`,
            `Transaction: ${explorerTx(res.txHash)}`,
            ticketIds.length ? `Tickets: ${ticketIds.map((t) => `#${t} ${l.ticket(t)}`).join(', ')}` : undefined,
          ]
            .filter(Boolean)
            .join('\n'),
          data: {
            eventId: Number(id),
            submitted: true,
            txHash: res.txHash,
            explorer: explorerTx(res.txHash),
            ticketIds,
            ticketLinks: ticketIds.map((t) => l.ticket(t)),
            paid: formatAmount(value),
            symbol: e.symbol,
          },
        };
      }),
  );

  // ---------------------------------------------------------------- my_tickets
  server.registerTool(
    'my_tickets',
    {
      title: 'Tickets held by an address',
      description:
        'Read-only: the FairPass tickets and bookings an address holds, upcoming first, with the event, start time, whether it was used at the door, whether the Escrow chip would refund it right now, and its link in the app. Needs only a public address, never a key.',
      inputSchema: {
        holder: addressArg('The wallet address that holds the tickets.'),
        limit: z.number().int().min(1).max(100).default(25).describe('Maximum tickets (default 25).'),
      },
      annotations: { title: 'Tickets held by an address', ...read },
    },
    async (a) =>
      wrap(async () => {
        const holder = toAddress(a.holder, 'holder');
        const [ids, now] = await Promise.all([chain.ticketsOf(holder), chain.now()]);
        // Newest 200 tickets at most; then upcoming first (soonest), then past (latest first).
        const newest = ids.sort((x, y) => (x > y ? -1 : x < y ? 1 : 0)).slice(0, 200);
        const tickets = await Promise.all(newest.map((t) => chain.getTicket(t)));
        const evIds = [...new Set(tickets.map((t) => t.eventId))];
        const evs = new Map((await Promise.all(evIds.map((i) => chain.getEvent(i)))).map((e) => [e.id, e]));
        const rows = tickets
          .map((t) => ({ t, e: evs.get(t.eventId)! }))
          .sort((x, y) => {
            const ux = x.e.schedule.end > now, uy = y.e.schedule.end > now;
            if (ux !== uy) return ux ? -1 : 1;
            return ux ? x.e.schedule.start - y.e.schedule.start : y.e.schedule.start - x.e.schedule.start;
          })
          .slice(0, a.limit);
        const refundable = await Promise.all(rows.map(({ t }) => chain.previewRefund(t.id).catch(() => null)));
        const items = rows.map(({ t, e }, i) => ({
          ticketId: Number(t.id),
          eventId: Number(e.id),
          title: e.title,
          kind: e.meta.kind,
          venue: venueName(e),
          start: iso(e.schedule.start),
          past: e.schedule.end <= now,
          cancelled: e.status.cancelled,
          used: t.used,
          refundableNow: refundable[i],
          refundValue: e.free ? undefined : formatAmount(t.refundValue),
          listedForResale: t.listedPrice > 0n ? formatAmount(t.listedPrice) : undefined,
          symbol: e.free ? undefined : e.symbol,
          link: l.ticket(t.id),
        }));
        const lines = items.map(
          (x) =>
            `- Ticket #${x.ticketId}: #${x.eventId} ${x.title}, ${when(Date.parse(x.start) / 1000, tz)}${x.used ? ' · used' : ''}${x.past ? ' · past' : ''}${x.cancelled ? ' · cancelled' : ''}${x.refundableNow ? ` · refundable now (${x.refundValue} ${x.symbol})` : ''}${x.listedForResale ? ` · listed at ${x.listedForResale}` : ''} · ${x.link}`,
        );
        const head = ids.length === 0 ? `${holder} holds no FairPass tickets.` : `${holder} holds ${ids.length} ticket${ids.length === 1 ? '' : 's'}${ids.length > items.length ? `; showing ${items.length}` : ''}:`;
        return { summary: [head, ...lines].join('\n'), data: { holder, total: ids.length, tickets: items } };
      }),
  );

  return server;
}
