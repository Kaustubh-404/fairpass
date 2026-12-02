// Every user action, in two flavours: gasless (sign, relayer pays gas) and direct (wallet tx).
// Each UI flow runs the matching preview first (see previews below) and shows the chip's verdict.
import {
  encodeFunctionData,
  erc20Abi,
  parseEventLogs,
  parseSignature,
  zeroAddress,
  type ContractFunctionArgs,
  type ContractFunctionName,
  type Address,
  type Hex,
  type WalletClient,
} from 'viem';
import {
  billNonce,
  buyNonce,
  explainError,
  FAIRPASS_TYPES,
  FairPassAbi,
  fairpassDomain,
  randomSalt,
  RECEIVE_WITH_AUTHORIZATION_TYPES,
  resaleNonce,
  tokenDomain,
  TRANSFER_WITH_AUTHORIZATION_TYPES,
  type AuthJson,
  type RelayAction,
  type RelayRequests,
  type StableToken,
} from '@fairpass/shared';
import { chain, deployment } from '../env';
import { chainNow, type EventData } from './data';
import { fp, publicClient, relayer } from './client';

export type Mode = 'gasless' | 'direct';
export interface Ctx {
  wallet: WalletClient;
  account: Address;
}
export interface TxResult {
  txHash: Hex;
  ticketIds?: bigint[];
}

const domain = () => fairpassDomain(deployment.fairpass, chain.id);

// ------------------------------------------------------------------ plumbing

async function waitOk(hash: Hex) {
  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 90_000 });
  if (receipt.status !== 'success') throw new Error('The transaction was reverted.');
  return receipt;
}

/** Simulate, then send from the user's wallet, then wait for it to land. */
async function sendTx(ctx: Ctx, to: Address, data: Hex) {
  await publicClient.call({ account: ctx.account, to, data });
  const hash = await ctx.wallet.sendTransaction({ account: ctx.account, chain, to, data });
  const receipt = await waitOk(hash);
  return { hash, receipt };
}

type WriteFn = ContractFunctionName<typeof FairPassAbi, 'nonpayable' | 'payable'>;
function fpData<F extends WriteFn>(functionName: F, args: ContractFunctionArgs<typeof FairPassAbi, 'nonpayable' | 'payable', F>): Hex {
  return encodeFunctionData({ abi: FairPassAbi, functionName, args } as never);
}

async function relay<A extends RelayAction>(action: A, body: RelayRequests[A], used?: { signer: Address; nonce: bigint }): Promise<Hex> {
  let res;
  try {
    res = await relayer.relay(action, body);
  } catch {
    throw new Error('The gas-free service is unreachable. Try again, or pay the gas from your wallet.');
  }
  if (!res.ok) throw new Error(res.error);
  if (used) markNonceUsed(used.signer, used.nonce);
  await waitOk(res.txHash);
  return res.txHash;
}

// A lagging public RPC node may return an old nonce right after a relayed action. Sign with
// max(chain nonce, last nonce this browser saw consumed + 1); record a nonce only once its relay
// succeeded, so a failed relay never leaves the cache ahead of the chain.
const NONCE_KEY = (a: Address) => `fairpass:nonce:${deployment.fairpass}:${a.toLowerCase()}`;
function lastUsedNonce(a: Address): bigint | undefined {
  try {
    const v = localStorage.getItem(NONCE_KEY(a));
    return v && /^\d+$/.test(v) ? BigInt(v) : undefined;
  } catch {
    return undefined;
  }
}
function markNonceUsed(a: Address, n: bigint) {
  const last = lastUsedNonce(a);
  if (last !== undefined && last >= n) return;
  try {
    localStorage.setItem(NONCE_KEY(a), n.toString());
  } catch {
    /* memory-less fallback: the chain nonce alone */
  }
}
async function nonceOf(a: Address): Promise<bigint> {
  const chainNonce = await publicClient.readContract({ ...fp(), functionName: 'nonces', args: [a] });
  const last = lastUsedNonce(a);
  return last !== undefined && last + 1n > chainNonce ? last + 1n : chainNonce;
}
const deadline = (secs = 3600) => BigInt(chainNow() + secs);

