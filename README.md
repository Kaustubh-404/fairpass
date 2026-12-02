# FairPass

**Tickets with rules nobody can change.** No scalpers. Refunds if it's cancelled or moved. Zero booking fees.

FairPass is a going-out app on X Layer: **event tickets, restaurant tables, sports courts and cinema seats**. Whatever you book, its rules are locked when it goes on sale: the resale price cap, when refunds happen, when the venue or organizer gets paid, and how entry works. Every one of those decisions is made by a public **TapeOut rule chip**: a logic circuit taped out on X Layer that anyone can read and test, and that nobody (not the organizer, not the restaurant, not FairPass) can edit.

Built for **X Layer TapeOut Accelerate** (Build X Series, 2026).

<p align="center">
  <img src="docs/screenshots/landing-desktop.png" width="760" alt="FairPass landing page with a live resale-cap check">
</p>
<p align="center">
  <img src="docs/screenshots/event-mobile.png" width="230" alt="Event page with the locked rules and Test the rules">
  <img src="docs/screenshots/ticket-mobile.png" width="230" alt="Ticket with door pass, resale within the cap, refund">
</p>

---

## The problem

- **Scalping.** Tickets resell for 3–5× face value; the artist and the fan both lose.
- **Rules that change after you pay.** Refund policies get rewritten mid-crisis; "dynamic pricing" moves prices while you wait in a queue.
- **Fees.** 20–30% on top of the ticket.
- **Scam events.** The money is gone before anyone finds out the event never happened.

Each of these happens because whoever runs the ticketing platform can change the rules. FairPass removes that power.

## How it works

| Rule chip | Decides | Inputs it reads | Gates |
|---|---|---|---|
| **Sale** | May this purchase go ahead? | sale window, capacity, per-wallet limit, cancelled | 925 |
| **Resale** | May this ticket change hands at this price? | price vs. face value and the locked cap, deadline, used, gifts allowed | 1,290 |
| **Escrow** | Who may the locked ticket money go to now? | event end + hold, attendance vs. floor, cancellation, postponement, change-of-mind window | 1,648 |
| **Door** (stateful) | Does this ticket open the door? | doors window, cancelled; a LATCH remembers "used" forever | 365 |

What that means for people:

