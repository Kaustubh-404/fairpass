# Security model

FairPass is unaudited hackathon software. This page lists what it protects, what it trusts, and how it was tested.

## Who can do what

| Actor | Can | Cannot |
|---|---|---|
| Organizer | create events; edit the description; add/remove door staff; postpone (later only, max 3×); cancel (before payout); trigger payout | change price, capacity, resale cap, royalty, refund rules, hold, attendance floor or the chips; take escrowed money except through the Escrow chip |
| Ticket holder | list within the cap, cancel a listing, gift (if allowed), refund (when the Escrow chip says so), sign a door pass | transfer or approve outside FairPass; resell above the cap; reuse a ticket at the door |
| Door staff | submit a holder-signed pass | check in a ticket without the holder's signature |
| Relayer | pay gas for signed actions | change any signed action (EIP-712 / EIP-3009 signatures bind every parameter, and the EIP-3009 nonce commits to the exact purchase) |
| FairPass team | receive the 1% fees via `withdrawFees` to the treasury; move the treasury role (two-step) | pause, upgrade, or touch escrow; there is no owner or admin function |

## Design choices

- **No owner, no proxy.** `FairPass`, `FairPassTickets` and `TicketArt` are immutable. Fees and limits are constants.
- **Chips pinned and re-verified.** Constructor checks each chip's `circuitInfo` (inputs, outputs, state bits) and `keccak256(netlist)`. Every evaluation re-hashes the netlist first; a mismatch reverts with `ChipTampered`.
- **Escrow accounting.** Each ticket carries its `refundValue` (face + royalties paid on it). An event's escrow is the sum of its live tickets' values; a partial payout removes only the value of used tickets, which can never be refunded. Tests assert that FairPass's token balance always equals escrow + owed fees.
- **Checks-effects-interactions + `nonReentrant`** on every function that moves tokens. Tickets are minted with `_mint` (no receiver callbacks).
- **Rule-bound transfers.** `FairPassTickets.transferFrom`, `safeTransferFrom`, `approve` and `setApprovalForAll` revert; only the core can mint, burn or move a ticket, and only after a chip allows it.
- **Replay protection.** EIP-712 actions use per-signer nonces (`Nonces`) and deadlines; door passes are single-use by the Door chip's latch; EIP-3009 nonces are consumed by the token.
- **Signature support for smart wallets** via ERC-1271 (`SignatureChecker`).

## What FairPass trusts

1. **TapeOut's processor implementation.** TapeOut's factory and beacons are upgradeable by TapeOut's 3-of-5 multisig (`isSealed() == false` at the time of writing; the factory was upgraded in November 2026). Netlist pinning detects a changed circuit, not a changed evaluator. The Verify page shows the live processor implementation so anyone can watch it.
2. **The stablecoins** (USDT0, USDG, USDC): issuers can freeze addresses; a frozen organizer cannot receive a payout.
3. **The relayer** for convenience only (availability, not safety).

## Relayer hardening

- Only calls fixed FairPass functions; strict input validation (types, bounds, lengths).
- Simulates (`estimateGas`) before sending; never pays for a doomed transaction.
- Per-transaction gas cap, daily gas budget, per-IP and per-signer rate limits.
- Serialized sends with a nonce manager; the hot wallet should hold only a little OKB.

## Independent review (2026-12-01)

An adversarial review with proof-of-concept tests (`contracts/test/Audit.t.sol`, including two stateful invariants over buy/list/resale/gift/check-in/refund/cancel/postpone/payout/withdraw) found no critical issue. Findings and status:

