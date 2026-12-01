# Architecture

## Contracts

- **`RuleChips`** (abstract): pins the four chips (processor, circuit id, netlist hash), verifies their interface at deployment, packs inputs LSB-first into one `uint256` exactly like TapeOut's encoding, and evaluates them (`eval` / `step`), re-hashing the netlist on every call.
- **`FairPass`**: events, escrow, primary sale, resale market, gifts, door, refunds, payouts, treasury fees, EIP-712 relayed actions, EIP-3009 gasless payments and free `preview*` reads. Deploys `FairPassTickets` in its constructor.
- **`FairPassTickets`**: ERC-721 Enumerable; only the core can mint, burn or move; outside transfers and approvals revert.
- **`TicketArt`**: stateless onchain SVG + JSON metadata.

### Event model

`Rules` (fixed at creation): organizer, token, face price (cents), capacity, wallet limit, resale cap code, gifts, self check-in, royalty, attendance code, payout hold, resale cutoff, postponement threshold, change-of-mind deadline.
`Schedule`: sale window, doors, start, end, original start (only `postpone` moves it, and only later).
`Status`: sold (outstanding), checked in, refunded, delay days, postponements, cancelled, paid out, partial paid, refund window end, escrow, used value.

### Chip inputs (bit widths, LSB-first in this order)

- **Sale (185 bits → allow):** now 32, saleStart 32, saleEnd 32, sold 32, capacity 32, qty 8, walletBought 8, walletLimit 8, cancelled 1.
- **Resale (135 → allow):** price 32 (cents), face 32, capCode 3, isGift 1, giftsAllowed 1, now 32, resaleDeadline 32, used 1, cancelled 1.
- **Escrow (253 → release, refund, partial):** now 32, eventEnd 32, holdSecs 24, sold 32, checkedIn 32, attendCode 3, cancelled 1, delayDays 16, thresholdDays 16, refundWindowEnd 32, voluntaryDeadline 32, used 1.
- **Door (98 + 1 state → admit):** scan 1, now 32, doorsOpen 32, doorsClose 32, cancelled 1; state: used.

Exact rule semantics live in `circuits/src/chips/*.ts` (gate-level builders next to plain-code reference rules).

## Money flow

1. Purchase: buyer → FairPass escrow (`refundValue = face`).
2. Resale at price P: buyer pays P; 1% → fees; royalty → escrow and added to the ticket's `refundValue`; rest → seller.
3. Refund (chip `refund`): `refundValue` → holder; ticket burned.
4. Payout (chip `release`): whole escrow − 1% → organizer. Or chip `partial`: value of used tickets − 1% → organizer; unused tickets stay refundable.

## Off-chain pieces

- **Relayer** (`relayer/`): validates, simulates, sends; indexes logs in 100-block windows (public RPC limit) for `/stats`.
- **App** (`app/`): reads the chain directly; gasless writes through the relayer; direct-wallet fallback; DeWEB build without the relayer.
- **DeWEB publisher** (`tools/`): uploads the app to TapeOut's SiteRegistry under a circuit container.
