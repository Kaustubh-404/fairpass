import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { getConnInfo } from '@hono/node-server/conninfo';
import { formatEther, getAddress, isAddress } from 'viem';
import { BILL_REF } from '@fairpass/shared';
import type { Env } from './env.ts';
import { Relayer, UserError } from './relay.ts';
import { Indexer } from './indexer.ts';
import { ACTIONS, BadRequest, identity, parse } from './validate.ts';

/** Fixed-window limiter keyed by string. */
export class Limiter {
  private hits = new Map<string, { n: number; reset: number }>();
  private max: number;
  private windowMs: number;
  constructor(max: number, windowMs = 60_000) {
    this.max = max;
    this.windowMs = windowMs;
  }
  take(key: string): boolean {
    const now = Date.now();
    const h = this.hits.get(key);
    if (!h || now > h.reset) {
      this.hits.set(key, { n: 1, reset: now + this.windowMs });
      if (this.hits.size > 50_000) this.hits.clear();
      return true;
    }
    h.n++;
    return h.n <= this.max;
  }
}

/**
 * The client's IP. Without a trusted proxy we use the socket address and ignore headers the
 * client controls. Behind a proxy that appends the connecting address to X-Forwarded-For
 * (Railway, Render, Fly, nginx), set TRUST_PROXY=1 to use the right-most entry.
 */
export function clientIp(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const xff = c.req.header('x-forwarded-for');
    const last = xff?.split(',').map((s) => s.trim()).filter(Boolean).pop();
    if (last) return last;
  }
  try {
    return getConnInfo(c).remote.address ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

export function createApp(env: Env, relayer: Relayer, indexer?: Indexer) {
  const app = new Hono();
  const perIp = new Limiter(env.ipPerMinute);
  const failuresPerIp = new Limiter(env.ipPerMinute);
  const perIdentity = new Limiter(10);
  const perStaffDevice = new Limiter(120); // a busy door scans a lot
  const faucetPerIp = new Limiter(env.faucetPerIpPerHour, 60 * 60_000);

  app.use(
    '*',
    cors({
      origin: (origin) => (env.allowedOrigins.includes('*') ? '*' : env.allowedOrigins.includes(origin) ? origin : ''),
      allowMethods: ['GET', 'POST', 'OPTIONS'],
      allowHeaders: ['content-type'],
      maxAge: 86400,
    }),
  );
  app.use(
    '*',
    bodyLimit({ maxSize: 16 * 1024, onError: (c) => c.json({ ok: false, error: 'Request too large', code: 'bad_request' }, 413) }),
  );

  app.get('/health', async (c) => {
    const h = await relayer.health();
    return c.json({
      ok: true,
      chainId: h.chainId,
      fairpass: relayer.fairpass,
      relayer: relayer.account.address,
      balanceOkb: formatEther(h.balance),
      block: h.block.toString(),
      gasSpentTodayOkb: formatEther(h.spentTodayWei),
      gasBudgetOkb: formatEther(h.budgetWei),
    });
  });

  app.get('/stats', (c) => {
    if (!indexer) return c.json({ ok: false, error: 'stats disabled' }, 503);
    c.header('cache-control', 'public, max-age=10');
    return c.json(indexer.stats());
  });

  app.get('/bills', (c) => {
    const to = c.req.query('to');
    const ref = c.req.query('ref');
    if (to !== undefined && !isAddress(to)) return c.json({ ok: false, error: 'to must be an address' }, 400);
    if (ref !== undefined && !BILL_REF.test(ref)) return c.json({ ok: false, error: 'bad ref' }, 400);
    if (!to && !ref) return c.json({ ok: false, error: 'Give a venue address (to) or a bill reference (ref)' }, 400);
    c.header('cache-control', 'no-store');
    return c.json({ ok: true, bills: relayer.billsFor({ to: to ? getAddress(to) : undefined, ref }) });
  });

  app.get('/seats', (c) => {
    const id = c.req.query('eventId');
    if (!id || !/^\d{1,20}$/.test(id)) return c.json({ ok: false, error: 'eventId required' }, 400);
    c.header('cache-control', 'no-store');
    return c.json({ ok: true, ...relayer.seats.of(BigInt(id)) });
  });

  app.post('/faucet', async (c) => {
    if (!relayer.deployment.testToken) return c.json({ ok: false, error: 'The faucet only exists on testnet.' }, 404);
    const ip = clientIp(c, env.trustProxy);
    if (!faucetPerIp.take(ip)) return c.json({ ok: false, error: 'Too many faucet requests. Please wait.' }, 429);
    const body = (await c.req.json().catch(() => null)) as { address?: unknown } | null;
    const a = body?.address;
    if (typeof a !== 'string' || !isAddress(a)) return c.json({ ok: false, error: 'Send {"address": "0x…"}' }, 400);
    try {
      const res = await relayer.faucet(getAddress(a));
      return c.json({ ok: true, ...res });
    } catch (e) {
      if (e instanceof UserError) return c.json({ ok: false, error: e.message }, 422);
      console.error('[faucet]', e);
      return c.json({ ok: false, error: 'Faucet error. Please try again.' }, 500);
    }
  });

  app.post('/relay/:action', async (c) => {
    const action = c.req.param('action');
    if (!ACTIONS.includes(action as never)) return c.json({ ok: false, error: 'Unknown action', code: 'unknown_action' }, 404);
    const ip = clientIp(c, env.trustProxy);
    if (!perIp.take(ip)) return c.json({ ok: false, error: 'Too many requests. Please wait a minute.', code: 'rate_limited' }, 429);
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'Body must be JSON', code: 'bad_request' }, 400);
    }
    try {
      const parsed = parse(action, body);
      // Simulate first: a request that would fail never touches anyone else's quota and costs no gas.
      let prepared;
      try {
        prepared = await relayer.prepare(parsed);
      } catch (e) {
        if (!failuresPerIp.take(ip)) return c.json({ ok: false, error: 'Too many failed requests. Please wait a minute.', code: 'rate_limited' }, 429);
        throw e;
      }
      // Only requests the chain accepts (so their signatures are valid) count against the signer.
      const limiter = parsed.action === 'checkin' && parsed.staff ? perStaffDevice : perIdentity;
      if (!limiter.take(`${action}:${identity(parsed)}`)) {
        return c.json({ ok: false, error: 'Too many requests for this ticket or wallet. Please wait a minute.', code: 'rate_limited' }, 429);
      }
      const res = await relayer.send(parsed, prepared);
      void indexer?.sync(5).catch(() => undefined);
      return c.json({ ok: true, ...res });
    } catch (e) {
      if (e instanceof BadRequest) return c.json({ ok: false, error: e.message, code: 'bad_request' }, 400);
      if (e instanceof UserError) return c.json({ ok: false, error: e.message, code: 'rejected' }, 422);
      console.error('[relay]', action, e);
      return c.json({ ok: false, error: 'The relayer hit an error. Please try again, or use your own wallet.', code: 'relayer_error' }, 500);
    }
  });

  return app;
}