| ID | Finding | Status |
|---|---|---|
| H1 | Tickets held by an ERC-1271 contract "vault" could be sold by selling the vault, dodging the resale cap | **Fixed.** Door passes must be ECDSA signatures by the holder's own key; a vault-held ticket can never enter (`test_fixed_F7_vaultHeldTicketCannotEnter`) |
| M1 | Door passes were long-lived bearer tokens | **Fixed.** `validUntil` must be within 15 minutes; passes are made at the door (`test_fixed_F1_*`, `test_doorPassMustBeFresh`) |
| M2 | `postpone` could move the end or doors earlier | **Fixed.** End and doors only move later (`test_fixed_F2_*`) |
| M3 | The attendance floor (codes 2–5) can be met by an organizer's own sybil tickets, and missed on purpose by a griefer who then refunds | **Accepted, documented.** It deters careless no-show events, not a determined organizer. Code 1 (100%) is the robust choice. See "Limits" |
| M4 | Relayer rate limits could be consumed by anyone naming another identity | **Fixed.** Requests are simulated first; only accepted requests count against the signer; failures count against the caller's IP |
| M5 | Relayer gas drain via sponsored free claims; spoofable X-Forwarded-For; estimate-then-send races | **Fixed.** Per-event daily cap on sponsored claims; client IP from the socket (or the last proxy hop with `TRUST_PROXY=1`); re-simulation inside the send queue pinned to a block at least as new as the relayer's last transaction; persisted daily budget counting actual spend |
| L1 | Attendance floor rounds down (tiny events have no floor) | Accepted, documented |
| L2 | Unbounded postponement threshold / times near 2^32 could lock escrow | **Fixed.** `thresholdDays ≤ 365`, all times ≤ 4,000,000,000, total delay ≤ 365 days (`test_fixed_F4_*`) |
| L3 | A frozen organizer address would strand the payout | **Fixed.** The organizer may name another recipient in `releasePayout(eventId, to)` (`test_fixed_F5_*`) |
| L4–L6 | Relayer body size, non-atomic state files, leaky error messages, faucet outside the budget | **Fixed.** 16 KB body limit, atomic writes with self-healing load, generic 500s, faucet OKB once per address under a daily cap |

## Limits

- **Attendance floor vs. sybils.** An organizer who buys a share of its own event's tickets and checks them in can meet a partial floor; a griefer can buy many tickets, stay away and refund. Only the 100% floor resists both. The floor is a deterrent for careless events; the escrow hold, cancellation refunds and the postponement rule are the hard guarantees.
- **Gifts are a deliberate loophole** when the organizer allows them: an off-platform sale followed by a gift is possible (but untrustless for the buyer). Organizers who want strict anti-scalping should turn gifts off.

## Testing

- **Chips:** exhaustive checks of the arithmetic primitives; 200,000 boundary-biased random vectors per chip against plain-code reference rules; deterministic builds.
- **Cross-implementation:** the TypeScript simulator, a Solidity TAP-02 evaluator, and the Solidity input packing agree on 192 shared vectors.
- **Contracts:** 31 behavior tests, 12 security-review regressions and 2 stateful invariants (48 total) (sale window, limits, gasless purchase redirection, resale cap and money split, rule-bound transfers, door once-only, staff/self check-in, cancellation, postponement threshold, change-of-mind window, full/partial payout, tamper detection, treasury) plus fuzzing of the resale cap.
- **Fork:** the full lifecycle on a live X Layer fork against the real TapeOut factory and processors and real USDT0 EIP-3009, for both a dedicated processor and the shared processor #409.
- **End to end:** the relayer over HTTP with zero-OKB buyers (buy, scalper listing refused, list, resale, gift, refund, door scan twice, payout refused, stats).

## Venue slots, bills and seats (added 2 Dec 2026)

- **`createSlots`** runs every slot through the same `_validate` as `createEvent`, so a batch can't create a slot that a single `createEvent` would refuse; offsets must be ascending (checked arithmetic reverts otherwise) and one bad slot reverts the whole batch. At most 48 slots per call. Contract size after the change: 24,378 bytes (198 under EIP-170).
- **Bill payments** (`/relay/pay`) are the payer's own EIP-3009 `transferWithAuthorization`, so the relayer can't change the amount or recipient. The nonce binds the bill reference, so a captured payment can't be filed under another bill. To keep the relayer from being a free general-purpose transfer service, it only relays accepted stablecoins, only to an address that has FairPass events, and only up to `MAX_BILL_UNITS` (default 2,000), within the same per-IP, per-payer and daily gas limits as every other action.
- **Seat map**: seat labels are the relayer's record (re-checked inside the serial send queue; a seat whose ticket was burned frees up). A relayer operator could misreport seats, but can't touch the tickets, the money or the rules. Moving seats on chain is future work.
- **Deposit off the bill** is shown to guests as the restaurant's promise, not as a chip rule.
