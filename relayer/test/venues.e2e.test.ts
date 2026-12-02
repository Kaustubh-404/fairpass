// Venues end-to-end over HTTP against a running relayer + local X Layer fork (it moves the fork's
// clock, so mainnet forks only):
//   E2E=1 RELAYER_URL=http://127.0.0.1:8787 RPC_URL=http://127.0.0.1:8545 node --test test/venues.e2e.test.ts
// Guests hold ZERO OKB: bookings, seats, bills, refunds and payouts all go through the relayer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicClient, createWalletClient, encodeAbiParameters, http, keccak256, parseEventLogs, parseSignature, toHex, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import {
  FAIRPASS_TYPES,
  FairPassAbi,
  RECEIVE_WITH_AUTHORIZATION_TYPES,
  TRANSFER_WITH_AUTHORIZATION_TYPES,
  billNonce,
  buyNonce,
  chainFor,
  createRelayClient,
  diningTemplate,
  fairpassDomain,
  getDeployment,
  movieTemplate,
  randomSalt,
  setActiveDeployment,
  slotMetadata,
  slotParams,
  tokenDomain,
  tokensFor,
} from '@fairpass/shared';

const RUN = process.env.E2E === '1';
const RPC = process.env.RPC_URL ?? 'http://127.0.0.1:8545';
const RELAYER = process.env.RELAYER_URL ?? 'http://127.0.0.1:8787';
const d = getDeployment(process.env.DEPLOYMENT ?? 'local');
setActiveDeployment(d);
const chain = chainFor(d, RPC);
const pub = createPublicClient({ chain, transport: http(RPC) });
const USD = tokensFor(d)[0];
const api = createRelayClient(RELAYER);
const erc20 = [{ type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] }] as const;
const bal = (who: Address) => pub.readContract({ address: USD.address, abi: erc20, functionName: 'balanceOf', args: [who] });

async function rpc(method: string, params: unknown[]) {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = (await r.json()) as { error?: { message: string }; result?: unknown };
  if (j.error) throw new Error(j.error.message);
  return j.result;
}
const fund = (who: Address, units: bigint) =>
  rpc('anvil_setStorageAt', [USD.address, keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [who, 51n])), toHex(units, { size: 32 })]);
const chainNow = async () => Number((await pub.getBlock()).timestamp);
async function warpTo(ts: number) {
  await rpc('evm_setNextBlockTimestamp', [ts]);
  await rpc('evm_mine', []);
}
async function eventually(check: () => Promise<void>, ms = 20_000) {
  const end = Date.now() + ms;
  for (;;) {
    try {
      return await check();
    } catch (e) {
      if (Date.now() > end) throw e;
      await new Promise((r) => setTimeout(r, 600));
    }
  }
}
const vrs = (sig: Hex, validBefore: bigint) => {
  const { v, r, s } = parseSignature(sig);
  return { validAfter: '0', validBefore: validBefore.toString(), v: Number(v), r, s };
};

async function buy(pk: Hex, eventId: bigint, qty: number, price: bigint, seats?: string[]) {
  const a = privateKeyToAccount(pk);
  const salt = randomSalt();
  const validBefore = BigInt((await chainNow()) + 3600);
  const sig = await a.signTypedData({
    domain: tokenDomain(USD),
    types: RECEIVE_WITH_AUTHORIZATION_TYPES,
    primaryType: 'ReceiveWithAuthorization',
    message: { from: a.address, to: d.fairpass, value: price * BigInt(qty), validAfter: 0n, validBefore, nonce: buyNonce(d.fairpass, eventId, qty, a.address, salt) },
  });
  return api.relay('buy', { eventId: eventId.toString(), qty, buyer: a.address, salt, auth: vrs(sig, validBefore), seats });
}

async function payBody(pk: Hex, to: Address, value: bigint, ref: string, venue?: string) {
  const a = privateKeyToAccount(pk);
  const salt = randomSalt();
  const validBefore = BigInt((await chainNow()) + 3600);
  const sig = await a.signTypedData({
    domain: tokenDomain(USD),
    types: TRANSFER_WITH_AUTHORIZATION_TYPES,
    primaryType: 'TransferWithAuthorization',
    message: { from: a.address, to, value, validAfter: 0n, validBefore, nonce: billNonce(USD.address, to, value, a.address, ref, salt) },
  });
  return { token: USD.address, from: a.address, to, value: value.toString(), ref, venue, salt, auth: vrs(sig, validBefore) };
}

