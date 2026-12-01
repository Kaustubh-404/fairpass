// A standard EIP-1193 + EIP-6963 browser wallet for tests, backed by a private key in Node.
// It is discovered by the app exactly like OKX Wallet / any injected wallet.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { createWalletClient, http, hexToString, isHex } = require('viem');
const { privateKeyToAccount } = require('viem/accounts');

const RPC = process.env.RPC || 'https://testrpc.xlayer.tech';
const CHAIN_ID = Number(process.env.CHAIN_ID || 1952);
const chain = { id: CHAIN_ID, name: 'X Layer Testnet', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };

async function rpc(method, params) {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = await r.json();
  if (j.error) { const e = new Error(j.error.message); e.code = j.error.code; e.data = j.error.data; throw e; }
  return j.result;
}

function normalizeTyped(td) {
  const types = { ...td.types };
  delete types.EIP712Domain;
  return { domain: td.domain, types, primaryType: td.primaryType, message: td.message };
}

export async function withWallet(ctx, privateKey, log = () => {}) {
  const account = privateKeyToAccount(privateKey);
  const wallet = createWalletClient({ account, chain, transport: http(RPC) });
  await ctx.exposeBinding('__testWallet', async (_src, method, params) => {
    log(`wallet ${method}`);
    switch (method) {
      case 'eth_requestAccounts':
      case 'eth_accounts':
        return [account.address];
      case 'eth_chainId':
        return '0x' + CHAIN_ID.toString(16);
      case 'net_version':
        return String(CHAIN_ID);
      case 'wallet_switchEthereumChain':
      case 'wallet_addEthereumChain':
      case 'wallet_watchAsset':
        return null;
      case 'wallet_requestPermissions':
      case 'wallet_getPermissions':
        return [{ parentCapability: 'eth_accounts' }];
      case 'eth_signTypedData_v4': {
        const td = typeof params[1] === 'string' ? JSON.parse(params[1]) : params[1];
        return account.signTypedData(normalizeTyped(td));
      }
      case 'personal_sign': {
        const m = params[0];
        return account.signMessage({ message: isHex(m) ? { raw: m } : m });
      }
      case 'eth_sendTransaction': {
        const t = params[0];
        const hash = await wallet.sendTransaction({
          to: t.to, data: t.data, value: t.value ? BigInt(t.value) : undefined, gas: t.gas ? BigInt(t.gas) : undefined,
        });
        log(`  tx ${hash}`);
        return hash;
      }
      default:
        return rpc(method, params ?? []);
    }
  });
  await ctx.addInitScript(() => {
    const listeners = {};
    const provider = {
      request: async ({ method, params }) => {
        try {
          return await window.__testWallet(method, params ?? []);
        } catch (e) {
          const err = new Error(e?.message || String(e));
          err.code = 4001 === e?.code ? 4001 : -32603;
          throw err;
        }
      },
      on: (ev, fn) => ((listeners[ev] ??= []).push(fn), provider),
      removeListener: (ev, fn) => ((listeners[ev] = (listeners[ev] || []).filter((f) => f !== fn)), provider),
    };
    const info = { uuid: 'b1f0c0de-0000-4000-8000-000000000001', name: 'Test Wallet', icon: 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"%3E%3Crect width="8" height="8" fill="%23333"/%3E%3C/svg%3E', rdns: 'dev.fairpass.testwallet' };
    const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info, provider }) }));
    window.addEventListener('eip6963:requestProvider', announce);
    announce();
  });
  return account;
}
