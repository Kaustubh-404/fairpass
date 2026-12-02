// Turns a validated request into a FairPass call, simulates it, sends it and waits for the receipt.
import { join } from 'node:path';
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  http,
  zeroAddress,
  type Abi,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
} from 'viem';
import { privateKeyToAccount, nonceManager } from 'viem/accounts';
import {
  FairPassAbi,
  billNonce,
  chainFor,
  explainError,
  getDeployment,
  setActiveDeployment,
  tokensFor,
  type BillRecord,
  type Deployment,
} from '@fairpass/shared';
import type { Env } from './env.ts';
import type { Parsed } from './validate.ts';
import { loadJson, saveJson } from './store.ts';
import { Seats } from './seats.ts';

/** A contract call; `address`/`abi` default to FairPass (bill payments go to a stablecoin). */
type Call = { functionName: string; args: readonly unknown[]; address?: Address; abi?: Abi };

const TRANSFER_WITH_AUTH_ABI = [
  {
    type: 'function',
    name: 'transferWithAuthorization',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'from', type: 'address' },
      { name: 'to', type: 'address' },
      { name: 'value', type: 'uint256' },
      { name: 'validAfter', type: 'uint256' },
      { name: 'validBefore', type: 'uint256' },
      { name: 'nonce', type: 'bytes32' },
      { name: 'v', type: 'uint8' },
      { name: 'r', type: 'bytes32' },
      { name: 's', type: 'bytes32' },
    ],
    outputs: [],
  },
] as const satisfies Abi;

export function toCall(p: Parsed): Call {
  switch (p.action) {
    case 'buy':
      return { functionName: 'buyWithAuthorization', args: [p.eventId, p.qty, p.buyer, p.salt, p.auth] };
    case 'claim':
      return { functionName: 'claimBySig', args: [p.eventId, p.qty, p.buyer, p.deadline, p.sig] };
    case 'resale':
      return { functionName: 'buyResaleWithAuthorization', args: [p.ticketId, p.buyer, p.price, p.salt, p.auth] };
    case 'list':
      return { functionName: 'listBySig', args: [p.ticketId, p.price, p.deadline, p.sig] };
    case 'cancel-listing':
      return { functionName: 'cancelListingBySig', args: [p.ticketId, p.deadline, p.sig] };
    case 'gift':
      return { functionName: 'giftBySig', args: [p.ticketId, p.to, p.deadline, p.sig] };
    case 'refund':
      return { functionName: 'refundBySig', args: [p.ticketId, p.deadline, p.sig] };
    case 'checkin':
      return p.staff
        ? { functionName: 'checkInBySig', args: [p.ticketId, p.validUntil, p.holderSig, p.staff] }
        : { functionName: 'checkIn', args: [p.ticketId, p.validUntil, p.holderSig] };
    case 'payout':
      // Relayed payouts always go to the organizer; only the organizer can redirect, directly.
      return { functionName: 'releasePayout', args: [p.eventId, zeroAddress] };
    case 'pay': {
      const nonce = billNonce(p.token, p.to, p.value, p.from, p.ref, p.salt);
      const a = p.auth;
      return {
        address: p.token,
        abi: TRANSFER_WITH_AUTH_ABI,
        functionName: 'transferWithAuthorization',
        args: [p.from, p.to, p.value, a.validAfter, a.validBefore, nonce, a.v, a.r, a.s],
      };
    }
  }
}

interface Ledger {
  day: string;
  spentWei: string;
  claims: Record<string, number>; // eventId → sponsored free claims today
  faucetOkbWei: string; // test OKB dripped today
  dripped: string[]; // addresses that already received test OKB (ever)
}

const today = () => new Date().toISOString().slice(0, 10);

export class Relayer {
  readonly deployment: Deployment;
  readonly fairpass: Address;
  readonly account: ReturnType<typeof privateKeyToAccount>;
  readonly pub: PublicClient;
  readonly wallet: WalletClient;
  private queue: Promise<unknown> = Promise.resolve();
  private env: Env;
  private ledgerFile: string;
  private ledger: Ledger;
  private billsFile: string;
  private bills: BillRecord[];
  readonly seats: Seats;
  /** Highest block in which the relayer saw its own transaction mined. */
  private lastMined = 0n;