test('venues: tables, seats, bills, refunds, entry and payout', { skip: !RUN || !!d.testToken, timeout: 300_000 }, async () => {
  const orgPk = generatePrivateKey();
  const [alicePk, bobPk, carolPk] = [generatePrivateKey(), generatePrivateKey(), generatePrivateKey()];
  const org = privateKeyToAccount(orgPk);
  const [alice, bob, carol] = [alicePk, bobPk, carolPk].map((k) => privateKeyToAccount(k));
  await rpc('anvil_setBalance', [org.address, toHex(10n ** 18n)]);
  for (const g of [alice, bob, carol]) await fund(g.address, 200_000_000n);
  for (const g of [alice, bob, carol]) assert.equal(await pub.getBalance({ address: g.address }), 0n, 'guests hold no OKB');

  // A restaurant lists two dinner slots and a cinema lists a screening, each in one transaction.
  const now = await chainNow();
  const day = now + 2 * 86_400;
  const wallet = createWalletClient({ chain, account: org, transport: http(RPC) });
  const create = async (p: ReturnType<typeof slotParams>, offsets: number[], title: string, meta: string) => {
    const hash = await wallet.writeContract({ address: d.fairpass, abi: FairPassAbi, functionName: 'createSlots', args: [p, offsets, title, meta] });
    const rc = await pub.waitForTransactionReceipt({ hash });
    return parseEventLogs({ abi: FairPassAbi, logs: rc.logs, eventName: 'EventCreated' }).map((l) => l.args.eventId);
  };
  const dining = diningTemplate({ deposit: 5_000_000n, tables: 2, cancelHours: 24, lateMins: 15 });
  const [d1, d2] = await create(
    slotParams(dining, USD.address, day, now - 60),
    [0, 3600],
    'Cafe Test · Table',
    slotMetadata({ kind: 'dining', place: { id: 'cafe-test', name: 'Cafe Test', depositOffBill: true }, city: 'Testville' }),
  );
  const movie = movieTemplate({ price: 8_000_000n, seats: 20, mins: 120, cancelHours: 2 });
  const [m1] = await create(
    slotParams(movie, USD.address, now + 3 * 3600, now - 60),
    [0],
    'Sample Film',
    slotMetadata({ kind: 'movie', place: { id: 'screen-1', name: 'Sample Cinema' }, film: { id: 'sample-film', title: 'Sample Film', lang: 'English', cert: 'UA', mins: 120, sample: true } }),
  );
  assert.ok(d1 && d2 && m1);

  // Tables: one per wallet per slot, enforced by the Sale chip.
  const a1 = await buy(alicePk, d1, 1, 5_000_000n);
  assert.ok(a1.ok, JSON.stringify(a1));
  const a2 = await buy(alicePk, d1, 1, 5_000_000n);
  assert.equal(a2.ok, false);
  assert.match(a2.ok ? '' : a2.error, /Sale rules said no/);

  // Seats: picked in the signed purchase, kept by the relayer, never sold twice.
  const b1 = await buy(bobPk, m1, 2, 8_000_000n, ['B3', 'B4']);
  assert.ok(b1.ok, JSON.stringify(b1));
  const seats = await api.seats(m1);
  assert.deepEqual([...seats.taken].sort(), ['B3', 'B4']);
  assert.equal(seats.byTicket[(b1.ok && b1.ticketIds![0]) || ''], 'B3');
  const clash = await buy(carolPk, m1, 1, 8_000_000n, ['B4']);
  assert.equal(clash.ok, false);
  assert.match(clash.ok ? '' : clash.error, /Seat B4 was just taken/);
  const nowhere = await buy(carolPk, m1, 1, 8_000_000n, ['K1']);
  assert.equal(nowhere.ok, false);
  assert.match(nowhere.ok ? '' : nowhere.error, /no seat K1/);
  const wrongCount = await buy(carolPk, m1, 2, 8_000_000n, ['C1']);
  assert.equal(wrongCount.ok, false);

  // Bills: paid straight to the venue, gasless, recorded under the bill reference.
  const orgBefore = await bal(org.address);
  const body = await payBody(alicePk, org.address, 12_340_000n, 'cafe-test-abc123', 'cafe-test');
  const paid = await api.relay('pay', body);
  assert.ok(paid.ok, JSON.stringify(paid));
  await eventually(async () => assert.equal((await bal(org.address)) - orgBefore, 12_340_000n));
  const byRef = await api.bills({ ref: 'cafe-test-abc123' });
  assert.equal(byRef.length, 1);
  assert.equal(byRef[0].from, alice.address);
  assert.equal((await api.bills({ to: org.address }))[0].venue, 'cafe-test');
  const replay = await api.relay('pay', body);
  assert.equal(replay.ok, false, 'a bill signature works once');
  const notVenue = await api.relay('pay', await payBody(alicePk, carol.address, 1_000_000n, 'not-a-venue-1'));
  assert.equal(notVenue.ok, false);
  assert.match(notVenue.ok ? '' : notVenue.error, /not a venue/);

  // Cancelling: free until 24h before (Escrow chip), then the deposit stays.
  const sigRefund = async (pk: Hex, ticketId: bigint) => {
    const a = privateKeyToAccount(pk);
    const deadline = BigInt((await chainNow()) + 3600);
    const nonce = await pub.readContract({ address: d.fairpass, abi: FairPassAbi, functionName: 'nonces', args: [a.address] });
    const sig = await a.signTypedData({ domain: fairpassDomain(d.fairpass), types: FAIRPASS_TYPES, primaryType: 'Refund', message: { ticketId, nonce, deadline } });
    return api.relay('refund', { ticketId: ticketId.toString(), deadline: deadline.toString(), sig });
  };
  const aliceTicket = BigInt(a1.ok ? a1.ticketIds![0] : 0);
  const aliceBefore = await bal(alice.address);
  const r1 = await sigRefund(alicePk, aliceTicket);
  assert.ok(r1.ok, JSON.stringify(r1));
  await eventually(async () => assert.equal((await bal(alice.address)) - aliceBefore, 5_000_000n));

  const b2 = await buy(bobPk, d2, 1, 5_000_000n);
  assert.ok(b2.ok, JSON.stringify(b2));
  const bobTable = BigInt(b2.ok ? b2.ticketIds![0] : 0);
  const d2Start = day + 3600;
  await warpTo(d2Start - 24 * 3600 + 5);
  const late = await sigRefund(bobPk, bobTable);
  assert.equal(late.ok, false);
  assert.match(late.ok ? '' : late.error, /Escrow rules said no/);

  // Arrival: the restaurant (the organizer is staff) scans Bob's pass during the window.
  await warpTo(d2Start - 10 * 60);
  const validUntil = BigInt((await chainNow()) + 600);
  const pass = await bob.signTypedData({ domain: fairpassDomain(d.fairpass), types: FAIRPASS_TYPES, primaryType: 'CheckInPass', message: { ticketId: bobTable, validUntil } });
  const sd = BigInt((await chainNow()) + 300);
  const staffSig = await org.signTypedData({ domain: fairpassDomain(d.fairpass), types: FAIRPASS_TYPES, primaryType: 'StaffScan', message: { ticketId: bobTable, validUntil, deadline: sd } });
  const scan = await api.relay('checkin', { ticketId: bobTable.toString(), validUntil: validUntil.toString(), holderSig: pass, staff: { staff: org.address, deadline: sd.toString(), sig: staffSig } });
  assert.ok(scan.ok, JSON.stringify(scan));

  // Payout: an hour after the arrival window closes, the deposit goes to the restaurant (minus 1%).
  await warpTo(d2Start + 15 * 60 + 3600 + 5);
  const orgMid = await bal(org.address);
  const payout = await api.relay('payout', { eventId: d2.toString() });
  assert.ok(payout.ok, JSON.stringify(payout));
  await eventually(async () => assert.equal((await bal(org.address)) - orgMid, 5_000_000n - 50_000n));
});

