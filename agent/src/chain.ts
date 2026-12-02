// Chain reads for the agent connector: one public client, a short cache of getEvent results, and the
// chip previews. Read-only: this module never holds a key and never sends a transaction.
import { createPublicClient, erc20Abi, http, type Address, type PublicClient } from 'viem';
import {
  chainFor,
  FairPassAbi,
  FairPassTicketsAbi,
  getDeployment,
  setActiveDeployment,
  type Deployment,
} from '@fairpass/shared';
import { normalizeEvent, type Ev } from './logic.ts';

export interface Config {
  deploymentName: string;
  deployment: Deployment;
  rpcUrl: string;
  relayerUrl?: string;
  appUrl: string;
  /** IANA time zone for times written in words (ISO fields are always UTC). */
  tz: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const deploymentName = env.DEPLOYMENT || '1952';
  const deployment = getDeployment(deploymentName);
  // EIP-712 defaults and token lookups in the shared package follow the active deployment.
  setActiveDeployment(deployment);
  const tz = env.TIMEZONE || 'UTC';
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
  } catch {
    throw new Error(`TIMEZONE "${tz}" is not an IANA time zone (e.g. UTC, Asia/Singapore).`);
  }
  const url = (name: string, v: string | undefined) => {
    if (!v) return undefined;
    try {
      const u = new URL(v);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error();
      return v.replace(/\/+$/, '');
    } catch {
      throw new Error(`${name} must be an http(s) URL, got "${v}".`);
    }
  };
  return {
    deploymentName,
    deployment,
    rpcUrl: url('RPC_URL', env.RPC_URL) ?? chainFor(deployment).rpcUrls.default.http[0],
    relayerUrl: url('RELAYER_URL', env.RELAYER_URL),
    appUrl: url('APP_URL', env.APP_URL) ?? 'http://localhost:5173',
    tz,
  };
}

/** Runs `fn` over `items` with at most `limit` in flight; keeps each result or error in order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      try {
        out[i] = { status: 'fulfilled', value: await fn(items[i]) };
      } catch (reason) {
        out[i] = { status: 'rejected', reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

const TTL_MS = 20_000;
/** How many of the newest events a search scans. */
export const SCAN = 300;

export class Chain {
  readonly cfg: Config;
  readonly dep: Deployment;
  readonly client: PublicClient;
  private cache = new Map<string, { at: number; value: Promise<unknown> }>();
  private clockOffset = 0;
  private clockAt = 0;

  constructor(cfg: Config) {
    this.cfg = cfg;
    this.dep = cfg.deployment;
    // No multicall: every chip preview runs a TapeOut circuit (millions of gas) and several in one
    // eth_call can exceed the node's per-call gas cap. JSON-RPC batches of at most 10 (the X Layer
    // RPC limit) keep requests few while each call keeps its own gas budget.
    this.client = createPublicClient({
      chain: chainFor(cfg.deployment, cfg.rpcUrl),
      transport: http(cfg.rpcUrl, { retryCount: 2, timeout: 20_000, batch: { batchSize: 10, wait: 10 } }),
    });
  }

  /** A promise cached for `ttl` ms (failures are not cached). */
  private cached<T>(key: string, fn: () => Promise<T>, ttl = TTL_MS): Promise<T> {
    const hit = this.cache.get(key);
    const t = Date.now();
    if (hit && t - hit.at < ttl) return hit.value as Promise<T>;
    const value = fn();
    this.cache.set(key, { at: t, value });
    value.catch(() => this.cache.get(key)?.value === value && this.cache.delete(key));
    if (this.cache.size > 5_000) {
      for (const [k, v] of this.cache) if (t - v.at >= ttl) this.cache.delete(k);
    }
    return value;
  }

  private get fp() {
    return { address: this.dep.fairpass, abi: FairPassAbi } as const;
  }

  /**
   * Chain time in seconds. Follows the latest block when it differs from the wall clock by 30 s or
   * more (a warped local fork); otherwise the wall clock. Re-synced at most once a minute.
   */
  async now(): Promise<number> {
    if (Date.now() - this.clockAt > 60_000) {
      try {
        const b = await this.client.getBlock();
        const off = Number(b.timestamp) - Date.now() / 1000;
        this.clockOffset = Math.abs(off) < 30 ? 0 : off;
        this.clockAt = Date.now();
      } catch {
        /* keep the last offset */
      }
    }
    return Math.floor(Date.now() / 1000 + this.clockOffset);
  }

  eventCount(): Promise<bigint> {
    return this.cached('count', () => this.client.readContract({ ...this.fp, functionName: 'eventCount' }));
  }

  /** One event, cached for ~20 s. Throws "That event does not exist." for unknown ids. */
  getEvent(id: bigint): Promise<Ev> {
    return this.cached(`ev:${id}`, async () => {
      const raw = await this.client.readContract({ ...this.fp, functionName: 'getEvent', args: [id] });
      return normalizeEvent(this.dep, id, raw);
    });
  }

  /** The newest `n` events (by id), newest first. Events that fail to load are skipped. */
  async newestEvents(n = SCAN): Promise<{ events: Ev[]; failed: number; count: number }> {
    const count = Number(await this.eventCount());
    const ids: bigint[] = [];
    for (let i = count; i >= 1 && ids.length < n; i--) ids.push(BigInt(i));
    const res = await mapLimit(ids, 40, (id) => this.getEvent(id));
    const events = res.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const failed = res.length - events.length;
    if (ids.length && !events.length) {
      const first = res.find((r): r is PromiseRejectedResult => r.status === 'rejected');
      throw first?.reason ?? new Error('Could not read any events.');
    }
    return { events, failed, count };
  }

  // ---------------------------------------------------------------- chip previews (free reads)

  previewSale(eventId: bigint, qty: number, buyer: Address): Promise<boolean> {
    return this.client.readContract({ ...this.fp, functionName: 'previewSale', args: [eventId, qty, buyer] });
  }

  previewResalePrice(eventId: bigint, price: bigint): Promise<boolean> {
    return this.client.readContract({ ...this.fp, functionName: 'previewResalePrice', args: [eventId, price] });
  }

  previewRefund(ticketId: bigint): Promise<boolean> {
    return this.client.readContract({ ...this.fp, functionName: 'previewRefund', args: [ticketId] });
  }

  async boughtBy(eventId: bigint, buyer: Address): Promise<number> {
    return Number(await this.client.readContract({ ...this.fp, functionName: 'boughtBy', args: [eventId, buyer] }));
  }

  // ---------------------------------------------------------------- tickets and balances

  async ticketsOf(holder: Address): Promise<bigint[]> {
    const ids = await this.client.readContract({
      address: this.dep.tickets,
      abi: FairPassTicketsAbi,
      functionName: 'ticketsOf',
      args: [holder],
    });
    return [...ids];
  }

  async getTicket(id: bigint) {
    const [eventId, holder, refundValue, used, listedPrice] = await this.client.readContract({
      ...this.fp,
      functionName: 'getTicket',
      args: [id],
    });
    return { id, eventId, holder, refundValue, used, listedPrice };
  }

  balanceOf(token: Address, owner: Address): Promise<bigint> {
    return this.client.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [owner] });
  }
}