  constructor(env: Env) {
    this.env = env;
    this.deployment = getDeployment(env.deployment);
    setActiveDeployment(this.deployment);
    this.fairpass = this.deployment.fairpass;
    const chain = chainFor(this.deployment, env.rpcUrl);
    this.account = privateKeyToAccount(env.relayerKey, { nonceManager });
    this.pub = createPublicClient({ chain, transport: http(env.rpcUrl, { retryCount: 2, timeout: 20_000 }) }) as PublicClient;
    this.wallet = createWalletClient({ chain, account: this.account, transport: http(env.rpcUrl, { retryCount: 0, timeout: 20_000 }) });
    this.ledgerFile = join(env.dataDir, `ledger-${this.deployment.chainId}-${this.account.address.toLowerCase()}.json`);
    const fresh = (): Ledger => ({ day: today(), spentWei: '0', claims: {}, faucetOkbWei: '0', dripped: [] });
    this.ledger = loadJson<Ledger>(this.ledgerFile, fresh);
    this.billsFile = join(env.dataDir, `bills-${this.deployment.chainId}.json`);
    const loaded = loadJson<BillRecord[]>(this.billsFile, () => []);
    this.bills = Array.isArray(loaded) ? loaded : [];
    this.seats = new Seats(this.pub, this.deployment.tickets, this.deployment.chainId, env.dataDir);
    if (!/^\d+$/.test(this.ledger.spentWei) || !/^\d+$/.test(this.ledger.faucetOkbWei)) {
      this.ledger = { ...fresh(), dripped: Array.isArray(this.ledger.dripped) ? this.ledger.dripped : [] };
    }
  }