- **Resale is capped** at a markup the organizer locked in (face value only, +6.25%, +12.5%, +25%, +50% or +100%, or no resale). A scalper listing above the cap is refused by the Resale chip. Tickets can't leave FairPass through outside marketplaces: transfers and approvals are disabled except through the chip-checked paths.
- **Money waits in escrow** until the event is over plus a hold period. The organizer is paid in full only if enough holders actually got in (an attendance floor the organizer picked, e.g. 50%). If not, the organizer is paid only for tickets that were used and everyone else can refund. A cancelled event refunds everyone in full, and a postponement beyond the organizer's own threshold opens refunds until the new date.
- **Each ticket opens the door once.** A door scan needs a fresh pass the holder signs at the door (the app makes it valid for 10 minutes and the contract refuses anything over 15; it must be signed by the holder's own key), so nobody can use a ticket they don't hold and a copied QR is useless minutes later.
- **Test the rules before you buy.** Every rule can be evaluated for free from the event page ("would a resale at 60 USDT be allowed?"), because TapeOut circuit evaluation is a free read.
- **No gas needed.** Buyers pay with USDT0, USDG or USDC using an EIP-3009 signature; a relayer submits the transaction and pays the (tiny) gas. The signature is bound to the exact purchase, so the relayer cannot redirect it.

FairPass earns **1% of what organizers are paid** (only for events that happened) and **1% of each resale**.

## Going out: dining, play and movies

The same four chips run every bookable time slot. A venue lists its times in one transaction (`createSlots`: up to 48 slots, each an ordinary event validated on its own), and each kind gets a preset of locked rules:

| | What you pay | Locked rules (chip) |
|---|---|---|
| **Dining** (`#/dining`) | A small deposit holds a table | One table per wallet per time (Sale) · free cancellation until the venue's cut-off, then the deposit stays (Escrow) · arrive in the window or the deposit goes to the restaurant (Door) · pass it to a friend, never sell it (Resale) |
| **Play** (`#/play`) | The court or turf slot | Free cancellation until the cut-off, full refund if the venue cancels for rain (Escrow) · check in during the slot (Door) · hand it on at cost, never more (Resale) |
| **Movies** (`#/movies`) | One ticket per seat | Pick seats on a seat map · resale only at face value until 30 minutes before (Resale) · cancel until the cut-off (Escrow) · one entry per ticket (Door) |

Around the bookings:

- **Pay the bill and Splitpay.** At a restaurant, pay the bill from your phone, gas-free, straight to the restaurant's wallet (plain EIP-3009 stablecoin transfer, no chip and no FairPass cut). The table deposit comes off the bill when the restaurant promised so. Splitting makes a link; each friend pays their own share and everyone sees who has paid.
- **List your venue** (`#/list/dining|play|movie`): name, times per day for up to two weeks, price or deposit, cut-off. The review shows the exact rules guests will get before anything goes on chain.
- **Venue dashboard**: bookings, today's times with a door scanner each, one button to release every ready payout, and bills received.
- **AI agents** (`agent/`): an MCP server lets ChatGPT, Claude or any MCP client search events, tables, courts and films, read the locked rules, ask the chips "would this be allowed?", and hand the human a booking link. An agent with its own wallet can buy through the relayer, and the chips' per-wallet limits apply to it like to anyone. See [`agent/README.md`](agent/README.md).

On testnet the cinema shows **sample films** (made-up titles, labelled "Sample" everywhere) next to a demo restaurant and demo courts, so the flows can be tried end to end; the tickets, seats and rules are real.

## How FairPass uses TapeOut

- **Four circuits** compiled from rule definitions to TAP-02 NAND/LATCH netlists by our own generator (`circuits/`), tested exhaustively on the arithmetic primitives and with 200,000 boundary-biased random vectors per chip against plain-code reference rules, then taped out on X Layer.
- **Combinational `eval` and sequential `step`**: the Door chip is a sequential circuit whose single LATCH is each ticket's "used" bit.
- **Pinned and re-verified**: the FairPass contract pins each chip's processor, circuit ID and `keccak256(netlist)` at deployment, checks `circuitInfo` matches the expected interface, and **re-hashes the netlist on every use**; if a chip ever changed, FairPass stops with `ChipTampered` instead of trusting it.
- **Free rule previews**: every action has a `preview*` read that runs the same chip with the same inputs.
- **DeWEB**: the app itself is published onchain to TapeOut's SiteRegistry under a circuit container, served by TapeKit (`tools/src/deweb-publish.ts`).
- **Ticket NFTs** with fully onchain SVG art (`TicketArt.sol`) render in OKX Wallet.

**Live on X Layer testnet** (chain 1952): addresses in [`docs/DEPLOYMENTS.md`](docs/DEPLOYMENTS.md). TapeOut exists only on mainnet, so testnet runs the chips on a TAP-02 stand-in that is proven bit-for-bit identical to TapeOut's processor (`contracts/test/Parity.t.sol`, 192/192 vectors against mainnet), and uses a no-value faucet dollar (tUSD). Mainnet is the last step.

## Architecture

```
                 ┌───────────────────────── X Layer (chain 196) ─────────────────────────┐
  Buyer / holder │  FairPass (core, no owner)            TapeOut processor                │
  signs only ───►│   ├─ events, escrow, listings   eval ─►  Sale chip      (925 gates)    │
        │        │   ├─ EIP-3009 pulls (USDT0…)    eval ─►  Resale chip    (1,290)        │
        ▼        │   ├─ EIP-712 actions (*BySig)   eval ─►  Escrow chip    (1,648)        │
  Relayer (gas) ─┼──►├─ previews (free reads)      step ─►  Door chip      (365 + LATCH)  │
                 │   └─ FairPassTickets (ERC-721, rule-bound transfers) + TicketArt (SVG)│
  Organizer ────►│  createEvent / postpone / cancel / setStaff / releasePayout           │
                 │  DeWEB: SiteRegistry ◄── app build (TapeKit gateway)                   │
                 └────────────────────────────────────────────────────────────────────────┘
```

More detail: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) · security model: [`docs/SECURITY.md`](docs/SECURITY.md).

