import { defineChain, type Address } from 'viem';
import { deployments } from './generated/deployments.ts';

export const X_LAYER_ID = 196;

export const xLayer = defineChain({
  id: X_LAYER_ID,
  name: 'X Layer',
  nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
  rpcUrls: { default: { http: ['https://rpc.xlayer.tech'] } },
  blockExplorers: { default: { name: 'OKLink', url: 'https://www.oklink.com/xlayer' } },
});

export const X_LAYER_TESTNET_ID = 1952;

export const xLayerTestnet = defineChain({
  id: X_LAYER_TESTNET_ID,
  name: 'X Layer Testnet',
  nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
  rpcUrls: { default: { http: ['https://testrpc.xlayer.tech'] } },
  blockExplorers: { default: { name: 'OKLink', url: 'https://www.oklink.com/xlayer-test' } },
  testnet: true,
});

/** A local anvil fork of X Layer (same chain id). */
export const xLayerFork = (rpc = 'http://127.0.0.1:8545') =>
  defineChain({ ...xLayer, rpcUrls: { default: { http: [rpc] } } });

/** The chain for a deployment, optionally with a custom RPC (e.g. a local fork). */
export function chainFor(d: Pick<Deployment, 'chainId'>, rpc?: string) {
  const base = d.chainId === X_LAYER_TESTNET_ID ? xLayerTestnet : xLayer;
  return rpc ? defineChain({ ...base, rpcUrls: { default: { http: [rpc] } } }) : base;
}

export type DeploymentName = keyof typeof deployments;

export interface Deployment {
  chainId: number;
  block: number;
  factory: Address;
  processor: Address;
  transistors: Address;
  saleChip: number;
  resaleChip: number;
  escrowChip: number;
  doorChip: number;
  ticketArt: Address;
  tickets: Address;
  treasury: Address;
  fairpass: Address;
  USDT0?: Address;
  USDG?: Address;
  USDC?: Address;
  /** Testnet only: rule chips run on the TAP-02 stand-in (TapeOut exists only on mainnet). */
  tapeoutStandIn?: boolean;
  /** Testnet only: faucet dollar with EIP-3009. */
  testToken?: Address;
  testTokenName?: string;
  testTokenSymbol?: string;
}

let active: Deployment | undefined;

/** Call once at startup; explorer links and token lookups follow the active deployment. */
export function setActiveDeployment(d: Deployment) {
  active = d;
}

export function activeDeployment(): Deployment | undefined {
  return active;
}

export const isTestnet = (d: Pick<Deployment, 'chainId'> | undefined = active) => d?.chainId === X_LAYER_TESTNET_ID;

export function getDeployment(name: string): Deployment {
  const d = (deployments as Record<string, unknown>)[name];
  if (!d) throw new Error(`No FairPass deployment named "${name}". Known: ${Object.keys(deployments).join(', ')}`);
  return d as Deployment;
}

const explorerBase = () => (isTestnet() ? 'https://www.oklink.com/xlayer-test' : 'https://www.oklink.com/xlayer');
export const explorerTx = (hash: string) => `${explorerBase()}/tx/${hash}`;
export const explorerAddress = (a: string) => `${explorerBase()}/address/${a}`;
