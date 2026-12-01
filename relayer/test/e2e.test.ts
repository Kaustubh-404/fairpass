// End-to-end over HTTP against a running relayer + local X Layer fork.
//   E2E=1 RELAYER_URL=http://127.0.0.1:8787 RPC_URL=http://127.0.0.1:8545 node --test test/e2e.test.ts
// Buyers hold ZERO OKB: every buyer action is gasless through the relayer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createPublicClient,
  createWalletClient,
  encodeAbiParameters,
  http,
  keccak256,
  parseEventLogs,
  parseSignature,
  toHex,
  type Address,
  type Hex,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import {
  FAIRPASS_TYPES,
  FairPassAbi,
  FairPassTicketsAbi,
  RECEIVE_WITH_AUTHORIZATION_TYPES,
  buyNonce,
  chainFor,
  createRelayClient,
  fairpassDomain,
  getDeployment,
  randomSalt,
  resaleNonce,
  setActiveDeployment,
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
const USDT0 = tokensFor(d)[0]; // USDT0 on mainnet forks, the faucet dollar on testnet
const api = createRelayClient(RELAYER);

const erc20 = [
  { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] },
] as const;

async function rpc(method: string, params: unknown[]) {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = (await r.json()) as { error?: { message: string }; result?: unknown };
  if (j.error) throw new Error(j.error.message);
  return j.result;
}

async function fundUsdt0(who: Address, units: bigint, payer?: ReturnType<typeof privateKeyToAccount>) {
  if (d.testToken) {
    // Testnet: the token's public faucet (1,000 tUSD), paid by `payer` so `who` keeps zero OKB.
    const w = createWalletClient({ chain, account: payer!, transport: http(RPC) });
    const abi = [{ type: 'function', name: 'faucetTo', stateMutability: 'nonpayable', inputs: [{ name: 'to', type: 'address' }], outputs: [] }] as const;
    await pub.waitForTransactionReceipt({ hash: await w.writeContract({ address: d.testToken, abi, functionName: 'faucetTo', args: [who] }) });
    return;
  }
  const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [who, 51n]));
  await rpc('anvil_setStorageAt', [USDT0.address, slot, toHex(units, { size: 32 })]);
}

const usdt0 = (who: Address) => pub.readContract({ address: USDT0.address, abi: erc20, functionName: 'balanceOf', args: [who] });

async function signAuth(pk: Hex, value: bigint, nonce: Hex) {
  const acct = privateKeyToAccount(pk);
  const validBefore = BigInt(Math.floor(Date.now() / 1000) + 3600);
  const sig = await acct.signTypedData({
    domain: tokenDomain(USDT0),
    types: RECEIVE_WITH_AUTHORIZATION_TYPES,
    primaryType: 'ReceiveWithAuthorization',
    message: { from: acct.address, to: d.fairpass, value, validAfter: 0n, validBefore, nonce },
  });
  const { v, r, s } = parseSignature(sig);
  return { validAfter: '0', validBefore: validBefore.toString(), v: Number(v), r, s };
}

const nonceOf = (who: Address) => pub.readContract({ address: d.fairpass, abi: FairPassAbi, functionName: 'nonces', args: [who] });

/** Public RPCs can serve a read from a node that is a block behind: wait for the expected state. */
async function eventually(check: () => Promise<void>, ms = 20_000) {
  const end = Date.now() + ms;
  for (;;) {
    try {
      return await check();
    } catch (e) {
      if (Date.now() > end) throw e;
      await new Promise((r) => setTimeout(r, 700));
    }
  }
}

/** Reads a signer's FairPass nonce once it has reached at least `min`. */
async function nonceAtLeast(who: Address, min: bigint) {
  let n = 0n;
  await eventually(async () => {
    n = await nonceOf(who);
    assert.ok(n >= min, `nonce ${n} < ${min}`);
  });
  return n;
}

