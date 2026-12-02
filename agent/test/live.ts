// Live check through a real MCP client against a real chain. Either start the HTTP server first
// (pnpm --filter @fairpass/agent start) and run
//   node test/live.ts [http://127.0.0.1:8790/mcp]
// or let the script spawn the server over stdio:
//   node test/live.ts --stdio
// Read-only against the chain. The agent-wallet part signs with a throwaway key and, unless the server
// has a RELAYER_URL, nothing is submitted (submit_purchase then returns calldata instead).
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { createPublicClient, http, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { chainFor, FairPassAbi, getDeployment } from '@fairpass/shared';

const stdio = process.argv.includes('--stdio');
const url = new URL(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? process.env.MCP_URL ?? 'http://127.0.0.1:8790/mcp');
const client = new Client({ name: 'fairpass-live-check', version: '0.0.1' });
await client.connect(
  stdio
    ? new StdioClientTransport({
        command: process.execPath,
        args: ['src/server.ts', '--stdio'],
        cwd: new URL('..', import.meta.url).pathname,
        env: { ...getDefaultEnvironment(), DEPLOYMENT: process.env.DEPLOYMENT ?? '1952' },
      })
    : new StreamableHTTPClientTransport(url),
);
console.log(`Transport: ${stdio ? 'stdio (spawned server)' : `Streamable HTTP ${url}`}`);

const info = client.getServerVersion();
console.log(`Connected to ${info?.name} ${info?.version}`);
const { tools } = await client.listTools();
console.log(`Tools: ${tools.map((t) => t.name).join(', ')}\n`);

async function call(name: string, args: Record<string, unknown>, showJson = false) {
  const t0 = performance.now();
  const r = (await client.callTool({ name, arguments: args })) as CallToolResult;
  const ms = Math.round(performance.now() - t0);
  const text = r.content.map((c) => (c.type === 'text' ? c.text : `[${c.type}]`));
  console.log(`=== ${name} ${JSON.stringify(args)}${r.isError ? '  (isError)' : ''}  [${ms} ms]`);
  console.log(text[0]);
  if (showJson && text[1]) console.log(`--- structured: ${text[1]}`);
  console.log();
  return r;
}
const data = (r: CallToolResult) => r.structuredContent as Record<string, any>;

const all = await call('search', {}, true);
const first = data(all).results?.[0];
await call('search', { query: 'night', limit: 3 });
await call('search', { kind: 'dining' });
await call('search', { from: '2026-12-01', to: '2026-12-10' });
await call('search', { from: '2026-12-15', to: '2026-12-15', limit: 2 });
await call('list_venues', {});

if (first) {
  const id = first.eventId;
  await call('get_event', { eventId: id }, true);
  await call('check_rules', { eventId: id, qty: 1, resalePrice: '10.00' }, true);
  await call('check_rules', { eventId: String(id), qty: 3, resalePrice: '12.50' });
  await call('check_rules', { eventId: id, qty: 21 });
  await call('book', { eventId: id, qty: 2 });

  // Agent-wallet flow with a throwaway key (holds nothing, so the chain would refuse it anyway).
  const agent = privateKeyToAccount(generatePrivateKey());
  const prep = await call('prepare_purchase', { eventId: id, qty: 1, buyer: agent.address }, true);
  const p = data(prep);
  if (p?.typedData) {
    const td = p.typedData;
    const signature = await agent.signTypedData({
      domain: td.domain,
      types: td.types,
      primaryType: td.primaryType,
      message: { ...td.message, value: BigInt(td.message.value), validAfter: BigInt(td.message.validAfter), validBefore: BigInt(td.message.validBefore) },
    });
    const base = { eventId: id, qty: 1, buyer: agent.address, salt: p.salt as Hex, validBefore: p.validBefore };
    // Wrong signer: refused locally, before anything reaches a relayer.
    const stranger = privateKeyToAccount(generatePrivateKey());
    const bad = await stranger.signTypedData({
      domain: td.domain,
      types: td.types,
      primaryType: td.primaryType,
      message: { ...td.message, value: BigInt(td.message.value), validAfter: 0n, validBefore: BigInt(td.message.validBefore) },
    });
    await call('submit_purchase', { ...base, signature: bad });
    // Tampered quantity: the signature no longer matches.
    await call('submit_purchase', { ...base, qty: 2, signature });
    await call('submit_purchase', { ...base, signature });
  }
}
// A past rehearsal event: hidden from search, still readable by id, and the chip refuses a sale.
await call('get_event', { eventId: 1 });
await call('check_rules', { eventId: 1, qty: 1 });
await call('get_event', { eventId: 999999 });

// my_tickets for whoever holds ticket #1 (read straight from the chain).
let holder = process.env.HOLDER;
if (!holder) {
  const dep = getDeployment(process.env.DEPLOYMENT ?? '1952');
  const pub = createPublicClient({ chain: chainFor(dep), transport: http(process.env.RPC_URL) });
  holder = (await pub.readContract({ address: dep.fairpass, abi: FairPassAbi, functionName: 'getTicket', args: [1n] }))[1];
}
await call('my_tickets', { holder });
await client.close();
