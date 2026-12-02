// EIP-712 definitions for FairPass gasless actions and EIP-3009 payments.
import { encodeAbiParameters, keccak256, toHex, type Address, type Hex } from 'viem';
import type { StableToken } from './tokens.ts';
import { activeDeployment } from './config.ts';

/** Chain id of the active deployment (X Layer mainnet if none was set). */
const cid = () => activeDeployment()?.chainId ?? 196;

export const fairpassDomain = (fairpass: Address, chainId = cid()) =>
  ({ name: 'FairPass', version: '1', chainId, verifyingContract: fairpass }) as const;

export const FAIRPASS_TYPES = {
  Claim: [
    { name: 'eventId', type: 'uint256' },
    { name: 'qty', type: 'uint8' },
    { name: 'buyer', type: 'address' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint64' },
  ],
  List: [
    { name: 'ticketId', type: 'uint256' },
    { name: 'price', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint64' },
  ],
  CancelListing: [
    { name: 'ticketId', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint64' },
  ],
  Gift: [
    { name: 'ticketId', type: 'uint256' },
    { name: 'to', type: 'address' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint64' },
  ],
  Refund: [
    { name: 'ticketId', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint64' },
  ],
  CheckInPass: [
    { name: 'ticketId', type: 'uint256' },
    { name: 'validUntil', type: 'uint64' },
  ],
  StaffScan: [
    { name: 'ticketId', type: 'uint256' },
    { name: 'validUntil', type: 'uint64' },
    { name: 'deadline', type: 'uint64' },
  ],
} as const;

export const RECEIVE_WITH_AUTHORIZATION_TYPES = {
  ReceiveWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
} as const;

export const tokenDomain = (t: StableToken, chainId = cid()) =>
  ({ name: t.eip712.name, version: t.eip712.version, chainId, verifyingContract: t.address }) as const;

const BUY_TAG = keccak256(toHex('FairPass.buy'));
const RESALE_TAG = keccak256(toHex('FairPass.resale'));

/** Mirrors FairPass.buyNonce — the EIP-3009 nonce that binds a payment to one purchase. */
export function buyNonce(fairpass: Address, eventId: bigint, qty: number, buyer: Address, salt: Hex, chainId = cid()): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint256' }, { type: 'uint8' }, { type: 'address' }, { type: 'bytes32' }],
      [BUY_TAG, BigInt(chainId), fairpass, eventId, qty, buyer, salt],
    ),
  );
}

/** Mirrors FairPass.resaleNonce. */
export function resaleNonce(fairpass: Address, ticketId: bigint, price: bigint, buyer: Address, salt: Hex, chainId = cid()): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'address' }, { type: 'bytes32' }],
      [RESALE_TAG, BigInt(chainId), fairpass, ticketId, price, buyer, salt],
    ),
  );
}

export const TRANSFER_WITH_AUTHORIZATION_TYPES = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
} as const;

const BILL_TAG = keccak256(toHex('FairPass.bill'));

/**
 * The EIP-3009 nonce of a bill payment. It binds the payment to its bill reference, so whoever
 * submits the signed transfer cannot file it under another bill.
 */
export function billNonce(token: Address, to: Address, value: bigint, from: Address, ref: string, salt: Hex, chainId = cid()): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'address' }, { type: 'uint256' }, { type: 'address' }, { type: 'bytes32' }, { type: 'bytes32' }],
      [BILL_TAG, BigInt(chainId), token, to, value, from, keccak256(toHex(ref)), salt],
    ),
  );
}

/** A bill reference: 6–40 lowercase letters, digits and dashes. */
export const BILL_REF = /^[a-z0-9-]{6,40}$/;

export function randomSalt(): Hex {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return toHex(b);
}

/** QR payload for a door pass: "fp1.<ticketId>.<validUntil>.<signature>". */
export function encodePass(ticketId: bigint, validUntil: bigint, sig: Hex): string {
  return `fp1.${ticketId}.${validUntil}.${sig}`;
}

export function decodePass(text: string): { ticketId: bigint; validUntil: bigint; sig: Hex } | null {
  const m = /^fp1\.(\d+)\.(\d+)\.(0x[0-9a-fA-F]{130})$/.exec(text.trim());
  if (!m) return null;
  return { ticketId: BigInt(m[1]), validUntil: BigInt(m[2]), sig: m[3] as Hex };
}