function issuedIds(logs: { address: Address; topics: [Hex, ...Hex[]] | []; data: Hex }[]): bigint[] {
  const evs = parseEventLogs({ abi: FairPassAbi, logs: logs as never, eventName: 'TicketsIssued' });
  return evs.flatMap((e) => Array.from({ length: Number(e.args.qty) }, (_, i) => e.args.firstTicketId + BigInt(i)));
}

async function idsFromTx(hash: Hex) {
  const r = await publicClient.getTransactionReceipt({ hash });
  return issuedIds(r.logs as never);
}

async function signAuth(ctx: Ctx, token: StableToken, value: bigint, nonce: Hex): Promise<AuthJson> {
  const validBefore = deadline(3600);
  const sig = await ctx.wallet.signTypedData({
    account: ctx.account,
    domain: tokenDomain(token, chain.id),
    types: RECEIVE_WITH_AUTHORIZATION_TYPES,
    primaryType: 'ReceiveWithAuthorization',
    message: { from: ctx.account, to: deployment.fairpass, value, validAfter: 0n, validBefore, nonce },
  });
  const { r, s, v, yParity } = parseSignature(sig);
  return { validAfter: '0', validBefore: validBefore.toString(), v: Number(v ?? (yParity === 0 ? 27n : 28n)), r, s };
}

async function ensureAllowance(ctx: Ctx, token: Address, amount: bigint) {
  const allowance = await publicClient.readContract({
    address: token,
    abi: erc20Abi,
    functionName: 'allowance',
    args: [ctx.account, deployment.fairpass],
  });
  if (allowance >= amount) return;
  const data = encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [deployment.fairpass, amount] });
  await sendTx(ctx, token, data);
}

// ------------------------------------------------------------------ previews (free reads)

export const previewSale = (eventId: bigint, qty: number, buyer: Address) =>
  publicClient.readContract({ ...fp(), functionName: 'previewSale', args: [eventId, qty, buyer] });

export const previewResalePrice = (eventId: bigint, price: bigint) =>
  publicClient.readContract({ ...fp(), functionName: 'previewResalePrice', args: [eventId, price] });

export const previewRefund = (ticketId: bigint) =>
  publicClient.readContract({ ...fp(), functionName: 'previewRefund', args: [ticketId] });

export const previewPayout = (eventId: bigint) =>
  publicClient.readContract({ ...fp(), functionName: 'previewPayout', args: [eventId] });

export const previewDoor = (ticketId: bigint) =>
  publicClient.readContract({ ...fp(), functionName: 'previewDoor', args: [ticketId] });

/** The Resale chip's verdict on a gift, by simulating the holder's own `gift` call. */
export async function previewGift(holder: Address, ticketId: bigint, to: Address): Promise<{ ok: boolean; reason?: string }> {
  try {
    await publicClient.call({ account: holder, to: deployment.fairpass, data: fpData('gift', [ticketId, to]) });
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: explainError(e) };
  }
}

// ------------------------------------------------------------------ primary sale

export async function buyTickets(ctx: Ctx, ev: EventData, qty: number, mode: Mode, seats?: string[]): Promise<TxResult> {
  const cost = ev.price * BigInt(qty);
  if (ev.free) return claimFree(ctx, ev, qty, mode);
  if (mode === 'gasless') {
    if (!ev.token) throw new Error('Unknown payment token.');
    const salt = randomSalt();
    const nonce = buyNonce(deployment.fairpass, ev.id, qty, ctx.account, salt, chain.id);
    const auth = await signAuth(ctx, ev.token, cost, nonce);
    const res = await relayer.relay('buy', { eventId: ev.id.toString(), qty, buyer: ctx.account, salt, auth, seats }).catch(() => {
      throw new Error('The gas-free service is unreachable. Try again, or pay the gas from your wallet.');
    });
    if (!res.ok) throw new Error(res.error);
    await waitOk(res.txHash);
    return { txHash: res.txHash, ticketIds: res.ticketIds?.map(BigInt) ?? (await idsFromTx(res.txHash)) };
  }
  await ensureAllowance(ctx, ev.rules.token, cost);
  const { hash, receipt } = await sendTx(ctx, deployment.fairpass, fpData('buy', [ev.id, qty]));
  return { txHash: hash, ticketIds: issuedIds(receipt.logs as never) };
}

