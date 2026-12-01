// "Dev wallet": a private key kept in localStorage, for exercising flows on the local anvil fork
// without a browser extension. Only registered when VITE_DEPLOYMENT=local.
import { createConnector } from 'wagmi';
import {
  createPublicClient,
  createWalletClient,
  encodeAbiParameters,
  getAddress,
  http,
  keccak256,
  numberToHex,
  type Address,
  type EIP1193RequestFn,
  type Hex,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { chain, deployment, IS_LOCAL, RPC_URL } from '../env';
import { relayer } from './client';

const KEY = 'fairpass:devwallet:key';
const KEYS = 'fairpass:devwallet:keys';
const CONNECTED = 'fairpass:devwallet:connected';

function read(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function write(k: string, v: string | null) {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* storage unavailable */
  }
}

export function devKeys(): Hex[] {
  try {
    const list = JSON.parse(read(KEYS) ?? '[]') as Hex[];
    return Array.isArray(list) ? list.filter((k) => /^0x[0-9a-fA-F]{64}$/.test(k)) : [];
  } catch {
    return [];
  }
}

export function currentDevKey(): Hex {
  let k = read(KEY) as Hex | null;
  if (!k || !/^0x[0-9a-fA-F]{64}$/.test(k)) {
    k = generatePrivateKey();
    write(KEY, k);
  }
  const all = devKeys();
  if (!all.includes(k)) write(KEYS, JSON.stringify([...all, k].slice(-6)));
  return k;
}

export const devAddressOf = (k: Hex) => privateKeyToAccount(k).address;

type Listener = (accounts: Address[]) => void;
const listeners = new Set<Listener>();

/** Switch the dev wallet to another key (new one if omitted); connected apps see an account change. */
export function switchDevKey(k?: Hex) {
  const key = k ?? generatePrivateKey();
  write(KEY, key);
  const all = devKeys();
  if (!all.includes(key)) write(KEYS, JSON.stringify([...all, key].slice(-6)));
  const addr = devAddressOf(key);
  listeners.forEach((l) => l([addr]));
  return addr;
}

const rpc = createPublicClient({ chain, transport: http(RPC_URL) });

/**
 * Local fork only: 10 OKB plus test money. On the mainnet fork it writes USDT0's balance slot
 * (same as scripts/dev-fund.sh); on the testnet fork it asks the relayer faucet for tUSD.
 */
export async function fundOnFork(address: Address, dollars = 500): Promise<string> {
  if (!IS_LOCAL) throw new Error('Funding only works on a local fork.');
  const req = rpc.request as unknown as (a: { method: string; params: unknown[] }) => Promise<unknown>;
  await req({ method: 'anvil_setBalance', params: [address, '0x8AC7230489E80000'] });
  if (dollars <= 0) return '10 OKB';
  if (deployment.USDT0) {
    const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [address, 51n]));
    const value = numberToHex(BigInt(dollars) * 1_000_000n, { size: 32 });
    await req({ method: 'anvil_setStorageAt', params: [deployment.USDT0, slot, value] });
    return `10 OKB + ${dollars} USDT0`;
  }
  const res = await relayer.faucet(address).catch(() => null);
  return res?.ok ? '10 OKB + 1,000 tUSD' : '10 OKB (the tUSD faucet said: ' + (res?.error ?? 'unreachable') + ')';
}

function makeProvider() {
  const request = async ({ method, params }: { method: string; params?: unknown }) => {
    const p = (params ?? []) as unknown[];
    const account = privateKeyToAccount(currentDevKey());
    switch (method) {
      case 'eth_accounts':
      case 'eth_requestAccounts':
        return [account.address];
      case 'eth_chainId':
        return numberToHex(chain.id);
      case 'wallet_switchEthereumChain':
      case 'wallet_addEthereumChain':
        return null;
      case 'personal_sign':
        return account.signMessage({ message: { raw: p[0] as Hex } });
      case 'eth_signTypedData_v4': {
        const td = JSON.parse(p[1] as string);
        delete td.types.EIP712Domain;
        return account.signTypedData(td);
      }
      case 'eth_sendTransaction': {
        const tx = p[0] as { to?: Address; data?: Hex; value?: Hex; gas?: Hex };
        const wallet = createWalletClient({ account, chain, transport: http(RPC_URL) });
        return wallet.sendTransaction({
          to: tx.to,
          data: tx.data,
          value: tx.value ? BigInt(tx.value) : undefined,
          gas: tx.gas ? BigInt(tx.gas) : undefined,
        });
      }
      default:
        return (rpc.request as unknown as (a: { method: string; params: unknown }) => Promise<unknown>)({
          method,
          params: p,
        });
    }
  };
  return { request: request as unknown as EIP1193RequestFn, on() {}, removeListener() {} };
}

export function devWallet() {
  const provider = makeProvider();
  return createConnector<ReturnType<typeof makeProvider>>((config) => {
    let off: Listener | null = null;
    return {
      id: 'devWallet',
      name: 'Dev wallet',
      type: 'devWallet',
      async connect(params) {
        const address = devAddressOf(currentDevKey());
        write(CONNECTED, '1');
        if (!off) {
          off = (accounts) => config.emitter.emit('change', { accounts });
          listeners.add(off);
        }
        const accounts = params?.withCapabilities ? [{ address, capabilities: {} }] : [address];
        return { accounts, chainId: chain.id } as never;
      },
      async disconnect() {
        write(CONNECTED, null);
        if (off) listeners.delete(off);
        off = null;
      },
      async getAccounts() {
        return [devAddressOf(currentDevKey())];
      },
      async getChainId() {
        return chain.id;
      },
      async getProvider() {
        return provider;
      },
      async isAuthorized() {
        return IS_LOCAL && read(CONNECTED) === '1';
      },
      async switchChain() {
        return chain;
      },
      onAccountsChanged(accounts) {
        config.emitter.emit('change', { accounts: accounts.map((a) => getAddress(a)) });
      },
      onChainChanged(id) {
        config.emitter.emit('change', { chainId: Number(id) });
      },
      onDisconnect() {
        config.emitter.emit('disconnect');
      },
    };
  });
}
