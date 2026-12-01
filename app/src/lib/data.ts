// Chain reads, normalized for the UI, plus the react-query hooks that use them.
import { useQuery } from '@tanstack/react-query';
import { erc20Abi, parseAbiItem, type Address } from 'viem';
import { tokenByAddress, ZERO, type RulesLike, type StableToken } from '@fairpass/shared';
import { deployment } from '../env';
import { fp, publicClient, relayerHealthy, tickets } from './client';
import { useEffect, useState } from 'react';

export type Category = 'meetup' | 'concert' | 'workshop' | 'sports' | 'other';
export const CATEGORIES: Category[] = ['meetup', 'concert', 'workshop', 'sports', 'other'];

/** Organizer-supplied metadata. Untrusted: every field is coerced and length-capped here. */
export interface EventMeta {
  description: string;
  venue: string;
  city?: string;
  online?: boolean;
  link?: string;
  image?: string;
  category?: Category;
  lang?: 'en' | 'zh';
  /** Optional display name the organizer typed. Plain metadata: the address is the real identity. */
  organizer?: string;
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const httpsUrl = (v: unknown) => {
  const s = str(v, 512).trim();
  try {
    const u = new URL(s);
    return u.protocol === 'https:' ? u.toString() : undefined;
  } catch {
    return undefined;
  }
};

export function parseMeta(raw: string): EventMeta {
  let j: Record<string, unknown> = {};
  try {
    const v = JSON.parse(raw);
    if (v && typeof v === 'object' && !Array.isArray(v)) j = v as Record<string, unknown>;
  } catch {
    /* not JSON: treat the whole string as a description */
    return { description: str(raw, 4096), venue: '' };
  }
  const cat = str(j.category, 16) as Category;
  return {
    description: str(j.description, 4096),
    venue: str(j.venue, 160),
    city: str(j.city, 80) || undefined,
    online: j.online === true,
    link: httpsUrl(j.link),
    image: httpsUrl(j.image),
    category: CATEGORIES.includes(cat) ? cat : undefined,
    lang: j.lang === 'zh' ? 'zh' : j.lang === 'en' ? 'en' : undefined,
    organizer: str(j.organizer, 80).trim() || undefined,
  };
}

/** Events titled "[test] …" are rehearsal events: reachable by URL and on the organizer's
 *  dashboard, but left out of public lists. */
export const isTestEvent = (e: { title: string }) => /^\s*\[test\]/i.test(e.title);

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

export interface EventData {
  id: bigint;
  rules: Rules;
  schedule: Schedule;
  status: Status;
  title: string;
  rawMetadata: string;
  meta: EventMeta;
  free: boolean;
  token?: StableToken;
  symbol: string;
  /** Face value in token units. */
  price: bigint;
}

export async function fetchEvent(id: bigint): Promise<EventData> {
  const [rules, schedule, status, title, rawMetadata] = (await publicClient.readContract({
    ...fp(),
    functionName: 'getEvent',
    args: [id],
  })) as unknown as [Rules, Schedule, Status, string, string];
  const free = rules.token.toLowerCase() === ZERO;
  const token = free ? undefined : tokenByAddress(rules.token);
  return {
    id,
    rules,
    schedule,
    status,
    title,
    rawMetadata,
    meta: parseMeta(rawMetadata),
    free,
    token,
    symbol: token?.symbol ?? (free ? '' : 'USD'),
    price: BigInt(rules.priceCents) * 10_000n,
  };
}

export const useEventCount = () =>
  useQuery({
    queryKey: ['eventCount'],
    queryFn: () => publicClient.readContract({ ...fp(), functionName: 'eventCount' }),
    refetchInterval: 30_000,
  });

export const useEvent = (id: bigint | undefined) =>
  useQuery({
    queryKey: ['event', id?.toString()],
    queryFn: () => fetchEvent(id!),
    enabled: id !== undefined && id > 0n,
    refetchInterval: 20_000,
  });

/** The newest `limit` events, newest first. */
export const useEvents = (limit = 120) => {
  const count = useEventCount();
  const q = useQuery({
    queryKey: ['events', count.data?.toString(), limit],
    enabled: count.data !== undefined,
    queryFn: async () => {
      const n = Number(count.data ?? 0n);
      const ids: bigint[] = [];
      for (let i = n; i >= 1 && ids.length < limit; i--) ids.push(BigInt(i));
      const out = await Promise.allSettled(ids.map(fetchEvent));
      return out.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    },
  });
  // A disabled query reports isLoading = false, so without this the lists would say
  // "No upcoming events yet" while the event count is still on its way from the chain.
  return { ...q, isLoading: q.isLoading || count.isPending, isError: q.isError || count.isError };
};

export const useEventsOf = (organizer: Address | undefined) =>
  useQuery({
    queryKey: ['eventsOf', organizer],
    enabled: !!organizer,
    queryFn: async () => {
      const ids = await publicClient.readContract({ ...fp(), functionName: 'eventsOf', args: [organizer!] });
      const evs = await Promise.all([...ids].reverse().map(fetchEvent));
      return evs;
    },
  });

export interface TicketData {
  id: bigint;
  eventId: bigint;
  holder: Address;
  refundValue: bigint;
  used: boolean;
  listedPrice: bigint;
}

export async function fetchTicket(id: bigint): Promise<TicketData> {
  const [eventId, holder, refundValue, used, listedPrice] = await publicClient.readContract({
    ...fp(),
    functionName: 'getTicket',
    args: [id],
  });
  return { id, eventId, holder, refundValue, used, listedPrice };
}

export const useTicket = (id: bigint | undefined) =>
  useQuery({
    queryKey: ['ticket', id?.toString()],
    enabled: id !== undefined,
    queryFn: () => fetchTicket(id!),
    refetchInterval: 15_000,
    retry: false,
  });

export const useMyTickets = (holder: Address | undefined) =>
  useQuery({
    queryKey: ['myTickets', holder],
    enabled: !!holder,
    refetchInterval: 20_000,
    queryFn: async () => {
      const ids = await publicClient.readContract({ ...tickets(), functionName: 'ticketsOf', args: [holder!] });
      const ts = await Promise.all(ids.map(fetchTicket));
      const eventIds = [...new Set(ts.map((t) => t.eventId.toString()))].map(BigInt);
      const evs = await Promise.all(eventIds.map(fetchEvent));
      const byId = new Map(evs.map((e) => [e.id.toString(), e]));
      return ts.map((t) => ({ ticket: t, event: byId.get(t.eventId.toString())! }));
    },
  });

export const useListings = () =>
  useQuery({
    queryKey: ['listings'],
    refetchInterval: 20_000,
    queryFn: async () => {
      const [ids] = await publicClient.readContract({ ...fp(), functionName: 'activeListings', args: [0n, 200n] });
      const ts = await Promise.all(ids.map(fetchTicket));
      const eventIds = [...new Set(ts.map((t) => t.eventId.toString()))].map(BigInt);
      const evs = await Promise.all(eventIds.map(fetchEvent));
      const byId = new Map(evs.map((e) => [e.id.toString(), e]));
      const sellers = await Promise.all(
        ids.map((id) => publicClient.readContract({ ...fp(), functionName: 'listingOf', args: [id] })),
      );
      return ts.map((t, i) => ({ ticket: t, event: byId.get(t.eventId.toString())!, seller: sellers[i][0] }));
    },
  });

export const useTokenBalance = (token: Address | undefined, owner: Address | undefined) =>
  useQuery({
    queryKey: ['balance', token, owner],
    enabled: !!token && !!owner,
    refetchInterval: 15_000,
    queryFn: () => publicClient.readContract({ address: token!, abi: erc20Abi, functionName: 'balanceOf', args: [owner!] }),
  });

export const useOkbBalance = (owner: Address | undefined) =>
  useQuery({
    queryKey: ['okb', owner],
    enabled: !!owner,
    refetchInterval: 20_000,
    queryFn: () => publicClient.getBalance({ address: owner! }),
  });

export const useRelayerUp = () =>
  useQuery({ queryKey: ['relayerUp'], queryFn: relayerHealthy, refetchInterval: 30_000, staleTime: 20_000 });

/** When the rules were locked: the block time of the EventCreated log (null if logs are unavailable). */
export const useCreatedAt = (id: bigint | undefined) =>
  useQuery({
    queryKey: ['createdAt', id?.toString()],
    enabled: id !== undefined,
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      try {
        const logs = await publicClient.getLogs({
          address: deployment.fairpass,
          event: parseAbiItem(
            'event EventCreated(uint256 indexed eventId, address indexed organizer, address token, uint256 price, uint32 capacity, uint32 start, string title)',
          ),
          args: { eventId: id },
          fromBlock: BigInt(deployment.block),
        });
        if (!logs[0]?.blockNumber) return null;
        const b = await publicClient.getBlock({ blockNumber: logs[0].blockNumber });
        return Number(b.timestamp);
      } catch {
        return null;
      }
    },
  });

