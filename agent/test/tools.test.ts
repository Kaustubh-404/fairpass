// The tools end to end through a real MCP client, over the SDK's in-memory transport, with a stub chain
// (venue slots included, which testnet does not have yet) and a local fake relayer. No network.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer as createHttpServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { parseSignature, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { maxResaleCents } from '@fairpass/shared';
import { Chain } from '../src/chain.ts';
import { createServer } from '../src/tools.ts';
import { isTestEvent, leftOf, saleState, type Ev } from '../src/logic.ts';
import { dep, dining, ev, movie, NOW, ORG_A, play } from './fixtures.ts';

const EVENTS: Ev[] = [
  dining(1, NOW + 3 * 3600),
  dining(2, NOW + 5 * 3600),
  play(3, NOW + 4 * 3600),
  movie(4, NOW + 6 * 3600),
  ev({ id: 5, title: 'Jazz Night', start: NOW + 86_400 }),
  ev({ id: 6, title: 'Free Meetup', free: true }),
  ev({ id: 7, title: '[test] hidden' }),
];

/** Chain with the reads answered from fixtures; the previews follow the chips' public inputs. */
class StubChain extends Chain {
  async now() {
    return NOW;
  }
  async eventCount() {
    return BigInt(EVENTS.length);
  }
  getEvent(id: bigint) {
    const e = EVENTS.find((x) => x.id === id);
    return e ? Promise.resolve(e) : Promise.reject(new Error('That event does not exist.'));
  }
  async previewSale(id: bigint, qty: number) {
    const e = await this.getEvent(id);
    return saleState(e, NOW) === 'open' && qty <= leftOf(e) && (!e.rules.walletLimit || qty <= e.rules.walletLimit);
  }
  async previewResalePrice(id: bigint, price: bigint) {
    const e = await this.getEvent(id);
    const cap = maxResaleCents(e.rules.priceCents, e.rules.capCode);
    return cap !== null && price / 10_000n <= BigInt(cap) && NOW <= e.schedule.start - e.rules.resaleCutoff;
  }
  async boughtBy() {
    return 0;
  }
  async balanceOf() {
    return 50_000_000n;
  }
  async ticketsOf() {
    return [1n, 2n];
  }
  async getTicket(id: bigint) {
    return { id, eventId: id === 1n ? 1n : 5n, holder: ORG_A, refundValue: id === 1n ? 1_000_000n : 10_000_000n, used: false, listedPrice: 0n };
  }
  async previewRefund(id: bigint) {
    return id === 1n;
  }
}

let relayer: Server;
const relayed: { path: string; body: any }[] = [];
let client: Client;

before(async () => {
  relayer = createHttpServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      relayed.push({ path: req.url ?? '', body: JSON.parse(body) });
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, txHash: `0x${'aa'.repeat(32)}`, ticketIds: ['101'] }));
    });
  });
  await new Promise<void>((r) => relayer.listen(0, '127.0.0.1', r));
  const port = (relayer.address() as AddressInfo).port;
  const chain = new StubChain({
    deploymentName: '1952',
    deployment: dep,
    rpcUrl: 'http://127.0.0.1:9', // never called
    relayerUrl: `http://127.0.0.1:${port}`,
    appUrl: 'https://app.test',
    tz: 'UTC',
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer(chain).connect(serverSide);
  client = new Client({ name: 'test', version: '0' });
  await client.connect(clientSide);
});

after(async () => {
  await client.close();
  relayer.close();
});

async function call(name: string, args: Record<string, unknown>) {
  const r = (await client.callTool({ name, arguments: args })) as CallToolResult;
  const text = r.content[0]?.type === 'text' ? r.content[0].text : '';
  return { r, text, data: r.structuredContent as Record<string, any> };
}

test('lists the tools, with anti-hoarding wording on the purchase tools', async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name), ['search', 'list_venues', 'get_event', 'check_rules', 'book', 'prepare_purchase', 'submit_purchase', 'my_tickets']);
  for (const t of tools) assert.ok((t.description ?? '').length > 80, `${t.name} has a real description`);
  const desc = (n: string) => tools.find((t) => t.name === n)!.description!;
  assert.match(desc('prepare_purchase'), /cannot hoard/);
  assert.match(desc('submit_purchase'), /per-wallet limit/);
  assert.equal(tools.find((t) => t.name === 'submit_purchase')!.annotations?.readOnlyHint, false);
  assert.equal(tools.find((t) => t.name === 'search')!.annotations?.readOnlyHint, true);
});