test('venues on testnet: table, seats and a bill, all gasless', { skip: !RUN || !d.testToken, timeout: 300_000 }, async () => {
  const [orgPk, guestPk] = [generatePrivateKey(), generatePrivateKey()];
  const [org, guest] = [orgPk, guestPk].map((k) => privateKeyToAccount(k));
  // The relayer faucet: test dollars for both, and a little test OKB for the organizer's listing.
  for (const a of [org, guest]) {
    const f = await api.faucet(a.address);
    assert.ok(f.ok, JSON.stringify(f));
  }
  await eventually(async () => assert.ok((await pub.getBalance({ address: org.address })) > 0n && (await bal(guest.address)) > 0n, 'faucet arrived'), 60_000);

  const now = await chainNow();
  const wallet = createWalletClient({ chain, account: org, transport: http(RPC) });
  const create = async (p: ReturnType<typeof slotParams>, title: string, meta: string) => {
    const hash = await wallet.writeContract({ address: d.fairpass, abi: FairPassAbi, functionName: 'createSlots', args: [p, [0], title, meta] });
    const rc = await pub.waitForTransactionReceipt({ hash });
    return parseEventLogs({ abi: FairPassAbi, logs: rc.logs, eventName: 'EventCreated' })[0].args.eventId;
  };
  const table = await create(
    slotParams(diningTemplate({ deposit: 2_000_000n, tables: 2, cancelHours: 24, lateMins: 15 }), USD.address, now + 3 * 86_400, now - 60),
    '[test] Table',
    slotMetadata({ kind: 'dining', place: { id: 'e2e-cafe', name: '[test] E2E Cafe' } }),
  );
  const show = await create(
    slotParams(movieTemplate({ price: 3_000_000n, seats: 20, mins: 90, cancelHours: 2 }), USD.address, now + 2 * 86_400, now - 60),
    '[test] Sample Film',
    slotMetadata({ kind: 'movie', place: { id: 'e2e-screen', name: '[test] E2E Screen' }, film: { id: 'e2e-film', title: '[test] Sample Film', lang: 'English', cert: 'U', mins: 90, sample: true } }),
  );

  const t = await buy(guestPk, table, 1, 2_000_000n);
  assert.ok(t.ok, JSON.stringify(t));
  const s = await buy(guestPk, show, 2, 3_000_000n, ['A1', 'A2']);
  assert.ok(s.ok, JSON.stringify(s));
  assert.deepEqual([...(await api.seats(show)).taken].sort(), ['A1', 'A2']);

  const orgBefore = await bal(org.address);
  const ref = `e2e-${Date.now().toString(36)}`;
  const paid = await api.relay('pay', await payBody(guestPk, org.address, 7_500_000n, ref, 'e2e-cafe'));
  assert.ok(paid.ok, JSON.stringify(paid));
  await eventually(async () => assert.equal((await bal(org.address)) - orgBefore, 7_500_000n));
  assert.equal((await api.bills({ ref })).length, 1);
});
