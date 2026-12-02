# FairPass agent connector (MCP server)

Lets AI assistants and agents find, explain and book FairPass events and venue slots (restaurant tables, sports courts, cinema screenings) on X Layer, through the [Model Context Protocol](https://modelcontextprotocol.io).

Every answer comes from the chain. The locked rules of each event (sale limits, resale cap, refunds, payout escrow, single-use entry) are read from FairPass and described in plain words. Each rule names the TapeOut chip that enforces it, and `check_rules` asks those chips directly.

## Tools

| Tool | What it does | Writes? |
| --- | --- | --- |
| `search` | Upcoming events and venue slots: filter by `kind` (event, dining, play, movie), `city`, `query`, `from`/`to`, `limit`. Returns price, how many are left, start time and the app link. Scans the newest 300 listings and hides `[test]` rehearsals. | no |
| `list_venues` | Restaurants, courts and cinemas (venue slots grouped by organizer + venue id): area, city, tags, cost for two, and the next open slots with links. | no |
| `get_event` | One event or slot: schedule, price, seats left, status, and the locked rules in words with the enforcing chip. | no |
| `check_rules` | Asks the chips: `previewSale` (would buying `qty` be allowed now, optionally for a given `buyer`) and `previewResalePrice` (would a resale at `resalePrice` be allowed). Explains the verdict. | no |
| `book` | For a person: the app link to confirm in their own wallet, the price, and the rules they agree to. Dining and court slots open on the venue page with the slot preselected. | no |
| `prepare_purchase` | For an agent with its own wallet: checks the Sale chip, then returns the EIP-3009 `ReceiveWithAuthorization` typed data to sign, plus the salt. | no |
| `submit_purchase` | Checks the signature locally, asks the Sale chip again, then hands the signed authorization to the FairPass relayer (gas-free). Returns the tx hash and ticket ids. | yes, via the relayer |
| `my_tickets` | Tickets an address holds: event, start, used, refundable now (Escrow chip), ticket link. | no |

Every result has a short text summary, the same data as JSON text, and `structuredContent`.

## Run it

Needs Node 24 (it runs the TypeScript directly). From the repository root:

```sh
pnpm install
pnpm --filter @fairpass/agent start                 # Streamable HTTP on http://0.0.0.0:8790/mcp
node agent/src/server.ts --stdio                     # stdio, for clients that spawn the server
DEPLOYMENT=1952 pnpm --filter @fairpass/agent start  # X Layer testnet
```

`GET /health` reports the deployment. The HTTP server is stateless: each `POST /mcp` is handled on its own, and responses are plain JSON (no SSE stream).

### Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `DEPLOYMENT` | `1952` | FairPass deployment name from `shared/src/generated/deployments.ts` (`196` mainnet once deployed, `1952` X Layer testnet, `local` for a fork; a fork also needs `RPC_URL`). |
| `RPC_URL` | the deployment chain's public RPC | X Layer JSON-RPC endpoint. |
| `RELAYER_URL` | none | FairPass relayer base URL, needed by `submit_purchase`. Without it, `submit_purchase` returns the `buyWithAuthorization` calldata for the agent wallet to send itself (needs a little OKB for gas). |
| `APP_URL` | `http://localhost:5173` | The FairPass web app, used for every link. |
| `TIMEZONE` | `UTC` | IANA time zone for times written in words. ISO fields are always UTC. |
| `PORT` | `8790` | HTTP port. |
| `HOST` | `0.0.0.0` | HTTP bind address (`127.0.0.1` for local only). |
| `ALLOWED_HOSTS` | none | Comma-separated Host-header allow-list (DNS-rebinding protection), e.g. `localhost,127.0.0.1,mcp.example.com`. |
| `IP_PER_MINUTE` | `120` | Requests per client IP per minute. |
| `TRUST_PROXY` | off | `1` when behind a proxy that appends the client IP to `X-Forwarded-For`. |

## Add it to an assistant

Remote clients (Claude on the web and mobile, ChatGPT) need the server on a public HTTPS URL, for example behind a reverse proxy: `https://mcp.your-domain/mcp`. No auth is needed. The server holds no secrets, and everything it does is public reads, except relaying a purchase the buyer already signed.

**Claude (claude.ai, Desktop, mobile).** Settings → Connectors → *Add custom connector*, and paste `https://mcp.your-domain/mcp`.

**Claude Desktop (local, stdio).** In `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "fairpass": {
      "command": "node",
      "args": ["/path/to/fairpass/agent/src/server.ts", "--stdio"],
      "env": { "DEPLOYMENT": "1952", "APP_URL": "https://your-fairpass-app" }
    }
  }
}
```

**Claude Code.**

```sh
claude mcp add --transport http fairpass https://mcp.your-domain/mcp
# or locally over stdio:
claude mcp add fairpass -e DEPLOYMENT=1952 -- node /path/to/fairpass/agent/src/server.ts --stdio
```

**ChatGPT.** Turn on developer mode for connectors (Settings → Apps & Connectors → Advanced, on plans that offer it). Then create a connector with the URL `https://mcp.your-domain/mcp` and no authentication.

**Other MCP clients** (Cursor, VS Code, Windsurf, the MCP Inspector, agent frameworks). Use the Streamable HTTP URL, e.g. `{ "url": "http://localhost:8790/mcp" }`, or the stdio command above. To try it quickly: `npx @modelcontextprotocol/inspector` and connect to `http://localhost:8790/mcp`.

## Safety model

- **Agents never hold a person's keys.** For people, the assistant uses `book`. It gets a link, and the person confirms and pays in their own wallet in the FairPass app. No tool accepts a private key or seed phrase.
- **An agent wallet signs for itself only.** `prepare_purchase` and `submit_purchase` exist for agents that control their own wallet. The agent signs an EIP-3009 payment authorization whose nonce is `buyNonce(fairpass, eventId, qty, buyer, salt, chainId)`. That nonce ties the payment to this event, quantity, buyer and salt, so neither the connector nor the relayer can redirect it. `submit_purchase` refuses a signature that does not recover to `buyer` for those exact values before anything is sent.
- **The chips set the limits, not the agent.** Sale window, capacity, per-wallet limit and cancellation are checked by the Sale chip on chain at purchase time. An agent cannot hoard tickets past the per-wallet limit, buy outside the sale window, or resell above the cap. The chain refuses, whatever the connector says. `check_rules` and the purchase tools ask the same chips first, so the agent can explain a refusal instead of failing blind.
- **Read-only by default.** Seven of the eight tools only read the chain. `submit_purchase` only forwards an already-signed authorization to the relayer, which pays the gas.

## Notes

- Venue slots are ordinary FairPass events whose metadata names the venue (`kind`: `dining`, `play`, `movie`). The connector reads them with the shared `parseMeta`, and describes their rules with `describeSlot` (venue slots) or `describeRules` (normal events). The current testnet deployment has normal events only, so venue answers there say that no venues are listed yet.
- RPC limits: X Layer RPCs accept JSON-RPC batches of at most 10 calls, and chip previews are too heavy for multicall. So the client batches 10 calls per request, keeps at most 40 calls in flight, and never uses multicall or `eth_getLogs`. `getEvent` results are cached for 20 seconds. Chip previews are never cached.
- Links follow the app's hash routes: `/#/e/<id>`, `/#/v/<organizer>/<venue>?slot=<id>`, `/#/movies/<film>`, `/#/pay/<organizer>/<venue>`, `/#/me/<ticket>`.

## Tests

```sh
pnpm --filter @fairpass/agent test        # pure logic + every tool through an in-memory MCP client (stub chain, fake relayer)
pnpm --filter @fairpass/agent typecheck
pnpm --filter @fairpass/agent start &     # then, against the live chain:
node agent/test/live.ts                   # or: node agent/test/live.ts --stdio
```

`test/live.ts` is read-only. Its agent-wallet part signs with a throwaway key, and without `RELAYER_URL` nothing is submitted.
