// Seat picks for screenings. The chips decide who may buy; the seat map itself is kept here, by the
// relayer (a stand-in until seats move on chain). A seat is taken once the purchase that named it is
// mined; a seat whose ticket was refunded (burned) frees up again.
import { join } from 'node:path';
import type { Address, PublicClient } from 'viem';
import { FairPassTicketsAbi, seatLabels } from '@fairpass/shared';
import { loadJson, saveJson } from './store.ts';

type Map_ = Record<string, Record<string, string>>; // eventId → seat → ticketId

export class Seats {
  private file: string;
  private map: Map_;
  private pub: PublicClient;
  private tickets: Address;

  constructor(pub: PublicClient, tickets: Address, chainId: number, dataDir: string) {
    this.pub = pub;
    this.tickets = tickets;
    this.file = join(dataDir, `seats-${chainId}.json`);
    const m = loadJson<Map_>(this.file, () => ({}));
    this.map = m && typeof m === 'object' && !Array.isArray(m) ? m : {};
  }

  /** Seats already taken for an event (as labels), and the seat of each ticket. */
  of(eventId: bigint): { taken: string[]; byTicket: Record<string, string> } {
    const m = this.map[eventId.toString()] ?? {};
    const byTicket: Record<string, string> = {};
    for (const [seat, tid] of Object.entries(m)) byTicket[tid] = seat;
    return { taken: Object.keys(m), byTicket };
  }

  private async ticketAlive(tid: string): Promise<boolean> {
    try {
      await this.pub.readContract({ address: this.tickets, abi: FairPassTicketsAbi, functionName: 'ownerOf', args: [BigInt(tid)] });
      return true;
    } catch {
      return false;
    }
  }

  /** Throws a message if the picks are not valid seats of this screening or someone holds one. */
  async check(eventId: bigint, capacity: number, seats: string[]): Promise<string | null> {
    const labels = new Set(seatLabels(capacity));
    if (new Set(seats).size !== seats.length) return 'Pick each seat once.';
    for (const s of seats) if (!labels.has(s)) return `There is no seat ${s} at this screening.`;
    const m = this.map[eventId.toString()] ?? {};
    for (const s of seats) {
      const tid = m[s];
      if (tid === undefined) continue;
      if (await this.ticketAlive(tid)) return `Seat ${s} was just taken. Please pick another.`;
      delete m[s]; // its ticket was refunded
    }
    return null;
  }

  record(eventId: bigint, seats: string[], ticketIds: string[]) {
    const k = eventId.toString();
    const m = (this.map[k] ??= {});
    seats.forEach((s, i) => {
      if (ticketIds[i] !== undefined) m[s] = ticketIds[i];
    });
    saveJson(this.file, this.map);
  }
}
