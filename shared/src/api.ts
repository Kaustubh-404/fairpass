// Relayer HTTP API, shared by the app (client) and the relayer (server).
// All uint256 values travel as decimal strings; hex values as 0x-strings.
import type { Address, Hex } from 'viem';

export interface AuthJson {
  validAfter: string;
  validBefore: string;
  v: number;
  r: Hex;
  s: Hex;
}

export interface RelayRequests {
  /** `seats`: screenings only, the seat labels picked on the map (one per ticket). */
  buy: { eventId: string; qty: number; buyer: Address; salt: Hex; auth: AuthJson; seats?: string[] };
  claim: { eventId: string; qty: number; buyer: Address; deadline: string; sig: Hex };
  resale: { ticketId: string; buyer: Address; price: string; salt: Hex; auth: AuthJson };
  list: { ticketId: string; price: string; deadline: string; sig: Hex };
  'cancel-listing': { ticketId: string; deadline: string; sig: Hex };
  gift: { ticketId: string; to: Address; deadline: string; sig: Hex };
  refund: { ticketId: string; deadline: string; sig: Hex };
  checkin: {
    ticketId: string;
    validUntil: string;
    holderSig: Hex;
    staff?: { staff: Address; deadline: string; sig: Hex };
  };
  payout: { eventId: string };
  /** Pay a venue's bill in stablecoins, gas-free (EIP-3009 transferWithAuthorization). */
  pay: { token: Address; from: Address; to: Address; value: string; ref: string; venue?: string; salt: Hex; auth: AuthJson };
}

/** A bill payment the relayer submitted. Splitpay shares one `ref` across several payers. */
export interface BillRecord {
  ref: string;
  venue?: string;
  to: Address;
  from: Address;
  token: Address;
  value: string;
  txHash: Hex;
  at: number;
}

export type RelayAction = keyof RelayRequests;

export type RelayResponse =
  | { ok: true; txHash: Hex; ticketIds?: string[] }
  | { ok: false; error: string; code?: string };

export interface HealthResponse {
  ok: boolean;
  chainId: number;
  fairpass: Address;
  relayer: Address;
  balanceOkb: string;
  block: string;
}

export interface StatsResponse {
  updatedAt: number;
  syncedBlock: string;
  events: number;
  ticketsIssued: number;
  distinctBuyers: number;
  checkIns: number;
  resales: number;
  refunds: number;
  gifts: number;
  /** token address → gross primary + resale volume in units */
  volume: Record<string, string>;
}

export interface FaucetResponse {
  ok: boolean;
  error?: string;
  txHash?: Hex;
  okbTxHash?: Hex;
}

export function createRelayClient(baseUrl: string) {
  const base = baseUrl.replace(/\/$/, '');
  async function call<A extends RelayAction>(action: A, body: RelayRequests[A]): Promise<RelayResponse> {
    const res = await fetch(`${base}/relay/${action}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => null)) as RelayResponse | null;
    if (!json) return { ok: false, error: `Relayer error (${res.status})` };
    return json;
  }
  return {
    relay: call,
    health: async (): Promise<HealthResponse> => (await fetch(`${base}/health`)).json(),
    bills: async (q: { to?: Address; ref?: string }): Promise<BillRecord[]> => {
      const u = new URLSearchParams();
      if (q.to) u.set('to', q.to);
      if (q.ref) u.set('ref', q.ref);
      const r = (await (await fetch(`${base}/bills?${u}`)).json()) as { ok: boolean; bills?: BillRecord[] };
      return r.bills ?? [];
    },
    stats: async (): Promise<StatsResponse> => (await fetch(`${base}/stats`)).json(),
    /** Screenings: seats already taken, and the seat of each ticket. */
    seats: async (eventId: bigint): Promise<{ taken: string[]; byTicket: Record<string, string> }> => {
      const r = (await (await fetch(`${base}/seats?eventId=${eventId}`)).json()) as { ok: boolean; taken?: string[]; byTicket?: Record<string, string> };
      return { taken: r.taken ?? [], byTicket: r.byTicket ?? {} };
    },
    /** Testnet only: test dollars (and a little test OKB for organizers) for an address. */
    faucet: async (address: Address): Promise<FaucetResponse> =>
      (
        await fetch(`${base}/faucet`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ address }),
        })
      ).json(),
  };
}
