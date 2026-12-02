// Strict request validation. Everything that reaches the chain layer is typed and bounded.
import { getAddress, isAddress, isHex, type Address, type Hex } from 'viem';
import { BILL_REF, SEAT_RE, type AuthJson, type RelayAction, type RelayRequests } from '@fairpass/shared';

export class BadRequest extends Error {}

const U256_MAX = (1n << 256n) - 1n;

function obj(v: unknown, what: string): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new BadRequest(`${what} must be an object`);
  return v as Record<string, unknown>;
}

function uint(v: unknown, name: string, max: bigint = U256_MAX): bigint {
  if (typeof v !== 'string' && typeof v !== 'number') throw new BadRequest(`${name} must be a decimal string`);
  const s = String(v);
  if (!/^\d{1,78}$/.test(s)) throw new BadRequest(`${name} must be a non-negative integer`);
  const n = BigInt(s);
  if (n > max) throw new BadRequest(`${name} is too large`);
  return n;
}

function addr(v: unknown, name: string): Address {
  if (typeof v !== 'string' || !isAddress(v)) throw new BadRequest(`${name} must be an address`);
  return getAddress(v);
}

function hex(v: unknown, name: string, bytes?: number): Hex {
  if (typeof v !== 'string' || !isHex(v, { strict: true })) throw new BadRequest(`${name} must be hex`);
  if (bytes !== undefined && v.length !== 2 + bytes * 2) throw new BadRequest(`${name} must be ${bytes} bytes`);
  return v as Hex;
}

function sig(v: unknown, name: string): Hex {
  const h = hex(v, name);
  if (h.length < 132 || h.length > 2 + 2 * 2048) throw new BadRequest(`${name} has a bad length`);
  return h;
}

function qty(v: unknown): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 20) throw new BadRequest('qty must be 1-20');
  return n;
}

export interface Auth {
  validAfter: bigint;
  validBefore: bigint;
  v: number;
  r: Hex;
  s: Hex;
}

function auth(v: unknown): Auth {
  const a = obj(v, 'auth') as Partial<AuthJson>;
  const vv = Number(a.v);
  if (vv !== 27 && vv !== 28) throw new BadRequest('auth.v must be 27 or 28');
  return {
    validAfter: uint(a.validAfter, 'auth.validAfter'),
    validBefore: uint(a.validBefore, 'auth.validBefore'),
    v: vv,
    r: hex(a.r, 'auth.r', 32),
    s: hex(a.s, 'auth.s', 32),
  };
}

const U64 = (1n << 64n) - 1n;

export type Parsed =
  | { action: 'buy'; eventId: bigint; qty: number; buyer: Address; salt: Hex; auth: Auth; seats?: string[] }
  | { action: 'claim'; eventId: bigint; qty: number; buyer: Address; deadline: bigint; sig: Hex }
  | { action: 'resale'; ticketId: bigint; buyer: Address; price: bigint; salt: Hex; auth: Auth }
  | { action: 'list'; ticketId: bigint; price: bigint; deadline: bigint; sig: Hex }
  | { action: 'cancel-listing'; ticketId: bigint; deadline: bigint; sig: Hex }
  | { action: 'gift'; ticketId: bigint; to: Address; deadline: bigint; sig: Hex }
  | { action: 'refund'; ticketId: bigint; deadline: bigint; sig: Hex }
  | {
      action: 'checkin';
      ticketId: bigint;
      validUntil: bigint;
      holderSig: Hex;
      staff?: { staff: Address; deadline: bigint; sig: Hex };
    }
  | { action: 'payout'; eventId: bigint }
  | { action: 'pay'; token: Address; from: Address; to: Address; value: bigint; ref: string; venue?: string; salt: Hex; auth: Auth };

export const ACTIONS: RelayAction[] = ['buy', 'claim', 'resale', 'list', 'cancel-listing', 'gift', 'refund', 'checkin', 'payout', 'pay'];