export async function claimFree(ctx: Ctx, ev: EventData, qty: number, mode: Mode): Promise<TxResult> {
  if (mode === 'gasless') {
    const nonce = await nonceOf(ctx.account);
    const dl = deadline();
    const sig = await ctx.wallet.signTypedData({
      account: ctx.account,
      domain: domain(),
      types: FAIRPASS_TYPES,
      primaryType: 'Claim',
      message: { eventId: ev.id, qty, buyer: ctx.account, nonce, deadline: dl },
    });
    const res = await relayer
      .relay('claim', { eventId: ev.id.toString(), qty, buyer: ctx.account, deadline: dl.toString(), sig })
      .catch(() => {
        throw new Error('The gas-free service is unreachable. Try again, or pay the gas from your wallet.');
      });
    if (!res.ok) throw new Error(res.error);
    markNonceUsed(ctx.account, nonce);
    await waitOk(res.txHash);
    return { txHash: res.txHash, ticketIds: res.ticketIds?.map(BigInt) ?? (await idsFromTx(res.txHash)) };
  }
  const { hash, receipt } = await sendTx(ctx, deployment.fairpass, fpData('buy', [ev.id, qty]));
  return { txHash: hash, ticketIds: issuedIds(receipt.logs as never) };
}

// ------------------------------------------------------------------ resale market

export async function buyResale(ctx: Ctx, ev: EventData, ticketId: bigint, price: bigint, mode: Mode): Promise<TxResult> {
  if (mode === 'gasless') {
    if (!ev.token) throw new Error('Unknown payment token.');
    const salt = randomSalt();
    const nonce = resaleNonce(deployment.fairpass, ticketId, price, ctx.account, salt, chain.id);
    const auth = await signAuth(ctx, ev.token, price, nonce);
    const txHash = await relay('resale', { ticketId: ticketId.toString(), buyer: ctx.account, price: price.toString(), salt, auth });
    return { txHash, ticketIds: [ticketId] };
  }
  await ensureAllowance(ctx, ev.rules.token, price);
  const { hash } = await sendTx(ctx, deployment.fairpass, fpData('buyResale', [ticketId, price]));
  return { txHash: hash, ticketIds: [ticketId] };
}

export async function listTicket(ctx: Ctx, ticketId: bigint, price: bigint, mode: Mode): Promise<TxResult> {
  if (mode === 'gasless') {
    const nonce = await nonceOf(ctx.account);
    const dl = deadline();
    const sig = await ctx.wallet.signTypedData({
      account: ctx.account,
      domain: domain(),
      types: FAIRPASS_TYPES,
      primaryType: 'List',
      message: { ticketId, price, nonce, deadline: dl },
    });
    return { txHash: await relay('list', { ticketId: ticketId.toString(), price: price.toString(), deadline: dl.toString(), sig }, { signer: ctx.account, nonce }) };
  }
  const { hash } = await sendTx(ctx, deployment.fairpass, fpData('list', [ticketId, price]));
  return { txHash: hash };
}

export async function cancelListing(ctx: Ctx, ticketId: bigint, mode: Mode): Promise<TxResult> {
  if (mode === 'gasless') {
    const nonce = await nonceOf(ctx.account);
    const dl = deadline();
    const sig = await ctx.wallet.signTypedData({
      account: ctx.account,
      domain: domain(),
      types: FAIRPASS_TYPES,
      primaryType: 'CancelListing',
      message: { ticketId, nonce, deadline: dl },
    });
    return { txHash: await relay('cancel-listing', { ticketId: ticketId.toString(), deadline: dl.toString(), sig }, { signer: ctx.account, nonce }) };
  }
  const { hash } = await sendTx(ctx, deployment.fairpass, fpData('cancelListing', [ticketId]));
  return { txHash: hash };
}