// ------------------------------------------------------------------ chain clock

let offset = 0; // chain time - local time, seconds (anvil forks can be warped)
let synced = false;
async function syncClock() {
  try {
    const b = await publicClient.getBlock();
    offset = Number(b.timestamp) - Date.now() / 1000;
    // a block only lands every few seconds: never let the clock run behind the wall clock by much
    if (Math.abs(offset) < 30) offset = 0;
    synced = true;
  } catch {
    /* keep the last offset */
  }
}

export const chainNow = () => Math.floor(Date.now() / 1000 + offset);

/** Chain time in seconds, re-rendering every `everyMs`. */
export function useNow(everyMs = 15_000): number {
  const [now, setNow] = useState(chainNow);
  useEffect(() => {
    let alive = true;
    if (!synced) syncClock().then(() => alive && setNow(chainNow()));
    const id = setInterval(() => setNow(chainNow()), everyMs);
    const sync = setInterval(syncClock, 60_000);
    return () => {
      alive = false;
      clearInterval(id);
      clearInterval(sync);
    };
  }, [everyMs]);
  return now;
}

export type SaleState = 'cancelled' | 'soldout' | 'notyet' | 'open' | 'ended';
export function saleState(e: EventData, now: number): SaleState {
  if (e.status.cancelled) return 'cancelled';
  if (e.status.sold >= e.rules.capacity) return 'soldout';
  if (now < e.schedule.saleStart) return 'notyet';
  if (now > e.schedule.saleEnd) return 'ended';
  return 'open';
}

export const isPast = (e: EventData, now: number) => now > e.schedule.end;

// Ticket status lives in ./status.ts (one model for the card and the ticket page).