test('search: venue slots link to the venue page with the slot preselected; [test] is hidden', async () => {
  const all = await call('search', {});
  assert.deepEqual(all.data.results.map((x: any) => x.eventId), [1, 3, 2, 4, 5, 6]);
  assert.ok(!all.text.includes('[test]'));
  const d = await call('search', { kind: 'dining' });
  assert.deepEqual(d.data.results.map((x: any) => x.link), [`https://app.test/#/v/${ORG_A}/trattoria?slot=1`, `https://app.test/#/v/${ORG_A}/trattoria?slot=2`]);
  assert.equal(d.data.results[0].priceIs, 'deposit that holds one table');
  assert.match(d.text, /1\.00 tUSD deposit · 6 tables left/);
  const m = await call('search', { query: 'dune' });
  assert.equal(m.data.results[0].link, 'https://app.test/#/e/4');
  assert.equal(m.data.results[0].film, 'Dune: Part Three');
});

test('list_venues: one entry per venue with its next open slots', async () => {
  const { data, text } = await call('list_venues', { slots: 1 });
  assert.equal(data.total, 3);
  const byType = Object.fromEntries(data.venues.map((v: any) => [v.type, v]));
  assert.equal(byType.restaurant.name, 'Trattoria Roma');
  assert.equal(byType.restaurant.link, `https://app.test/#/v/${ORG_A}/trattoria`);
  assert.equal(byType.restaurant.payBillLink, `https://app.test/#/pay/${ORG_A}/trattoria`);
  assert.equal(byType.restaurant.costForTwo, '60 tUSD');
  assert.equal(byType.restaurant.openSlots, 2);
  assert.equal(byType.restaurant.nextSlots.length, 1);
  assert.equal(byType.restaurant.nextSlots[0].eventId, 1);
  assert.equal(byType.court.link, `https://app.test/#/v/${ORG_A}/smash-arena`);
  assert.equal(byType.cinema.link, undefined);
  assert.equal(byType.cinema.films[0].link, 'https://app.test/#/movies/dune-3');
  assert.match(text, /Trattoria Roma \(restaurant, Indiranagar, Bengaluru\)/);
  const courts = await call('list_venues', { kind: 'play' });
  assert.deepEqual(courts.data.venues.map((v: any) => v.name), ['Smash Arena']);
});

