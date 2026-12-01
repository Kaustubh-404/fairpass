import type { Address } from 'viem';
import { activeDeployment, type Deployment } from './config.ts';

export interface StableToken {
  key: 'USDT0' | 'USDG' | 'USDC' | 'tUSD';
  address: Address;
  /** Display symbol. */
  symbol: string;
  decimals: 6;
  /** EIP-712 domain used by EIP-3009 (verified against each token's DOMAIN_SEPARATOR on X Layer). */
  eip712: { name: string; version: string };
}

export const STABLES: StableToken[] = [
  {
    key: 'USDT0',
    address: '0x779Ded0c9e1022225f8E0630b35a9b54bE713736',
    symbol: 'USDT0',
    decimals: 6,
    eip712: { name: 'USD₮0', version: '1' },
  },
  {
    key: 'USDG',
    address: '0x4ae46a509F6b1D9056937BA4500cb143933D2dc8',
    symbol: 'USDG',
    decimals: 6,
    eip712: { name: 'Global Dollar', version: '1' },
  },
  {
    key: 'USDC',
    address: '0x74b7F16337b8972027F6196A17a631aC6dE26d22',
    symbol: 'USDC',
    decimals: 6,
    eip712: { name: 'USD Coin', version: '2' },
  },
];

export const ZERO: Address = '0x0000000000000000000000000000000000000000';

/** Payment tokens of a deployment: the testnet faucet dollar, or the mainnet stablecoins. */
export function tokensFor(d: Deployment | undefined): StableToken[] {
  if (d?.testToken) {
    return [
      {
        key: 'tUSD',
        address: d.testToken,
        symbol: d.testTokenSymbol ?? 'tUSD',
        decimals: 6,
        eip712: { name: d.testTokenName ?? 'FairPass Test Dollar', version: '1' },
      },
    ];
  }
  return STABLES;
}

export const activeTokens = () => tokensFor(activeDeployment());

export function tokenByAddress(a: string): StableToken | undefined {
  return [...activeTokens(), ...STABLES].find((t) => t.address.toLowerCase() === a.toLowerCase());
}

/** 6-decimal units → "20.00". */
export function formatAmount(units: bigint, decimals = 6): string {
  const neg = units < 0n;
  const v = neg ? -units : units;
  const whole = v / 10n ** BigInt(decimals);
  const frac = (v % 10n ** BigInt(decimals)).toString().padStart(decimals, '0').slice(0, 2);
  return `${neg ? '-' : ''}${whole.toLocaleString('en-US')}.${frac}`;
}

/** "20.5" → 20_500_000n (rounds down to whole cents; FairPass prices are on a 0.01 grid). */
export function parseAmount(text: string, decimals = 6): bigint {
  const clean = text.trim().replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(clean)) throw new Error('Enter an amount like 20 or 20.50');
  const [w, f = ''] = clean.split('.');
  const cents = (f + '00').slice(0, 2);
  return BigInt(w) * 10n ** BigInt(decimals) + BigInt(cents) * 10n ** BigInt(decimals - 2);
}