export function parse(action: string, body: unknown): Parsed {
  const b = obj(body, 'body') as Record<string, unknown>;
  switch (action as RelayAction) {
    case 'buy': {
      const n = qty(b.qty);
      let seats: string[] | undefined;
      if (b.seats !== undefined && b.seats !== null) {
        if (!Array.isArray(b.seats) || b.seats.length !== n || !b.seats.every((x) => typeof x === 'string' && SEAT_RE.test(x)))
          throw new BadRequest('seats must list one seat label (like "C7") per ticket');
        seats = b.seats as string[];
      }
      return { action: 'buy', eventId: uint(b.eventId, 'eventId'), qty: n, buyer: addr(b.buyer, 'buyer'), salt: hex(b.salt, 'salt', 32), auth: auth(b.auth), seats };
    }
    case 'claim':
      return { action: 'claim', eventId: uint(b.eventId, 'eventId'), qty: qty(b.qty), buyer: addr(b.buyer, 'buyer'), deadline: uint(b.deadline, 'deadline', U64), sig: sig(b.sig, 'sig') };
    case 'resale':
      return { action: 'resale', ticketId: uint(b.ticketId, 'ticketId'), buyer: addr(b.buyer, 'buyer'), price: uint(b.price, 'price'), salt: hex(b.salt, 'salt', 32), auth: auth(b.auth) };
    case 'list':
      return { action: 'list', ticketId: uint(b.ticketId, 'ticketId'), price: uint(b.price, 'price'), deadline: uint(b.deadline, 'deadline', U64), sig: sig(b.sig, 'sig') };
    case 'cancel-listing':
      return { action: 'cancel-listing', ticketId: uint(b.ticketId, 'ticketId'), deadline: uint(b.deadline, 'deadline', U64), sig: sig(b.sig, 'sig') };
    case 'gift':
      return { action: 'gift', ticketId: uint(b.ticketId, 'ticketId'), to: addr(b.to, 'to'), deadline: uint(b.deadline, 'deadline', U64), sig: sig(b.sig, 'sig') };
    case 'refund':
      return { action: 'refund', ticketId: uint(b.ticketId, 'ticketId'), deadline: uint(b.deadline, 'deadline', U64), sig: sig(b.sig, 'sig') };
    case 'checkin': {
      let staff: { staff: Address; deadline: bigint; sig: Hex } | undefined;
      if (b.staff !== undefined && b.staff !== null) {
        const s = obj(b.staff, 'staff');
        staff = { staff: addr(s.staff, 'staff.staff'), deadline: uint(s.deadline, 'staff.deadline', U64), sig: sig(s.sig, 'staff.sig') };
      }
      return { action: 'checkin', ticketId: uint(b.ticketId, 'ticketId'), validUntil: uint(b.validUntil, 'validUntil', U64), holderSig: sig(b.holderSig, 'holderSig'), staff };
    }
    case 'payout':
      return { action: 'payout', eventId: uint(b.eventId, 'eventId') };
    case 'pay': {
      if (typeof b.ref !== 'string' || !BILL_REF.test(b.ref)) throw new BadRequest('ref must be 6-40 lowercase letters, digits or dashes');
      if (b.venue !== undefined && (typeof b.venue !== 'string' || !/^[a-z0-9-]{1,40}$/.test(b.venue))) throw new BadRequest('venue must be a venue id');
      const value = uint(b.value, 'value');
      if (value === 0n) throw new BadRequest('value must be positive');
      return {
        action: 'pay',
        token: addr(b.token, 'token'),
        from: addr(b.from, 'from'),
        to: addr(b.to, 'to'),
        value,
        ref: b.ref,
        venue: b.venue as string | undefined,
        salt: hex(b.salt, 'salt', 32),
        auth: auth(b.auth),
      };
    }
    default:
      throw new BadRequest(`Unknown action "${action}"`);
  }
}

/** Key used for per-identity rate limiting (the signer whose intent we relay). */
export function identity(p: Parsed): string {
  switch (p.action) {
    case 'buy':
    case 'claim':
    case 'resale':
      return p.buyer.toLowerCase();
    case 'checkin':
      return p.staff ? p.staff.staff.toLowerCase() : `ticket:${p.ticketId}`;
    case 'payout':
      return `event:${p.eventId}`;
    case 'pay':
      return p.from.toLowerCase();
    default:
      return `ticket:${p.ticketId}`;
  }
}

export type { RelayRequests };