export async function giftTicket(ctx: Ctx, ticketId: bigint, to: Address, mode: Mode): Promise<TxResult> {
  if (mode === 'gasless') {
    const nonce = await nonceOf(ctx.account);
    const dl = deadline();
    const sig = await ctx.wallet.signTypedData({
      account: ctx.account,
      domain: domain(),
      types: FAIRPASS_TYPES,
      primaryType: 'Gift',
      message: { ticketId, to, nonce, deadline: dl },
    });
    return { txHash: await relay('gift', { ticketId: ticketId.toString(), to, deadline: dl.toString(), sig }, { signer: ctx.account, nonce }) };
  }
  const { hash } = await sendTx(ctx, deployment.fairpass, fpData('gift', [ticketId, to]));
  return { txHash: hash };
}

export async function refundTicket(ctx: Ctx, ticketId: bigint, mode: Mode): Promise<TxResult> {
  if (mode === 'gasless') {
    const nonce = await nonceOf(ctx.account);
    const dl = deadline();
    const sig = await ctx.wallet.signTypedData({
      account: ctx.account,
      domain: domain(),
      types: FAIRPASS_TYPES,
      primaryType: 'Refund',
      message: { ticketId, nonce, deadline: dl },
    });
    return { txHash: await relay('refund', { ticketId: ticketId.toString(), deadline: dl.toString(), sig }, { signer: ctx.account, nonce }) };
  }
  const { hash } = await sendTx(ctx, deployment.fairpass, fpData('refund', [ticketId]));
  return { txHash: hash };
}

// ------------------------------------------------------------------ door

/** How long a door pass lives. FairPass accepts passes at most 15 minutes ahead (PASS_TTL). */
export const PASS_LIFETIME = 600;
export const PASS_MAX_AHEAD = 900;

export interface DoorPassSig {
  ticketId: bigint;
  validUntil: bigint;
  sig: Hex;
}

/** The holder signs a fresh door pass at the door, valid for 10 minutes. Never cached. */
export async function signPass(ctx: Ctx, ticketId: bigint): Promise<DoorPassSig> {
  const validUntil = BigInt(chainNow() + PASS_LIFETIME);
  const sig = await ctx.wallet.signTypedData({
    account: ctx.account,
    domain: domain(),
    types: FAIRPASS_TYPES,
    primaryType: 'CheckInPass',
    message: { ticketId, validUntil },
  });
  return { ticketId, validUntil, sig };
}

/** Online events: the holder signs a fresh pass and checks themselves in right away. */
export async function selfCheckIn(ctx: Ctx, ticketId: bigint, mode: Mode): Promise<TxResult> {
  const { validUntil, sig: holderSig } = await signPass(ctx, ticketId);
  if (mode === 'gasless') {
    return { txHash: await relay('checkin', { ticketId: ticketId.toString(), validUntil: validUntil.toString(), holderSig }) };
  }
  const { hash } = await sendTx(ctx, deployment.fairpass, fpData('checkIn', [ticketId, validUntil, holderSig]));
  return { txHash: hash };
}

// ------------------------------------------------------------------ organizer

/**
 * Anyone may release a payout; it goes to the organizer. Only the organizer may name another
 * recipient (`to`), which needs their own wallet: the relayer always pays the organizer.
 */
export async function releasePayout(ctx: Ctx | null, eventId: bigint, mode: Mode, to: Address = zeroAddress): Promise<TxResult> {
  if (to === zeroAddress && (mode === 'gasless' || !ctx)) return { txHash: await relay('payout', { eventId: eventId.toString() }) };
  if (!ctx) throw new Error('Connect the organizer wallet to send the payout elsewhere.');
  const { hash } = await sendTx(ctx, deployment.fairpass, fpData('releasePayout', [eventId, to]));
  return { txHash: hash };
}

export interface EventParams {
  token: Address;
  price: bigint;
  capacity: number;
  walletLimit: number;
  saleStart: number;
  saleEnd: number;
  doorsOpen: number;
  start: number;
  end: number;
  capCode: number;
  giftsAllowed: boolean;
  resaleCutoff: number;
  royaltyBps: number;
  holdSecs: number;
  attendCode: number;
  thresholdDays: number;
  voluntaryDeadline: number;
  selfCheckIn: boolean;
}

export const createEventData = (p: EventParams, title: string, metadata: string) =>
  fpData('createEvent', [p, title, metadata]);

