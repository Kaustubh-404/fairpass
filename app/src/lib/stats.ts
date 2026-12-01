import { useQuery } from '@tanstack/react-query';
import type { StatsResponse } from '@fairpass/shared';
import { GASLESS_POSSIBLE } from '../env';
import { fp, publicClient, relayer, withTimeout } from './client';

export type Stats =
  | { source: 'relayer'; data: StatsResponse }
  | { source: 'chain'; data: { events: number; ticketsIssued: number; listings: number } };

/** Public numbers from the relayer's indexer, or straight from contract counters when it is unreachable (DeWEB). */
export const useStats = () =>
  useQuery({
    queryKey: ['stats'],
    refetchInterval: 30_000,
    queryFn: async (): Promise<Stats> => {
      if (GASLESS_POSSIBLE) {
        try {
          const data = await withTimeout(relayer.stats(), 4000);
          if (data && typeof data.ticketsIssued === 'number') return { source: 'relayer', data };
        } catch {
          /* fall back to the chain */
        }
      }
      const [events, tickets, [, listings]] = await Promise.all([
        publicClient.readContract({ ...fp(), functionName: 'eventCount' }),
        publicClient.readContract({ ...fp(), functionName: 'ticketCount' }),
        publicClient.readContract({ ...fp(), functionName: 'activeListings', args: [0n, 1n] }),
      ]);
      return { source: 'chain', data: { events: Number(events), ticketsIssued: Number(tickets), listings: Number(listings) } };
    },
  });
