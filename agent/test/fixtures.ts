// Test fixtures: getEvent results as viem returns them, built with the shared slot presets.
import type { Address, Hex } from 'viem';
import { diningTemplate, getDeployment, movieTemplate, playTemplate, slotMetadata, slotParams, tokensFor, ZERO } from '@fairpass/shared';
import { normalizeEvent, type Ev, type RawEvent } from '../src/logic.ts';

export const dep = getDeployment('1952');
export const tUSD = tokensFor(dep)[0];
export const NOW = 1_800_000_000;
export const ORG_A = '0x8064F337Cc280693a2c5C8d556Ca015acC803752' as Address;
export const ORG_B = '0xEe49ac04Da0D94dd47FBB3BD051Ba26b9c2D4586' as Address;
export const SALT = `0x${'ab'.repeat(32)}` as Hex;

export interface Fx {
  id: number;
  title?: string;
  metadata?: string;
  start?: number;
  organizer?: Address;
  priceCents?: number;
  capacity?: number;
  sold?: number;
  walletLimit?: number;
  capCode?: number;
  cancelled?: boolean;
  free?: boolean;
  saleStart?: number;
  saleEnd?: number;
  resaleCutoff?: number;
  length?: number;
}

/** A getEvent result as viem returns it, normalized. */
export function ev(f: Fx): Ev {
  const start = f.start ?? NOW + 86_400;
  const raw: RawEvent = [
    {
      organizer: f.organizer ?? ORG_A,
      token: f.free ? ZERO : tUSD.address,
      priceCents: f.free ? 0 : (f.priceCents ?? 1000),
      capacity: f.capacity ?? 100,
      walletLimit: f.walletLimit ?? 4,
      capCode: f.capCode ?? 1,
      giftsAllowed: true,
      selfCheckIn: false,
      royaltyBps: 0,
      attendCode: 0,
      holdSecs: 3600,
      resaleCutoff: f.resaleCutoff ?? 3600,
      thresholdDays: 1,
      voluntaryDeadline: 0,
    },
    {
      saleStart: f.saleStart ?? NOW - 86_400,
      saleEnd: f.saleEnd ?? start,
      doorsOpen: start - 1800,
      start,
      end: start + (f.length ?? 7200),
      originalStart: start,
    },
    {
      sold: f.sold ?? 0,
      checkedIn: 0,
      refunded: 0,
      delayDays: 0,
      postponeCount: 0,
      cancelled: f.cancelled ?? false,
      paidOut: false,
      partialPaid: false,
      refundWindowEnd: 0,
      escrow: 0n,
      usedValue: 0n,
    },
    f.title ?? `Event ${f.id}`,
    f.metadata ?? JSON.stringify({ venue: 'Hall B', city: 'Bengaluru', category: 'concert' }),
  ];
  return normalizeEvent(dep, BigInt(f.id), raw);
}

export const trattoria = { id: 'trattoria', name: 'Trattoria Roma', area: 'Indiranagar', tags: ['Italian', 'Pizza'], costForTwo: 60, depositOffBill: true };
export const dining = (id: number, start: number, extra: Partial<Fx> = {}, place = trattoria) => {
  const p = slotParams(diningTemplate({ deposit: 1_000_000n, tables: 6, cancelHours: 4, lateMins: 15 }), tUSD.address, start, NOW - 3600);
  return ev({
    id,
    title: `Table at ${place.name}`,
    metadata: slotMetadata({ kind: 'dining', place, city: 'Bengaluru' }),
    start,
    priceCents: 100,
    capacity: p.capacity,
    walletLimit: p.walletLimit,
    capCode: p.capCode,
    saleEnd: p.saleEnd,
    length: p.end - p.start,
    ...extra,
  });
};
export const film = { id: 'dune-3', title: 'Dune: Part Three', lang: 'English', cert: 'UA', mins: 160, genre: 'Sci-fi' };
export const cinema = { id: 'pvr-forum', name: 'PVR Forum', area: 'Koramangala', tags: ['IMAX'] };
export const movie = (id: number, start: number) => {
  const p = slotParams(movieTemplate({ price: 2_500_000n, seats: 120, mins: 160, cancelHours: 2 }), tUSD.address, start, NOW - 3600);
  return ev({
    id,
    title: `${film.title} at ${cinema.name}`,
    metadata: slotMetadata({ kind: 'movie', place: cinema, city: 'Bengaluru', film }),
    start,
    priceCents: 250,
    capacity: p.capacity,
    walletLimit: p.walletLimit,
    capCode: p.capCode,
    length: p.end - p.start,
  });
};

export const court = { id: 'smash-arena', name: 'Smash Arena', area: 'HSR Layout', tags: ['Badminton'] };
export const play = (id: number, start: number) => {
  const p = slotParams(playTemplate({ price: 800_000n, courts: 4, mins: 60, cancelHours: 6 }), tUSD.address, start, NOW - 3600);
  return ev({
    id,
    title: `Court at ${court.name}`,
    metadata: slotMetadata({ kind: 'play', place: court, city: 'Bengaluru' }),
    start,
    priceCents: 80,
    capacity: p.capacity,
    walletLimit: p.walletLimit,
    capCode: p.capCode,
    length: p.end - p.start,
  });
};
