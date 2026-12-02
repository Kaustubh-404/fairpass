// FairPass MCP server. Streamable HTTP on PORT (default 8790) at /mcp, or stdio with --stdio.
//   node src/server.ts            # HTTP, stateless: every POST /mcp is handled on its own
//   node src/server.ts --stdio    # for clients that spawn the server (Claude Desktop, Claude Code, ...)
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Chain, loadConfig } from './chain.ts';
import { createServer, VERSION } from './tools.ts';

const cfg = loadConfig();
const chain = new Chain(cfg);
const banner = `FairPass MCP ${VERSION}: deployment ${cfg.deploymentName} (chain ${cfg.deployment.chainId}, FairPass ${cfg.deployment.fairpass}), RPC ${cfg.rpcUrl}, relayer ${cfg.relayerUrl ?? 'none'}, app ${cfg.appUrl}`;

if (process.argv.includes('--stdio')) {
  // stdout carries the protocol: log to stderr only.
  await createServer(chain).connect(new StdioServerTransport());
  console.error(`${banner} (stdio)`);
} else {
  serveHttp();
}

function serveHttp() {
  const port = Number(process.env.PORT ?? 8790);
  const host = process.env.HOST ?? '0.0.0.0';
  // Optional Host-header allow-list (DNS-rebinding protection), e.g. "localhost,127.0.0.1,mcp.example.com".
  const allowedHosts = (process.env.ALLOWED_HOSTS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const perMinute = Number(process.env.IP_PER_MINUTE ?? 120);
  const trustProxy = process.env.TRUST_PROXY === '1';
  const hits = new Map<string, { at: number; n: number }>();

  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  };
  const rpcError = (res: ServerResponse, status: number, message: string) =>
    json(res, status, { jsonrpc: '2.0', error: { code: -32000, message }, id: null });

  const clientIp = (req: IncomingMessage) => {
    const fwd = trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',').pop()?.trim() : '';
    return fwd || req.socket.remoteAddress || '?';
  };
  /** Fixed one-minute window per client IP. */
  const limited = (ip: string) => {
    const t = Date.now();
    const h = hits.get(ip);
    if (!h || t - h.at >= 60_000) {
      hits.set(ip, { at: t, n: 1 });
      if (hits.size > 10_000) for (const [k, v] of hits) if (t - v.at >= 60_000) hits.delete(k);
      return false;
    }
    return ++h.n > perMinute;
  };

  const http = createHttpServer(async (req, res) => {
    // Browser-based MCP clients (e.g. the MCP Inspector) need CORS. The server holds no secrets.
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('access-control-allow-headers', 'content-type, accept, authorization, mcp-session-id, mcp-protocol-version, last-event-id');
    res.setHeader('access-control-expose-headers', 'mcp-session-id, mcp-protocol-version');
    if (req.method === 'OPTIONS') return void res.writeHead(204).end();

    if (allowedHosts.length) {
      let hostname = '';
      try {
        hostname = new URL(`http://${req.headers.host ?? ''}`).hostname.toLowerCase();
      } catch {
        /* invalid Host header */
      }
      if (!allowedHosts.includes(hostname)) return rpcError(res, 403, `Invalid Host: ${hostname || 'missing'}`);
    }

    const path = new URL(req.url ?? '/', 'http://localhost').pathname.replace(/\/+$/, '') || '/';
    if (path === '/health' && req.method === 'GET') {
      return json(res, 200, { ok: true, version: VERSION, deployment: cfg.deploymentName, chainId: cfg.deployment.chainId, fairpass: cfg.deployment.fairpass, relayer: !!cfg.relayerUrl });
    }
    if (path === '/' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      return void res.end(`FairPass MCP server ${VERSION}. Connect an MCP client to /mcp (Streamable HTTP).\n`);
    }
    if (path !== '/mcp') return json(res, 404, { error: 'Not found. The MCP endpoint is /mcp.' });
    // Stateless: no sessions, so no server-initiated stream (GET) and nothing to end (DELETE).
    if (req.method !== 'POST') return rpcError(res, 405, 'Method not allowed. This stateless server only takes POST /mcp.');
    if (limited(clientIp(req))) return rpcError(res, 429, 'Too many requests. Try again in a minute.');

    const server = createServer(chain);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch (e) {
      console.error('MCP request failed:', e);
      if (!res.headersSent) json(res, 500, { jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error' }, id: null });
    }
  });

  http.listen(port, host, () => console.log(`${banner}\nListening on http://${host}:${port}/mcp`));
  for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => http.close(() => process.exit(0)));
}