test('gasless lifecycle through the relayer', { skip: !RUN, timeout: 300_000 }, async () => {
  const orgPk = generatePrivateKey();
  const alicePk = generatePrivateKey();
  const bobPk = generatePrivateKey();
  const devicePk = generatePrivateKey();
  const org = privateKeyToAccount(orgPk);
  const alice = privateKeyToAccount(alicePk);
  const bob = privateKeyToAccount(bobPk);
  const device = privateKeyToAccount(devicePk);

  if (d.testToken) {
    // Testnet bootstrap through the relayer faucet: test dollars + a little OKB for the organizer.
    const f = await api.faucet(org.address);
    assert.ok(f.ok, JSON.stringify(f));
    await eventually(async () => assert.ok((await pub.getBalance({ address: org.address })) > 0n, 'faucet sent OKB'));
  } else {
    await rpc('anvil_setBalance', [org.address, toHex(10n ** 18n)]);
  }
  await fundUsdt0(alice.address, 100_000_000n, org);
  await fundUsdt0(bob.address, 100_000_000n, org);
  await eventually(async () => assert.ok((await usdt0(alice.address)) > 0n && (await usdt0(bob.address)) > 0n, 'buyers funded'));
  const aliceStart = await usdt0(alice.address);
  const bobStart = await usdt0(bob.address);
  assert.equal(await pub.getBalance({ address: alice.address }), 0n, 'alice has no OKB');
  assert.equal(await pub.getBalance({ address: bob.address }), 0n, 'bob has no OKB');

  // Organizer creates an event (direct transaction).
  const now = Number((await pub.getBlock()).timestamp);
  const wallet = createWalletClient({ chain, account: org, transport: http(RPC) });
  const params = {
    token: USDT0.address,
    price: 5_000_000n,
    capacity: 20,
    walletLimit: 4,
    saleStart: now - 60,
    saleEnd: now + 3600,
    doorsOpen: now + 8,
    start: now + 3700,
    end: now + 7200,
    capCode: 3,
    giftsAllowed: true,
    resaleCutoff: 60,
    royaltyBps: 500,
    holdSecs: 3600,
    attendCode: 2,
    thresholdDays: 7,
    voluntaryDeadline: now + 3000,
    selfCheckIn: false,
  } as const;
  const createHash = await wallet.writeContract({ address: d.fairpass, abi: FairPassAbi, functionName: 'createEvent', args: [params, process.env.E2E_TITLE ?? 'E2E Night', '{"venue":"Automated test"}'] });
  const createReceipt = await pub.waitForTransactionReceipt({ hash: createHash });
  const created = parseEventLogs({ abi: FairPassAbi, logs: createReceipt.logs, eventName: 'EventCreated' });
  const eventId = (created[0].args as { eventId: bigint }).eventId;
  const staffHash = await wallet.writeContract({ address: d.fairpass, abi: FairPassAbi, functionName: 'setStaff', args: [eventId, device.address, true] });
  await pub.waitForTransactionReceipt({ hash: staffHash });

  // 1) Gasless buy of 2 tickets.
  const salt = randomSalt();
  const buy = await api.relay('buy', {
    eventId: eventId.toString(),
    qty: 2,
    buyer: alice.address,
    salt,
    auth: await signAuth(alicePk, 10_000_000n, buyNonce(d.fairpass, eventId, 2, alice.address, salt)),
  });
  assert.ok(buy.ok, JSON.stringify(buy));
  assert.ok(buy.ok && buy.ticketIds?.length === 2);
  const [t1, t2] = (buy.ok ? buy.ticketIds! : []).map(BigInt);
  await eventually(async () => assert.equal(await usdt0(alice.address), aliceStart - 10_000_000n));

  // 2) Scalper listing is refused by the Resale chip; a fair listing is accepted.
  const deadline = BigInt(now + 3600);
  const sigList = async (pk: Hex, ticketId: bigint, price: bigint) =>
    privateKeyToAccount(pk).signTypedData({
      domain: fairpassDomain(d.fairpass),
      types: FAIRPASS_TYPES,
      primaryType: 'List',
      message: { ticketId, price, nonce: await nonceAtLeast(privateKeyToAccount(pk).address, 0n), deadline },
    });
  const scalp = await api.relay('list', { ticketId: t1.toString(), price: '15000000', deadline: deadline.toString(), sig: await sigList(alicePk, t1, 15_000_000n) });
  assert.equal(scalp.ok, false);
  assert.match(scalp.ok ? '' : scalp.error, /Resale rules said no/);
  const fair = await api.relay('list', { ticketId: t1.toString(), price: '5600000', deadline: deadline.toString(), sig: await sigList(alicePk, t1, 5_600_000n) });
  assert.ok(fair.ok, JSON.stringify(fair));

  // 3) Bob buys the resale gaslessly.
  const rsalt = randomSalt();
  const resale = await api.relay('resale', {
    ticketId: t1.toString(),
    buyer: bob.address,
    price: '5600000',
    salt: rsalt,
    auth: await signAuth(bobPk, 5_600_000n, resaleNonce(d.fairpass, t1, 5_600_000n, bob.address, rsalt)),
  });
  assert.ok(resale.ok, JSON.stringify(resale));
  await eventually(async () => {
    const owner = await pub.readContract({ address: d.tickets, abi: FairPassTicketsAbi, functionName: 'ownerOf', args: [t1] });
    assert.equal(owner, bob.address);
    // Alice receives 5.60 − 1% fee − 5% royalty.
    assert.equal(await usdt0(alice.address), aliceStart - 10_000_000n + 5_600_000n - 56_000n - 280_000n);
  });
  void bobStart;

  // 4) Alice gifts ticket 2 to Bob, Bob refunds it (change-of-mind window is open).
  const giftSig = await alice.signTypedData({
    domain: fairpassDomain(d.fairpass),
    types: FAIRPASS_TYPES,
    primaryType: 'Gift',
    message: { ticketId: t2, to: bob.address, nonce: await nonceAtLeast(alice.address, 1n), deadline }, // the listing used nonce 0
  });
  const gift = await api.relay('gift', { ticketId: t2.toString(), to: bob.address, deadline: deadline.toString(), sig: giftSig });
  assert.ok(gift.ok, JSON.stringify(gift));
  await eventually(async () => {
    const holder = await pub.readContract({ address: d.tickets, abi: FairPassTicketsAbi, functionName: 'ownerOf', args: [t2] });
    assert.equal(holder, bob.address);
  });
  const bobBefore = await usdt0(bob.address);
  const refundSig = await bob.signTypedData({
    domain: fairpassDomain(d.fairpass),
    types: FAIRPASS_TYPES,
    primaryType: 'Refund',
    message: { ticketId: t2, nonce: await nonceOf(bob.address), deadline },
  });
  const refund = await api.relay('refund', { ticketId: t2.toString(), deadline: deadline.toString(), sig: refundSig });
  assert.ok(refund.ok, JSON.stringify(refund));
  await eventually(async () => assert.equal((await usdt0(bob.address)) - bobBefore, 5_000_000n));

  // 5) Door: wait for doors to open, then a staff device scans Bob's pass; a second scan is refused.
  while (Number((await pub.getBlock()).timestamp) < params.doorsOpen) await new Promise((r) => setTimeout(r, 1000));
  // Door passes are made at the door and live at most 15 minutes.
  const validUntil = BigInt(Number((await pub.getBlock()).timestamp) + 600);
  const pass = await bob.signTypedData({ domain: fairpassDomain(d.fairpass), types: FAIRPASS_TYPES, primaryType: 'CheckInPass', message: { ticketId: t1, validUntil } });
  const scan = async () => {
    const sd = BigInt(Number((await pub.getBlock()).timestamp) + 300);
    const staffSig = await device.signTypedData({ domain: fairpassDomain(d.fairpass), types: FAIRPASS_TYPES, primaryType: 'StaffScan', message: { ticketId: t1, validUntil, deadline: sd } });
    return api.relay('checkin', { ticketId: t1.toString(), validUntil: validUntil.toString(), holderSig: pass, staff: { staff: device.address, deadline: sd.toString(), sig: staffSig } });
  };
  const first = await scan();
  assert.ok(first.ok, JSON.stringify(first));
  const again = await scan();
  assert.equal(again.ok, false);
  assert.match(again.ok ? '' : again.error, /Door rules said no/);

  // 6) Payout is refused while the money is locked.
  const payout = await api.relay('payout', { eventId: eventId.toString() });
  assert.equal(payout.ok, false);
  assert.match(payout.ok ? '' : payout.error, /Escrow rules said no/);

  // 7) Stats picked everything up.
  let stats = await api.stats();
  await eventually(async () => {
    stats = await api.stats();
    assert.ok(stats.ticketsIssued >= 2 && stats.resales >= 1 && stats.checkIns >= 1 && stats.refunds >= 1, JSON.stringify(stats));
  }, 30_000);
  console.log('stats', stats);
});

test('relayer rejects malformed requests', { skip: !RUN }, async () => {
  const res = await fetch(`${RELAYER}/relay/buy`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ eventId: '-1' }) });
  assert.equal(res.status, 400);
  const unknown = await fetch(`${RELAYER}/relay/drain`, { method: 'POST', body: '{}' });
  assert.equal(unknown.status, 404);
});
