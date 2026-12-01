import { chainFor, getDeployment, isTestnet, setActiveDeployment, tokensFor, type Deployment } from '@fairpass/shared';
import { defineChain, type Chain } from 'viem';

export const DEPLOYMENT_NAME = import.meta.env.VITE_DEPLOYMENT || '196';

let dep: Deployment | null = null;
let depError: string | null = null;
try {
  dep = getDeployment(DEPLOYMENT_NAME);
  // Must run before anything else: explorer links, token lookups and EIP-712 defaults follow it.
  setActiveDeployment(dep);
} catch (e) {
  depError = e instanceof Error ? e.message : String(e);
}

export const deploymentError = depError;
/** Non-null whenever the app renders (App shows a config screen when deploymentError is set). */
export const deployment = dep as Deployment;

export const IS_TESTNET = !!dep && isTestnet(dep);
/** Testnet: chips run on a TapeOut-compatible stand-in evaluator (TapeOut itself is mainnet-only). */
export const STAND_IN = !!dep?.tapeoutStandIn;
/** Payment tokens of this deployment (USDT0/USDG/USDC on mainnet, the tUSD faucet dollar on testnet). */
export const TOKENS = tokensFor(dep ?? undefined);
export const PAY_SYMBOL = TOKENS[0]?.symbol ?? 'USDT0';

/**
 * DeWEB (TapeOut onchain hosting) serves pages under a CSP that only allows the site itself and
 * the public X Layer RPC nodes. There the relayer is unreachable, so every action uses the
 * direct-wallet path (a tiny bit of OKB gas) and the RPC must be the public node.
 */
export const IS_DEWEB =
  import.meta.env.VITE_DEWEB === '1' ||
  (typeof location !== 'undefined' && (location.hostname.endsWith('.tapekit.org') || location.protocol === 'tape:'));

const PUBLIC_RPC = IS_TESTNET ? 'https://testrpc.xlayer.tech' : 'https://rpc.xlayer.tech';
const FORKS: Record<string, { rpc: string; relayer: string }> = {
  local: { rpc: 'http://127.0.0.1:8545', relayer: 'http://127.0.0.1:8787' },
  'testnet-rehearsal': { rpc: 'http://127.0.0.1:8546', relayer: 'http://127.0.0.1:8788' },
};
const fork = FORKS[DEPLOYMENT_NAME];

const isLocalhost = (u: string) => /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(u);
const envRpc = import.meta.env.VITE_RPC_URL || '';
const envRelayer = import.meta.env.VITE_RELAYER_URL || '';
// A public build must never inherit a localhost RPC/relayer from .env.local, and one fork must
// not inherit another fork's endpoints (e.g. .env.local's mainnet-fork RPC on the testnet fork).
const otherFork = (u: string) => Object.values(FORKS).some((f) => f !== fork && (f.rpc === u || f.relayer === u));
const usable = (u: string) => !!u && !otherFork(u) && (!!fork || !isLocalhost(u));

export const RPC_URL = fork
  ? (usable(envRpc) && envRpc) || fork.rpc
  : IS_DEWEB
    ? PUBLIC_RPC
    : usable(envRpc)
      ? envRpc
      : PUBLIC_RPC;
export const RELAYER_URL = usable(envRelayer) ? envRelayer : fork?.relayer || '/api';
/** A local anvil fork: enables the "Dev wallet" connector and fork-only funding. */
export const IS_LOCAL = !!fork && isLocalhost(RPC_URL);
/** Gasless (relayed) flows are possible at all on this host. */
export const GASLESS_POSSIBLE = !IS_DEWEB;
/** Optional link to the source repository (netlist sources on the verify page). */
export const REPO_URL = (import.meta.env.VITE_REPO_URL || '').replace(/\/$/, '');

export const chain: Chain = defineChain({
  ...chainFor(dep ?? { chainId: 196 }, RPC_URL),
  contracts: {
    multicall3: { address: '0xcA11bde05977b3631167028862bE2a173976CA11' },
  },
});
