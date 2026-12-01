import { createConfig, http, injected } from 'wagmi';
import { chain, IS_LOCAL, RPC_URL } from './env';
import { devWallet } from './lib/devWallet';

export const wagmiConfig = createConfig({
  chains: [chain],
  connectors: IS_LOCAL ? [injected({ shimDisconnect: true }), devWallet()] : [injected({ shimDisconnect: true })],
  transports: { [chain.id]: http(RPC_URL, { batch: { batchSize: 10, wait: 10 } }) },
  batch: { multicall: false },
  multiInjectedProviderDiscovery: true,
});

declare module 'wagmi' {
  interface Register {
    config: typeof wagmiConfig;
  }
}
