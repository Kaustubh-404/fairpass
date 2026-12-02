// Live check of venue slots through a real MCP client, against a local fork seeded by
// tools/src/seed-venues.ts, with an agent that holds its own wallet and books a screening.
//   DEPLOYMENT=local RPC_URL=http://127.0.0.1:8545 RELAYER_URL=http://127.0.0.1:8787 node test/venues-live.ts
// Local forks only: it funds a throwaway agent wallet with USDT0 by writing fork storage.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import assert from 'node:assert/strict';
import { encodeAbiParameters, keccak256, toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

const RPC = process.env.RPC_URL ?? 'http://127.0.0.1:8545';
const USDT0 = '0x779Ded0c9e1022225f8E0630b35a9b54bE713736';
const client = new Client({ name: 'fairpass-venues-check', version: '0.0.1' });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: ['src/server.ts', '--stdio'],
    cwd: new URL('..', import.meta.url).pathname,
    env: { ...getDefaultEnvironment(), DEPLOYMENT: process.env.DEPLOYMENT ?? 'local', RPC_URL: RPC, RELAYER_URL: process.env.RELAYER_URL ?? 'http://127.0.0.1:8787' },
  }),
);
async function call(name: string, args: Record<string, unknown>) {
  const r = (await client.callTool({ name, arguments: args })) as CallToolResult;
  const text = r.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n');
  console.log(`=== ${name} ${JSON.stringify(args)}${r.isError ? '  (isError)' : ''}\n${text.split('\n').slice(0, 9).join('\n')}\n`);
  return { r, data: r.structuredContent as Record<string, any> };
}

const venues = await call('list_venues', {});
assert.ok((venues.data.venues ?? []).length >= 3, 'three seeded venues');
await call('search', { kind: 'dining', limit: 3 });
const movies = await call('search', { kind: 'movie', query: 'copper', limit: 3 });
const show = movies.data.results?.find((x: { left: number }) => x.left >= 1);
assert.ok(show, 'a Copper Lanterns screening with seats');
await call('get_event', { eventId: show.eventId });

// An agent with its own wallet buys a ticket; the per-wallet cap still applies to it.
const pk = generatePrivateKey();
const agent = privateKeyToAccount(pk);
const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [agent.address, 51n]));
await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'anvil_setStorageAt', params: [USDT0, slot, toHex(50_000_000n, { size: 32 })] }) });
const prep = await call('prepare_purchase', { eventId: show.eventId, qty: 1, buyer: agent.address });
const td = prep.data.typedData;
const sig = await agent.signTypedData({
  domain: td.domain,
  types: td.types,
  primaryType: td.primaryType,
  message: { ...td.message, value: BigInt(td.message.value), validAfter: BigInt(td.message.validAfter), validBefore: BigInt(td.message.validBefore) },
});
const sub = await call('submit_purchase', { eventId: show.eventId, qty: 1, buyer: agent.address, salt: prep.data.salt, validBefore: td.message.validBefore, signature: sig });
assert.ok(!sub.r.isError, 'the relayer bought the ticket for the agent');
const over = await call('check_rules', { eventId: show.eventId, qty: 10, buyer: agent.address });
assert.match(JSON.stringify(over.data), /Refused|refused|limit/i);
await client.close();
console.log('AGENT VENUES OK');
