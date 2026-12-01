import { useAccount } from 'wagmi';
import { getWalletClient, switchChain } from 'wagmi/actions';
import { chain, GASLESS_POSSIBLE } from '../env';
import { wagmiConfig } from '../wagmi';
import type { Ctx, Mode } from './actions';
import { useRelayerUp } from './data';

export function useWallet() {
  const { address, isConnected, chainId, connector } = useAccount();
  const wrongChain = isConnected && chainId !== chain.id;
  async function ctx(): Promise<Ctx> {
    if (!isConnected) throw new Error('Connect a wallet first.');
    if (chainId !== chain.id) await switchChain(wagmiConfig, { chainId: chain.id });
    const wallet = await getWalletClient(wagmiConfig, { chainId: chain.id });
    return { wallet, account: wallet.account.address };
  }
  return { address, isConnected, wrongChain, connector, ctx };
}

/** Gasless when the relayer is reachable (never on DeWEB); otherwise the wallet pays a little OKB. */
export function useGasless(): { available: boolean; loading: boolean } {
  const q = useRelayerUp();
  return { available: GASLESS_POSSIBLE && q.data === true, loading: GASLESS_POSSIBLE && q.isLoading };
}

export type { Mode };
