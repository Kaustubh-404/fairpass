// Door scanning on a staff phone. The device holds a session key (never a person's wallet); the
// organizer authorizes its address once with setStaff. Scans are signed by the session key and
// relayed (or, without a relayer, sent by the session key itself if it holds a little OKB).
import { createWalletClient, encodeFunctionData, http, recoverTypedDataAddress, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { decodePass, explainError, FAIRPASS_TYPES, FairPassAbi, fairpassDomain } from '@fairpass/shared';
import { chain, deployment, RPC_URL } from '../env';
import { fp, publicClient, relayer } from './client';
import { chainNow, fetchEvent, fetchTicket } from './data';
import { PASS_MAX_AHEAD } from './actions';

const keyName = (eventId: bigint) => `fairpass:staffkey:${deployment.fairpass}:${eventId}`;

export function sessionKey(eventId: bigint): Hex {
  let k: string | null = null;
  try {
    k = localStorage.getItem(keyName(eventId));
  } catch {
    /* no storage: a fresh key per visit */
  }
  if (!k || !/^0x[0-9a-fA-F]{64}$/.test(k)) {
    k = generatePrivateKey();
    try {
      localStorage.setItem(keyName(eventId), k);
    } catch {
      /* ignore */
    }
  }
  return k as Hex;
}

export const sessionAccount = (eventId: bigint) => privateKeyToAccount(sessionKey(eventId));

export type Refusal = 'badpass' | 'wrongevent' | 'used' | 'cancelled' | 'notopen' | 'closed' | 'badsig' | 'expired' | 'ahead' | 'unknown' | 'error';

export type ScanResult =
  | { ok: true; ticketId: bigint; txHash?: Hex; queued?: boolean }
  | { ok: false; ticketId?: bigint; reason: Refusal; detail?: string };

/** Checks everything the contract will check, locally and with free reads, before relaying. */
export async function verifyPass(eventId: bigint, text: string): Promise<ScanResult & { validUntil?: bigint; sig?: Hex }> {
  const pass = decodePass(text);
  if (!pass) return { ok: false, reason: 'badpass' };
  const { ticketId, validUntil, sig } = pass;
  // Passes are made at the door and live at most 15 minutes (the contract's PASS_TTL).
  const now = BigInt(chainNow());
  if (validUntil < now) return { ok: false, ticketId, reason: 'expired' };
  if (validUntil > now + BigInt(PASS_MAX_AHEAD)) return { ok: false, ticketId, reason: 'ahead' };
  let t;
  try {
    t = await fetchTicket(ticketId);
  } catch {
    return { ok: false, ticketId, reason: 'unknown' };
  }
  if (t.eventId !== eventId) return { ok: false, ticketId, reason: 'wrongevent' };
  if (t.used) return { ok: false, ticketId, reason: 'used' };
  const signer = await recoverTypedDataAddress({
    domain: fairpassDomain(deployment.fairpass, chain.id),
    types: FAIRPASS_TYPES,
    primaryType: 'CheckInPass',
    message: { ticketId, validUntil },
    signature: sig,
  }).catch(() => null);
  if (!signer || signer.toLowerCase() !== t.holder.toLowerCase()) return { ok: false, ticketId, reason: 'badsig' };
  const nowS = chainNow();
  const admit = await publicClient.readContract({ ...fp(), functionName: 'previewDoor', args: [ticketId] });
  if (!admit) {
    const ev = await fetchEvent(eventId);
    if (ev.status.cancelled) return { ok: false, ticketId, reason: 'cancelled' };
    if (nowS < ev.schedule.doorsOpen) return { ok: false, ticketId, reason: 'notopen' };
    if (nowS > ev.schedule.end) return { ok: false, ticketId, reason: 'closed' };
    return { ok: false, ticketId, reason: 'used' };
  }
  return { ok: true, ticketId, validUntil, sig };
}

/** Sign the scan with the session key and relay it; fall back to sending it from the session key. */
export async function submitScan(
  eventId: bigint,
  ticketId: bigint,
  validUntil: bigint,
  holderSig: Hex,
  useRelayer: boolean,
): Promise<ScanResult> {
  const staff = sessionAccount(eventId);
  if (useRelayer) {
    const deadline = BigInt(chainNow() + 300);
    const sig = await staff.signTypedData({
      domain: fairpassDomain(deployment.fairpass, chain.id),
      types: FAIRPASS_TYPES,
      primaryType: 'StaffScan',
      message: { ticketId, validUntil, deadline },
    });
    try {
      const res = await relayer.relay('checkin', {
        ticketId: ticketId.toString(),
        validUntil: validUntil.toString(),
        holderSig,
        staff: { staff: staff.address, deadline: deadline.toString(), sig },
      });
      if (!res.ok) return { ok: false, ticketId, reason: 'error', detail: res.error };
      await publicClient.waitForTransactionReceipt({ hash: res.txHash, timeout: 60_000 });
      return { ok: true, ticketId, txHash: res.txHash };
    } catch {
      return { ok: true, ticketId, queued: true };
    }
  }
  try {
    const wallet = createWalletClient({ account: staff, chain, transport: http(RPC_URL) });
    const data = encodeFunctionData({ abi: FairPassAbi, functionName: 'checkIn', args: [ticketId, validUntil, holderSig] });
    await publicClient.call({ account: staff.address, to: deployment.fairpass, data });
    const hash = await wallet.sendTransaction({ to: deployment.fairpass, data });
    const r = await publicClient.waitForTransactionReceipt({ hash, timeout: 60_000 });
    if (r.status !== 'success') return { ok: false, ticketId, reason: 'error', detail: 'Reverted' };
    return { ok: true, ticketId, txHash: hash };
  } catch (e) {
    return { ok: false, ticketId, reason: 'error', detail: explainError(e) };
  }
}

// ------------------------------------------------------------------ offline queue

export interface QueuedScan {
  ticketId: string;
  validUntil: string;
  holderSig: Hex;
  at: number;
}
const queueName = (eventId: bigint) => `fairpass:scanqueue:${deployment.fairpass}:${eventId}`;

export function loadQueue(eventId: bigint): QueuedScan[] {
  try {
    return JSON.parse(localStorage.getItem(queueName(eventId)) ?? '[]') as QueuedScan[];
  } catch {
    return [];
  }
}
export function saveQueue(eventId: bigint, q: QueuedScan[]) {
  try {
    localStorage.setItem(queueName(eventId), JSON.stringify(q));
  } catch {
    /* ignore */
  }
}

export async function isStaffOf(eventId: bigint, who: Address): Promise<boolean> {
  const [isStaff, ev] = await Promise.all([
    publicClient.readContract({ ...fp(), functionName: 'isStaff', args: [eventId, who] }),
    fetchEvent(eventId),
  ]);
  return isStaff || ev.rules.organizer.toLowerCase() === who.toLowerCase();
}