/** Dry-run createEvent from the organizer's address; returns a human reason or null if it would pass. */
export async function checkCreateEvent(account: Address, p: EventParams, title: string, metadata: string) {
  try {
    await publicClient.call({ account, to: deployment.fairpass, data: createEventData(p, title, metadata) });
    return null;
  } catch (e) {
    return explainError(e);
  }
}

export async function createEvent(ctx: Ctx, p: EventParams, title: string, metadata: string): Promise<bigint> {
  const { receipt } = await sendTx(ctx, deployment.fairpass, createEventData(p, title, metadata));
  const [log] = parseEventLogs({ abi: FairPassAbi, logs: receipt.logs, eventName: 'EventCreated' });
  if (!log) throw new Error('Event created, but its number could not be read. Check your dashboard.');
  return log.args.eventId;
}

// ------------------------------------------------------------------ venue slots

export const createSlotsData = (p: EventParams, offsets: number[], title: string, metadata: string) =>
  fpData('createSlots', [p, offsets, title, metadata]);

/** Dry-run createSlots; returns a human reason or null if it would pass. */
export async function checkCreateSlots(account: Address, p: EventParams, offsets: number[], title: string, metadata: string) {
  try {
    await publicClient.call({ account, to: deployment.fairpass, data: createSlotsData(p, offsets, title, metadata) });
    return null;
  } catch (e) {
    return explainError(e);
  }
}

/** Creates the slots of one batch in a single transaction; returns their event ids. */
export async function createSlots(ctx: Ctx, p: EventParams, offsets: number[], title: string, metadata: string): Promise<bigint[]> {
  const { receipt } = await sendTx(ctx, deployment.fairpass, createSlotsData(p, offsets, title, metadata));
  return parseEventLogs({ abi: FairPassAbi, logs: receipt.logs, eventName: 'EventCreated' }).map((l) => l.args.eventId);
}

// ------------------------------------------------------------------ bills

/**
 * Pays a venue's bill straight to the venue's wallet. Gasless: an EIP-3009 transfer signature whose
 * nonce is bound to the bill reference, submitted by the relayer. Direct: a plain token transfer.
 */
export async function payBill(
  ctx: Ctx,
  token: StableToken,
  to: Address,
  value: bigint,
  ref: string,
  venue: string | undefined,
  mode: Mode,
): Promise<TxResult> {
  if (mode === 'gasless') {
    const salt = randomSalt();
    const nonce = billNonce(token.address, to, value, ctx.account, ref, salt, chain.id);
    const validBefore = deadline(3600);
    const sig = await ctx.wallet.signTypedData({
      account: ctx.account,
      domain: tokenDomain(token, chain.id),
      types: TRANSFER_WITH_AUTHORIZATION_TYPES,
      primaryType: 'TransferWithAuthorization',
      message: { from: ctx.account, to, value, validAfter: 0n, validBefore, nonce },
    });
    const { r, s, v, yParity } = parseSignature(sig);
    const auth: AuthJson = { validAfter: '0', validBefore: validBefore.toString(), v: Number(v ?? (yParity === 0 ? 27n : 28n)), r, s };
    return { txHash: await relay('pay', { token: token.address, from: ctx.account, to, value: value.toString(), ref, venue, salt, auth }) };
  }
  const data = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, value] });
  const { hash } = await sendTx(ctx, token.address, data);
  return { txHash: hash };
}

export const setStaff = (ctx: Ctx, eventId: bigint, staff: Address, allowed: boolean) =>
  sendTx(ctx, deployment.fairpass, fpData('setStaff', [eventId, staff, allowed]));

export const postpone = (ctx: Ctx, eventId: bigint, start: number, end: number, doorsOpen: number, saleEnd: number) =>
  sendTx(ctx, deployment.fairpass, fpData('postpone', [eventId, start, end, doorsOpen, saleEnd]));

export const cancelEvent = (ctx: Ctx, eventId: bigint) =>
  sendTx(ctx, deployment.fairpass, fpData('cancel', [eventId]));

export const updateMetadata = (ctx: Ctx, eventId: bigint, json: string) =>
  sendTx(ctx, deployment.fairpass, fpData('updateMetadata', [eventId, json]));

