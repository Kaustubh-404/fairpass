import { serve } from '@hono/node-server';
import { loadEnv } from './env.ts';
import { Relayer } from './relay.ts';
import { Indexer } from './indexer.ts';
import { createApp } from './app.ts';

const env = loadEnv();
const relayer = new Relayer(env);
const indexer = new Indexer(relayer.pub, relayer.deployment.chainId, relayer.fairpass, relayer.deployment.block, env.dataDir, env.teamAddresses);
indexer.start();

const app = createApp(env, relayer, indexer);
serve({ fetch: app.fetch, port: env.port, hostname: process.env.HOST ?? '0.0.0.0' }, (info) => {
  console.log(`FairPass relayer ${relayer.account.address} → ${relayer.fairpass} (deployment ${env.deployment}) on :${info.port}`);
});

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    indexer.stop();
    process.exit(0);
  });
}
