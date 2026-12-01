import { createPublicClient, http } from 'viem';
import { createRelayClient, FairPassAbi, FairPassTicketsAbi } from '@fairpass/shared';
import { chain, deployment, GASLESS_POSSIBLE, RELAYER_URL, RPC_URL } from '../env';

// No Multicall3 batching: every rule preview runs a TapeOut chip (2–4M gas each), and merging several
// into one eth_call can exceed the node's per-call gas cap, which fails without a reason. JSON-RPC
// batching keeps requests few while each call keeps its own gas budget (X Layer RPC: up to 10).
export const publicClient = createPublicClient({
  chain,
  transport: http(RPC_URL, { retryCount: 2, batch: { batchSize: 10, wait: 10 } }),
});

export const relayer = createRelayClient(RELAYER_URL);

export const fp = () => ({ address: deployment.fairpass, abi: FairPassAbi }) as const;
export const tickets = () => ({ address: deployment.tickets, abi: FairPassTicketsAbi }) as const;

/** Resolves within `ms` or rejects; keeps a dead relayer from hanging the UI. */
export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(
      (v) => (clearTimeout(id), resolve(v)),
      (e) => (clearTimeout(id), reject(e)),
    );
  });
}

/** Is the gasless relayer reachable and on the same deployment? */
export async function relayerHealthy(): Promise<boolean> {
  if (!GASLESS_POSSIBLE) return false;
  try {
    const h = await withTimeout(relayer.health(), 4000);
    return !!h.ok && h.fairpass?.toLowerCase() === deployment.fairpass.toLowerCase();
  } catch {
    return false;
  }
}
