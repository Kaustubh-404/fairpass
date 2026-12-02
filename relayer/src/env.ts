import { isAddress, type Address, type Hex } from 'viem';

function req(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env ${name}`);
  return v;
}

export interface Env {
  relayerKey: Hex;
  rpcUrl: string;
  deployment: string;
  port: number;
  allowedOrigins: string[];
  maxGasPerTx: bigint;
  dailyGasBudgetWei: bigint;
  ipPerMinute: number;
  dataDir: string;
  teamAddresses: Address[];
  /** Behind a proxy that appends the client IP to X-Forwarded-For. */
  trustProxy: boolean;
  /** Sponsored (gasless) free-ticket claims per event per day. */
  claimsPerEventPerDay: number;
  /** Testnet faucet: test OKB per new address, and per day in total. */
  faucetOkbDripWei: bigint;
  faucetOkbPerDayWei: bigint;
  /** Testnet faucet requests per client IP per hour. */
  faucetPerIpPerHour: number;
  /** Largest bill the relayer will pay gas for, in token units (6 decimals). */
  maxBillUnits: bigint;
}

export function loadEnv(): Env {
  const key = req('RELAYER_KEY');
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error('RELAYER_KEY must be a 0x-prefixed 32-byte hex key');
  const team = (process.env.TEAM_ADDRESSES ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const a of team) if (!isAddress(a)) throw new Error(`TEAM_ADDRESSES: bad address ${a}`);
  return {
    relayerKey: key as Hex,
    rpcUrl: process.env.RPC_URL ?? 'https://rpc.xlayer.tech',
    deployment: process.env.DEPLOYMENT ?? '196',
    port: Number(process.env.PORT ?? 8787),
    allowedOrigins: (process.env.ALLOWED_ORIGINS ?? '*').split(',').map((s) => s.trim()),
    maxGasPerTx: BigInt(process.env.MAX_GAS_PER_TX ?? 15_000_000),
    // Default 0.2 OKB/day of gas: at ~0.02 gwei that is ~10 billion gas, far above real use.
    dailyGasBudgetWei: BigInt(process.env.DAILY_GAS_BUDGET_WEI ?? 200_000_000_000_000_000n),
    ipPerMinute: Number(process.env.IP_PER_MINUTE ?? 30),
    dataDir: process.env.DATA_DIR ?? './data',
    teamAddresses: team as Address[],
    trustProxy: process.env.TRUST_PROXY === '1',
    claimsPerEventPerDay: Number(process.env.CLAIMS_PER_EVENT_PER_DAY ?? 300),
    faucetOkbDripWei: BigInt(process.env.FAUCET_OKB_DRIP_WEI ?? 5_000_000_000_000_000n),
    faucetOkbPerDayWei: BigInt(process.env.FAUCET_OKB_PER_DAY_WEI ?? 100_000_000_000_000_000n),
    faucetPerIpPerHour: Number(process.env.FAUCET_PER_IP_PER_HOUR ?? 5),
    maxBillUnits: BigInt(process.env.MAX_BILL_UNITS ?? 2_000_000_000n), // 2,000.00
  };
}