test('get_event: a table slot explains its rules with describeSlot and names each chip', async () => {
  const { data, text } = await call('get_event', { eventId: 1 });
  assert.equal(data.kind, 'dining');
  assert.deepEqual(data.rules.map((r: any) => r.rule), ['Table deposit', 'Cancelling', 'Arriving', 'Passing it on']);
  assert.match(text, /Table deposit: A 1\.00 tUSD deposit holds one table\. One table per wallet per time slot\. \[Sale chip \(TapeOut circuit #1\)\]/);
  assert.match(text, /Arrive between \d\d:\d\d and \d\d:\d\d/);
  assert.match(data.venuePromises[0], /not a chip rule/);
  assert.equal(data.links.payBill, `https://app.test/#/pay/${ORG_A}/trattoria`);
  assert.equal(data.place.link, `https://app.test/#/v/${ORG_A}/trattoria`);
  const missing = await call('get_event', { eventId: 99 });
  assert.equal(missing.r.isError, true);
  assert.equal(missing.text, 'That event does not exist.');
});

test('check_rules: asks both chips and explains the verdicts', async () => {
  const table = await call('check_rules', { eventId: 1, resalePrice: '1.00' });
  assert.equal(table.data.sale.allowed, true);
  assert.equal(table.data.resale.allowed, false);
  assert.match(table.data.resale.explanation, /switched off/);
  const show = await call('check_rules', { eventId: 5, qty: 5, resalePrice: '10.00' });
  assert.equal(show.data.sale.allowed, false);
  assert.match(show.data.sale.explanation, /at most 4 per wallet/);
  assert.equal(show.data.resale.allowed, true);
  const above = await call('check_rules', { eventId: 5, resalePrice: '10.50' });
  assert.match(above.data.resale.explanation, /10\.50 tUSD is above the locked cap of 10\.00 tUSD/);
  const bad = await call('check_rules', { eventId: 5, buyer: '0x8064f337cc280693a2c5c8d556ca015acc80375Z' });
  assert.equal(bad.r.isError, true);
});

test('book: returns the app link and the rules, never asks for keys', async () => {
  const { data, text } = await call('book', { eventId: 1, qty: 2 });
  assert.equal(data.link, `https://app.test/#/v/${ORG_A}/trattoria?slot=1`);
  assert.equal(data.total, '2.00');
  assert.ok(data.warnings.some((w: string) => /at most 1 per wallet/.test(w)));
  assert.match(text, /confirms in their own wallet/);
  assert.doesNotMatch(text, /private key|seed/i);
});

test('prepare_purchase -> sign -> submit_purchase sends the split signature to the relayer', async () => {
  const agent = privateKeyToAccount(generatePrivateKey()); // throwaway agent wallet
  const prep = await call('prepare_purchase', { eventId: 5, qty: 2, buyer: agent.address });
  assert.equal(prep.r.isError, undefined);
  const td = prep.data.typedData;
  assert.equal(td.message.value, '20000000');
  assert.equal(td.message.to, dep.fairpass);
  const signature = await agent.signTypedData({
    domain: td.domain,
    types: td.types,
    primaryType: td.primaryType,
    message: { ...td.message, value: BigInt(td.message.value), validAfter: 0n, validBefore: BigInt(td.message.validBefore) },
  });
  const args = { eventId: 5, qty: 2, buyer: agent.address, salt: prep.data.salt, validBefore: prep.data.validBefore, signature };

  const tampered = await call('submit_purchase', { ...args, qty: 1 });
  assert.equal(tampered.r.isError, true);
  assert.match(tampered.text, /not 0x/);
  assert.equal(relayed.length, 0, 'nothing reaches the relayer when the signature does not match');

  const done = await call('submit_purchase', args);
  assert.equal(done.r.isError, undefined, done.text);
  assert.equal(relayed.length, 1);
  const { path, body } = relayed[0];
  const sig = parseSignature(signature as Hex);
  assert.equal(path, '/relay/buy');
  assert.deepEqual(body, {
    eventId: '5',
    qty: 2,
    buyer: agent.address,
    salt: prep.data.salt,
    auth: { validAfter: '0', validBefore: prep.data.validBefore, v: Number(sig.v), r: sig.r, s: sig.s },
  });
  assert.deepEqual(done.data.ticketIds, [101]);
  assert.deepEqual(done.data.ticketLinks, ['https://app.test/#/me/101']);
  assert.match(done.data.explorer, /oklink\.com\/xlayer-test\/tx\/0xaaaa/);
});

test('prepare_purchase: free events are claimed in the app; refused sales return the reason', async () => {
  const free = await call('prepare_purchase', { eventId: 6, qty: 1, buyer: ORG_A });
  assert.equal(free.data.free, true);
  assert.match(free.text, /claimed in the app/);
  const over = await call('prepare_purchase', { eventId: 1, qty: 2, buyer: ORG_A as Address });
  assert.equal(over.r.isError, true);
  assert.match(over.text, /^Refused by the Sale chip/);
});

test('my_tickets: upcoming first, refundable flag and ticket links', async () => {
  const { data } = await call('my_tickets', { holder: ORG_A });
  assert.equal(data.total, 2);
  assert.deepEqual(data.tickets.map((t: any) => t.ticketId), [1, 2]);
  assert.equal(data.tickets[0].refundableNow, true);
  assert.equal(data.tickets[0].link, 'https://app.test/#/me/1');
  assert.equal(data.tickets[1].refundableNow, false);
  assert.ok(!EVENTS.filter(isTestEvent).some((e) => data.tickets.some((t: any) => t.eventId === Number(e.id))));
});
