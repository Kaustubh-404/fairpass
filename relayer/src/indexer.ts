// Small log indexer for public stats. Public X Layer RPCs cap eth_getLogs at 100 blocks, so it
// walks forward in 100-block windows from the deployment block and persists its progress.
import { mkdirSync } from 'node:fs';
import { loadJson, saveJson } from './store.ts';
import { join } from 'node:path';
import { decodeEventLog, type Address, type PublicClient } from 'viem';
import { FairPassAbi, type StatsResponse } from '@fairpass/shared';

interface State {
  next: string; // next block to scan
  events: number;
  eventToken: Record<string, string>;
  ticketEvent: [string, string, number][]; // [firstTicketId, eventId, qty]
  buyers: string[];
  ticketsIssued: number;
  checkIns: number;
  resales: number;
  refunds: number;
  gifts: number;
  volume: Record<string, string>;
}

export class Indexer {
  private s: State;
  private file: string;
  private timer?: NodeJS.Timeout;
  private busy = false;
  private pub: PublicClient;
  private fairpass: Address;
  private team: Address[];

  constructor(pub: PublicClient, chainId: number, fairpass: Address, deployBlock: number, dataDir: string, team: Address[]) {
    this.pub = pub;
    this.fairpass = fairpass;
    this.team = team;
    mkdirSync(dataDir, { recursive: true });
    this.file = join(dataDir, `stats-${chainId}-${fairpass.toLowerCase()}.json`);
    this.s = loadJson<State>(this.file, () => ({
          next: String(deployBlock),
          events: 0,
          eventToken: {},
          ticketEvent: [],
          buyers: [],
          ticketsIssued: 0,
          checkIns: 0,
          resales: 0,
          refunds: 0,
          gifts: 0,
          volume: {},
        }));
  }

  start(intervalMs = 4000) {
    const tick = async () => {
      await this.sync().catch((e) => console.warn('[indexer]', e instanceof Error ? e.message : e));
      this.timer = setTimeout(tick, intervalMs);
    };
    void tick();
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
  }

  private tokenOfTicket(ticketId: bigint): string | undefined {
    for (const [first, eventId, qty] of this.s.ticketEvent) {
      const f = BigInt(first);
      if (ticketId >= f && ticketId < f + BigInt(qty)) return this.s.eventToken[eventId];
    }
    return undefined;
  }

  private addVolume(token: string | undefined, amount: bigint) {
    if (!token || amount === 0n) return;
    this.s.volume[token] = (BigInt(this.s.volume[token] ?? '0') + amount).toString();
  }

  async sync(maxWindows = 200) {
    if (this.busy) return;
    this.busy = true;
    try {
      const head = await this.pub.getBlockNumber();
      let from = BigInt(this.s.next);
      const buyers = new Set(this.s.buyers);
      for (let w = 0; w < maxWindows && from <= head; w++) {
        const to = from + 99n > head ? head : from + 99n;
        const logs = await this.pub.getLogs({ address: this.fairpass, fromBlock: from, toBlock: to });
        for (const log of logs) {
          let ev;
          try {
            ev = decodeEventLog({ abi: FairPassAbi, data: log.data, topics: log.topics });
          } catch {
            continue;
          }
          const a = ev.args as Record<string, unknown>;
          switch (ev.eventName) {
            case 'EventCreated':
              this.s.events++;
              this.s.eventToken[String(a.eventId)] = String(a.token);
              break;
            case 'TicketsIssued':
              this.s.ticketsIssued += Number(a.qty);
              this.s.ticketEvent.push([String(a.firstTicketId), String(a.eventId), Number(a.qty)]);
              buyers.add(String(a.buyer).toLowerCase());
              this.addVolume(this.s.eventToken[String(a.eventId)], a.paid as bigint);
              break;
            case 'Resold':
              this.s.resales++;
              buyers.add(String(a.buyer).toLowerCase());
              this.addVolume(this.tokenOfTicket(a.ticketId as bigint), a.price as bigint);
              break;
            case 'CheckedIn':
              this.s.checkIns++;
              break;
            case 'Refunded':
              this.s.refunds++;
              break;
            case 'Gifted':
              this.s.gifts++;
              break;
          }
        }
        from = to + 1n;
        this.s.next = String(from);
      }
      this.s.buyers = [...buyers];
      saveJson(this.file, this.s);
    } finally {
      this.busy = false;
    }
  }

  stats(): StatsResponse & { distinctBuyersExcludingTeam: number } {
    const team = new Set(this.team.map((a) => a.toLowerCase()));
    return {
      updatedAt: Date.now(),
      syncedBlock: String(BigInt(this.s.next) - 1n),
      events: this.s.events,
      ticketsIssued: this.s.ticketsIssued,
      distinctBuyers: this.s.buyers.length,
      distinctBuyersExcludingTeam: this.s.buyers.filter((b) => !team.has(b)).length,
      checkIns: this.s.checkIns,
      resales: this.s.resales,
      refunds: this.s.refunds,
      gifts: this.s.gifts,
      volume: this.s.volume,
    };
  }
}