  /** Serializes sends so nonces never race. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private rollDay() {
    if (this.ledger.day !== today()) {
      this.ledger = { ...this.ledger, day: today(), spentWei: '0', claims: {}, faucetOkbWei: '0' };
    }
  }

  private checkBudget(costWei: bigint) {
    this.rollDay();
    if (BigInt(this.ledger.spentWei) + costWei > this.env.dailyGasBudgetWei) {
      throw new UserError('The relayer reached its daily gas budget. Please try again tomorrow or pay the gas from your own wallet.');
    }
  }

  private record(costWei: bigint) {
    this.rollDay();
    this.ledger.spentWei = (BigInt(this.ledger.spentWei) + costWei).toString();
    saveJson(this.ledgerFile, this.ledger);
  }

  /**
   * Simulates against state at least as new as the relayer's last mined transaction. Public RPCs
   * are load-balanced and a node can lag a block behind; pinning the block makes a lagging node
   * error (and we retry) instead of silently simulating against stale state.
   */
  private async estimate(call: Call): Promise<bigint> {
    let last: unknown;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const head = await this.pub.getBlockNumber({ cacheTime: 0 });
        const blockNumber = head > this.lastMined ? head : this.lastMined;
        return await this.pub.estimateContractGas({
          address: call.address ?? this.fairpass,
          abi: call.abi ?? FairPassAbi,
          functionName: call.functionName as never,
          args: call.args as never,
          account: this.account.address,
          blockNumber,
        });
      } catch (e) {
        last = e;
        await new Promise((r) => setTimeout(r, 1200));
      }
    }
    throw new UserError(explainError(last));
  }

  /** Validates a request against the chain without sending anything. Throws UserError if it would fail. */
  async prepare(p: Parsed): Promise<{ call: Call; gas: bigint }> {
    if (p.action === 'claim') {
      this.rollDay();
      const used = this.ledger.claims[p.eventId.toString()] ?? 0;
      if (used >= this.env.claimsPerEventPerDay) {
        throw new UserError('Free gas-less claims for this event are used up for today. You can still claim from your own wallet.');
      }
    }
    if (p.action === 'pay') await this.checkBill(p);
    if (p.action === 'buy' && p.seats) await this.checkSeats(p.eventId, p.seats);
    const call = toCall(p);
    const gas = ((await this.estimate(call)) * 12n) / 10n;
    if (gas > this.env.maxGasPerTx) throw new UserError('This action needs more gas than the relayer allows.');
    return { call, gas };
  }

  /** Re-simulates inside the send queue (state may have changed while waiting) and sends. */
  async send(p: Parsed, prepared: { call: Call; gas: bigint }): Promise<{ txHash: Hex; ticketIds?: string[] }> {
    const { call } = prepared;
    return this.serial(async () => {
      // Another purchase may have taken a picked seat while this one waited in the queue.
      if (p.action === 'buy' && p.seats) await this.checkSeats(p.eventId, p.seats);
      const gas = ((await this.estimate(call)) * 12n) / 10n;
      const gasPrice = await this.pub.getGasPrice();
      this.checkBudget(gas * gasPrice);
      const hash = await this.wallet.writeContract({
        address: call.address ?? this.fairpass,
        abi: call.abi ?? FairPassAbi,
        functionName: call.functionName as never,
        args: call.args as never,
        gas,
        account: this.account,
        chain: this.wallet.chain,
      });
      const receipt = await this.pub.waitForTransactionReceipt({ hash, timeout: 60_000 });
      if (receipt.blockNumber > this.lastMined) this.lastMined = receipt.blockNumber;
      // OP-stack L1 data fee; some RPCs return it as a hex string rather than a bigint.
      const rawL1 = (receipt as { l1Fee?: unknown }).l1Fee;
      const l1Fee = typeof rawL1 === 'bigint' ? rawL1 : typeof rawL1 === 'string' && rawL1 ? BigInt(rawL1) : 0n;
      this.record(receipt.gasUsed * receipt.effectiveGasPrice + l1Fee);
      if (p.action === 'claim') {
        const k = p.eventId.toString();
        this.ledger.claims[k] = (this.ledger.claims[k] ?? 0) + 1;
        saveJson(this.ledgerFile, this.ledger);
      }
      if (receipt.status !== 'success') throw new UserError(await this.revertReason(call, receipt.blockNumber));
      if (p.action === 'pay') {
        this.bills.push({ ref: p.ref, venue: p.venue, to: p.to, from: p.from, token: p.token, value: p.value.toString(), txHash: hash, at: Date.now() });
        if (this.bills.length > 20_000) this.bills = this.bills.slice(-20_000);
        saveJson(this.billsFile, this.bills);
      }
      const ticketIds: string[] = [];
      for (const log of receipt.logs) {
        if (log.address.toLowerCase() !== this.fairpass.toLowerCase()) continue;
        try {
          const ev = decodeEventLog({ abi: FairPassAbi, data: log.data, topics: log.topics });
          if (ev.eventName === 'TicketsIssued') {
            const a = ev.args as unknown as { firstTicketId: bigint; qty: number };
            for (let i = 0n; i < BigInt(a.qty); i++) ticketIds.push((a.firstTicketId + i).toString());
          }
        } catch {
          /* not a FairPass event */
        }
      }
      if (p.action === 'buy' && p.seats) this.seats.record(p.eventId, p.seats, ticketIds);
      return { txHash: hash, ticketIds: ticketIds.length ? ticketIds : undefined };
    });
  }

  /** Re-runs a reverted call at its block to recover the human reason. */
  private async revertReason(call: Call, blockNumber: bigint): Promise<string> {
    try {
      await this.pub.simulateContract({
        address: call.address ?? this.fairpass,
        abi: call.abi ?? FairPassAbi,
        functionName: call.functionName as never,
        args: call.args as never,
        account: this.account.address,
        blockNumber: blockNumber - 1n,
      });
    } catch (e) {
      return explainError(e);
    }
    return 'The transaction was mined but reverted (the state changed just before it ran).';
  }

  /**
   * Bill payments: only accepted stablecoins, only to a FairPass organizer (so the relayer is not a
   * general free-transfer service), only up to MAX_BILL_UNITS.
   */
  private async checkBill(p: Extract<Parsed, { action: 'pay' }>) {
    const accepted = [...tokensFor(this.deployment).map((t) => t.address.toLowerCase()), this.deployment.testToken?.toLowerCase()];
    if (!accepted.includes(p.token.toLowerCase())) throw new UserError('That token is not accepted for bills.');
    if (p.value > this.env.maxBillUnits) throw new UserError('This bill is larger than the gas-free limit. Pay it from your own wallet.');
    if (p.from.toLowerCase() === p.to.toLowerCase()) throw new UserError('You cannot pay yourself.');
    const events = (await this.pub.readContract({ address: this.fairpass, abi: FairPassAbi, functionName: 'eventsOf', args: [p.to] })) as readonly bigint[];
    if (events.length === 0) throw new UserError('That address is not a venue on FairPass.');
  }

  private async checkSeats(eventId: bigint, seats: string[]) {
    const ev = (await this.pub.readContract({ address: this.fairpass, abi: FairPassAbi, functionName: 'getEvent', args: [eventId] })) as unknown as [
      { capacity: number },
      unknown,
      unknown,
      string,
      string,
    ];
    const why = await this.seats.check(eventId, Number(ev[0].capacity), seats);
    if (why) throw new UserError(why);
  }

  /** Bill payments, newest first, filtered by venue address and/or bill reference. */
  billsFor(q: { to?: Address; ref?: string }, limit = 200): BillRecord[] {
    const to = q.to?.toLowerCase();
    return this.bills
      .filter((b) => (!to || b.to.toLowerCase() === to) && (!q.ref || b.ref === q.ref))
      .slice(-limit)
      .reverse();
  }

  async relay(p: Parsed) {
    return this.send(p, await this.prepare(p));
  }

  /**
   * Testnet only: mints faucet dollars to `to` and, once per address, a little test OKB so it can
   * create events. The token enforces a per-address cooldown; OKB drips are capped per day.
   */
  async faucet(to: Address): Promise<{ txHash: Hex; okbTxHash?: Hex }> {
    const token = this.deployment.testToken;
    if (!token) throw new UserError('The faucet only exists on testnet.');
    const faucetAbi = [
      { type: 'function', name: 'faucetTo', stateMutability: 'nonpayable', inputs: [{ name: 'to', type: 'address' }], outputs: [] },
    ] as const;
    try {
      await this.pub.simulateContract({ address: token, abi: faucetAbi, functionName: 'faucetTo', args: [to], account: this.account.address });
    } catch (e) {
      const msg = explainError(e);
      throw new UserError(/cooldown/i.test(msg) ? 'This address already got test dollars in the last 24 hours.' : msg);
    }
    return this.serial(async () => {
      const gasPrice = await this.pub.getGasPrice();
      this.checkBudget(200_000n * gasPrice);
      const txHash = await this.wallet.writeContract({ address: token, abi: faucetAbi, functionName: 'faucetTo', args: [to], account: this.account, chain: this.wallet.chain });
      const r1 = await this.pub.waitForTransactionReceipt({ hash: txHash, timeout: 60_000 });
      this.record(r1.gasUsed * r1.effectiveGasPrice);
      let okbTxHash: Hex | undefined;
      const drip = this.env.faucetOkbDripWei;
      this.rollDay();
      const already = this.ledger.dripped.includes(to.toLowerCase());
      const dayOk = BigInt(this.ledger.faucetOkbWei) + drip <= this.env.faucetOkbPerDayWei;
      if (!already && dayOk && (await this.pub.getBalance({ address: to })) < drip / 2n) {
        okbTxHash = await this.wallet.sendTransaction({ to, value: drip, account: this.account, chain: this.wallet.chain });
        const r2 = await this.pub.waitForTransactionReceipt({ hash: okbTxHash, timeout: 60_000 });
        this.ledger.dripped.push(to.toLowerCase());
        this.ledger.faucetOkbWei = (BigInt(this.ledger.faucetOkbWei) + drip).toString();
        this.record(r2.gasUsed * r2.effectiveGasPrice);
      }
      return { txHash, okbTxHash };
    });
  }

  async health() {
    const [balance, block, chainId] = await Promise.all([
      this.pub.getBalance({ address: this.account.address }),
      this.pub.getBlockNumber(),
      this.pub.getChainId(),
    ]);
    this.rollDay();
    return { chainId, block, balance, spentTodayWei: BigInt(this.ledger.spentWei), budgetWei: this.env.dailyGasBudgetWei };
  }
}

/** An error whose message is safe and useful to show the user. */
export class UserError extends Error {}