## Measured on an X Layer mainnet fork (real TapeOut contracts, real USDT0)

| Action | Gas | Cost at 0.02 gwei |
|---|---|---|
| Buy 2 tickets (gasless, EIP-3009) | 2.71M | ≈ 0.000054 OKB |
| List for resale | 3.11M | ≈ 0.000062 OKB |
| Buy a resale | 3.12M | ≈ 0.000062 OKB |
| Door check-in | 0.93M | ≈ 0.000019 OKB |
| Release payout | 3.92M | ≈ 0.000078 OKB |
| Refund | 3.91M | ≈ 0.000078 OKB |

## Repository

| Path | What |
|---|---|
| `circuits/` | Chip generator (TypeScript): netlist builder, arithmetic, the four chips, an independent TAP-02 simulator, tests, build → `circuits/out/` |
| `contracts/` | Foundry: `FairPass`, `RuleChips`, `FairPassTickets`, `TicketArt`; unit tests (with a Solidity TAP-02 evaluator), cross-checks against the TypeScript vectors, fork tests on real TapeOut + USDT0, deploy script |
| `shared/` | TypeScript shared by app and relayer: ABIs, deployments, EIP-712 types, token domains, rule descriptions (EN/中文), error messages, relay API types |
| `relayer/` | Gas relayer + stats indexer (Hono). Simulates before sending, rate limits, daily gas budget; bill payments (`/relay/pay`, `/bills`) and the screening seat map (`/seats`) |
| `agent/` | MCP server for AI assistants: search, venues, rules in words, chip checks, booking links, agent-wallet purchases |
| `app/` | Web app (Vite + React), hash-routed so it also runs from DeWEB |
| `tools/` | DeWEB publisher |
| `docs/` | Architecture, security, deployment runbook, error codes, submission notes |

## Run it

Requirements: Node 24, pnpm 10, Foundry.

```bash
pnpm install
pnpm chips                 # build the chips → circuits/out
pnpm test:chips            # chip tests (FUZZ_N=200000 for the long run)
pnpm test:contracts        # Solidity unit + cross-check tests
pnpm test:fork             # full lifecycle on a live X Layer fork (real TapeOut, real USDT0)

# local stack on a mainnet fork
anvil --fork-url https://rpc.xlayer.tech --chain-id 196 --block-time 1
cd contracts && PROCESSOR=0x39E44DbA62811E87fDe122CA4d6c082568a384D0 DEPLOYMENT_OUT=local.json \
  DEPLOYER_KEY=<anvil key> forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 --broadcast
cd .. && pnpm abi
scripts/dev-fund.sh <your address> 500        # 10 OKB + 500 USDT0 on the fork
(cd relayer && cp .env.example .env.local && <edit> && node src/server.ts)
pnpm --filter app dev
```

Mainnet deployment: [`docs/DEPLOY.md`](docs/DEPLOY.md).

## Honest limits

- TapeOut's core contracts are upgradeable by TapeOut's multisig. FairPass pins and re-checks every chip's netlist, but the evaluator itself belongs to TapeOut. We show this on the Verify page.
- Per-wallet limits can be bypassed with many wallets; the resale cap is what makes scalping unprofitable.
- The attendance floor deters careless no-show events but can be gamed by an organizer's own tickets (or a griefer's); only the 100% floor resists both. See [`docs/SECURITY.md`](docs/SECURITY.md), which also lists the independent review's findings and fixes.
- The relayer is a convenience run by the FairPass team. It can't move anyone's money (every action needs the holder's signature) and users can always transact directly from their wallet.
- Prices sit on a 0.01 grid, and caps use power-of-two fractions so the chips stay small and exact.
- The cinema seat map is kept by the relayer for now (seats are named inside the signed purchase, so picking one costs no extra signature). The tickets and their rules are on chain; the seat labels are not yet.
- Bill payments are plain stablecoin transfers to the venue's wallet: no chip decides them. A deposit taken off the bill is the restaurant's promise, shown as such.
- Dining and court refunds are all-or-nothing at the cut-off (no 50% middle tier yet); that needs a chip change.
