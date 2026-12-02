// Venues (restaurants, courts, cinemas) and films, assembled from their time slots. Each slot is a
// FairPass event whose metadata names its venue (and film), so grouping is pure and cheap.
import { useQuery } from '@tanstack/react-query';
import type { Address } from 'viem';
import { isVenueKind, type FilmInfo, type VenueInfo, type VenueKind } from '@fairpass/shared';
import { fp, publicClient } from './client';
import { fetchEvent, isTestEvent, saleState, useEvents, type EventData } from './data';

/** One shared catalogue for every list: the newest events, slots included. */
export const CATALOG_SIZE = 300;
export const useCatalog = () => useEvents(CATALOG_SIZE);

export interface Venue {
  key: string;
  organizer: Address;
  kind: VenueKind;
  place: VenueInfo;
  city?: string;
  /** Every slot of the venue we know, sorted by start. */
  slots: EventData[];
}

export interface Film {
  film: FilmInfo;
  shows: EventData[];
}

export const venueKey = (organizer: string, placeId: string) => `${organizer.toLowerCase()}/${placeId}`;
export const venuePath = (v: { organizer: string; place: { id: string } }, slot?: bigint) =>
  `/v/${v.organizer}/${v.place.id}${slot ? `?slot=${slot}` : ''}`;

export const isSlot = (e: EventData) => isVenueKind(e.meta.kind);
export const isPlainEvent = (e: EventData) => !isSlot(e);
export const slotLeft = (e: EventData) => Math.max(0, e.rules.capacity - e.status.sold);
export const isBookable = (e: EventData, now: number) => saleState(e, now) === 'open';

/** Groups venue slots by organizer + venue id. The newest slot's details describe the venue. */
export function venuesFrom(events: EventData[], kind?: VenueKind): Venue[] {
  const map = new Map<string, Venue>();
  const newestFirst = [...events].sort((a, b) => (a.id > b.id ? -1 : 1));
  for (const e of newestFirst) {
    const k = e.meta.kind;
    if (!isVenueKind(k) || !e.meta.place || isTestEvent(e) || (kind && k !== kind)) continue;
    const key = venueKey(e.rules.organizer, e.meta.place.id);
    let v = map.get(key);
    if (!v) {
      v = { key, organizer: e.rules.organizer, kind: k, place: e.meta.place, city: e.meta.city, slots: [] };
      map.set(key, v);
    }
    v.slots.push(e);
  }
  for (const v of map.values()) v.slots.sort((a, b) => a.schedule.start - b.schedule.start);
  return [...map.values()];
}

/** Screenings grouped by film, across cinemas. */
export function filmsFrom(events: EventData[]): Film[] {
  const map = new Map<string, Film>();
  for (const e of events) {
    if (e.meta.kind !== 'movie' || !e.meta.film || isTestEvent(e)) continue;
    const f = map.get(e.meta.film.id) ?? { film: e.meta.film, shows: [] };
    f.shows.push(e);
    map.set(e.meta.film.id, f);
  }
  for (const f of map.values()) f.shows.sort((a, b) => a.schedule.start - b.schedule.start);
  return [...map.values()];
}

/** Upcoming, not cancelled slots, soonest first. */
export const upcomingSlots = (slots: EventData[], now: number) =>
  slots.filter((s) => !s.status.cancelled && s.schedule.end > now).sort((a, b) => a.schedule.start - b.schedule.start);

/** The first `n` slots someone could book right now. */
export const nextOpen = (slots: EventData[], now: number, n = 4) => slots.filter((s) => isBookable(s, now) && slotLeft(s) > 0).slice(0, n);

/** All slots of one venue, read straight from the organizer's events (not limited to the catalogue). */
export function useVenue(organizer: string | undefined, placeId: string | undefined) {
  const ok = !!organizer && /^0x[0-9a-fA-F]{40}$/.test(organizer) && !!placeId;
  return useQuery({
    queryKey: ['venue', organizer?.toLowerCase(), placeId],
    enabled: ok,
    refetchInterval: 20_000,
    queryFn: async (): Promise<Venue | null> => {
      const ids = await publicClient.readContract({ ...fp(), functionName: 'eventsOf', args: [organizer as Address] });
      // The newest 240 events of this organizer cover weeks of slots.
      const recent = [...ids].reverse().slice(0, 240);
      const evs = (await Promise.allSettled(recent.map(fetchEvent))).flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
      const mine = evs.filter((e) => e.meta.place?.id === placeId);
      return venuesFrom(mine)[0] ?? null;
    },
  });
}

/** Venues of one organizer (for the dashboard). */
export function useMyVenues(organizer: Address | undefined) {
  return useQuery({
    queryKey: ['myVenues', organizer],
    enabled: !!organizer,
    queryFn: async () => {
      const ids = await publicClient.readContract({ ...fp(), functionName: 'eventsOf', args: [organizer!] });
      const recent = [...ids].reverse().slice(0, 240);
      const evs = (await Promise.allSettled(recent.map(fetchEvent))).flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
      return venuesFrom(evs);
    },
  });
}

// ------------------------------------------------------------------ days

/** Local midnight (unix seconds) of the day containing `unix`. */
export function dayStart(unix: number): number {
  const d = new Date(unix * 1000);
  d.setHours(0, 0, 0, 0);
  return Math.floor(d.getTime() / 1000);
}

/** The distinct days (local midnights) on which these slots start, ascending. */
export const daysOf = (slots: EventData[]) => [...new Set(slots.map((s) => dayStart(s.schedule.start)))].sort((a, b) => a - b);

export function dayLabel(dayUnix: number, now: number, lang: 'en' | 'zh'): string {
  const today = dayStart(now);
  if (dayUnix === today) return lang === 'zh' ? '今天' : 'Today';
  if (dayUnix === today + 86_400) return lang === 'zh' ? '明天' : 'Tomorrow';
  return new Date(dayUnix * 1000).toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

export const timeLabel = (unix: number, lang: 'en' | 'zh') =>
  new Date(unix * 1000).toLocaleTimeString(lang === 'zh' ? 'zh-CN' : 'en-GB', { hour: '2-digit', minute: '2-digit' });

// ------------------------------------------------------------------ city

const CITY_KEY = 'fairpass:city';
export const readCity = () => {
  try {
    return localStorage.getItem(CITY_KEY) ?? '';
  } catch {
    return '';
  }
};
export const saveCity = (c: string) => {
  try {
    localStorage.setItem(CITY_KEY, c);
  } catch {
    /* private mode */
  }
};
/** Cities that have something on, most listings first. */
export function citiesOf(events: EventData[]): string[] {
  const n = new Map<string, number>();
  for (const e of events) {
    const c = e.meta.city?.trim();
    if (c && !isTestEvent(e)) n.set(c, (n.get(c) ?? 0) + 1);
  }
  return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
}
export const inCity = (e: EventData, city: string) => !city || (e.meta.city ?? '').toLowerCase() === city.toLowerCase() || (!!e.meta.online && city === 'online');

/** The ticket colour class: the venue kind for slots, the category for events. */
export const catOf = (e: EventData) =>
  e.meta.kind === 'dining' ? 'cat-dining' : e.meta.kind === 'play' ? 'cat-play' : e.meta.kind === 'movie' ? 'cat-movie' : `cat-${e.meta.category ?? 'other'}`;
