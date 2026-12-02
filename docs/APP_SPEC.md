# FairPass web app: build spec

FairPass = event tickets whose rules nobody can change. Rules (sale, resale cap, refunds, organizer payout, door) are public TapeOut circuits ("rule chips") on X Layer, pinned by the FairPass contract. The app must make that feel simple and trustworthy for **normal people** (concert/meetup goers, small organizers), not crypto natives.

Pitch line: **"No scalpers. Refunds if it's cancelled or moved. Zero booking fees. Ticket rules locked into chips that even the organizer can't change."** (Buyers pay no fees; organizers pay 1% of their payout and sellers 1% of a resale.)

## Stack and constraints

- `app/` in the pnpm workspace. Vite + React 19 + TypeScript, `wagmi` v2 + `viem` + `@tanstack/react-query`. Import everything chain-related from `@fairpass/shared` (workspace package, source TS): ABIs, deployments, EIP-712 types, token configs, rule descriptions, error explainer, relay client.
- **Must run on DeWEB** (TapeOut's onchain static hosting) as well as Vercel: `base: './'`, **hash routing only** (`#/e/12`), only relative asset paths, no server rendering, ASCII/NFC file names, keep the built bundle small (target < 700 KB gzipped total; no giant UI kits).
- Config via `import.meta.env`: `VITE_DEPLOYMENT` (`local` | `196`, default `196`), `VITE_RPC_URL` (default `https://rpc.xlayer.tech`; local `http://127.0.0.1:8545`), `VITE_RELAYER_URL` (default `/api`; absolute URL for the DeWEB build).
- Wallets: wagmi `injected` connector with EIP-6963 discovery (OKX Wallet first-class; show "Open in OKX Wallet" deep link `okx://wallet/dapp/url?dappUrl=<encoded url>` on mobile). Prompt to switch/add chain 196. **Local dev**: a "Dev wallet" connector (private key in localStorage, only when `VITE_DEPLOYMENT=local`) so flows can be tested without an extension.
- Bilingual **English / 中文** with a toggle (simple dictionary; rule text comes from `describeRules(rules, symbol, lang)`).
- Accessible, responsive (mobile first: tickets and the door scanner are used on phones), light + dark.

## Contract surface (FairPass, see `shared/src/generated/abi.ts`)

Reads: `eventCount`, `getEvent(id) → (rules, schedule, status, title, metadata)`, `eventsOf(organizer)`, `getTicket(ticketId) → (eventId, holder, refundValue, used, listedPrice)`, `activeListings(offset, limit) → (ids, total)`, `listingOf(ticketId)`, `boughtBy(eventId, addr)`, `nonces(addr)`, `isStaff(eventId, addr)`, `acceptedTokens()`, `feesOwed(token)`, chip pins (`CHIPS`, `SALE_CHIP_ID`, …, `*_CHIP_HASH`), previews: `previewSale(eventId, qty, buyer)`, `previewResalePrice(eventId, price)`, `previewRefund(ticketId)`, `previewPayout(eventId) → (release, partialPay)`, `previewDoor(ticketId)`, `buyNonce(...)`, `resaleNonce(...)`. Tickets contract (`TICKETS`): `ticketsOf(holder)`, `tokenURI(id)` (onchain SVG, base64 JSON).

Writes from the user's wallet (needs a little OKB for gas): `createEvent(EventParams, title, metadataJson)`, `setStaff(eventId, addr, bool)`, `postpone(eventId, newStart, newEnd, newDoorsOpen, newSaleEnd)`, `cancel(eventId)`, `updateMetadata(eventId, json)`; fallbacks `buy` (after ERC-20 `approve`), `buyResale`, `list`, `refund`, `gift`.

**Gasless** (user only signs; relayer pays gas, see "Relayer API"):
- Buy: sign EIP-3009 `ReceiveWithAuthorization` on the payment token (domain from `tokenDomain(token)`), `from=buyer, to=fairpass, value=price*qty, validAfter=0, validBefore=now+3600, nonce=buyNonce(fairpass, eventId, qty, buyer, salt)`; split signature into v/r/s; POST `/relay/buy`.
- Free claim: sign FairPass `Claim(eventId, qty, buyer, nonce=nonces(buyer), deadline)`; POST `/relay/claim`.
- Resale buy: EIP-3009 with `nonce=resaleNonce(fairpass, ticketId, price, buyer, salt)`; POST `/relay/resale`.
- List / cancel listing / gift / refund: FairPass typed data (`FAIRPASS_TYPES`, domain `fairpassDomain(fairpass)`) with `nonce=nonces(holder)`; POST to the matching endpoint.
- Door pass: made at the door. The holder signs `CheckInPass(ticketId, validUntil = now + 600)` when they tap "Show door pass" (the contract rejects anything more than 15 minutes ahead); show the QR of `encodePass(ticketId, validUntil, sig)` with a countdown and a refresh button. Never pre-sign or cache passes.
- Door scan (staff device): a **session key** generated in the browser (`generatePrivateKey`, kept in localStorage per event) signs `StaffScan(ticketId, validUntil, deadline=now+300)`; POST `/relay/checkin` with `{ticketId, validUntil, holderSig, staff:{staff: sessionAddress, deadline, sig}}`. The organizer authorizes the device once with `setStaff(eventId, sessionAddress, true)` (device shows its address as a QR; organizer dashboard scans/pastes it).
- Online events (`rules.selfCheckIn`): holder's "Join" button signs the pass and POSTs `/relay/checkin` without `staff`.
- Payout: POST `/relay/payout {eventId}` (anyone may trigger), or call `releasePayout` directly.

Always run the matching `preview*` read first and show the chip's verdict before asking for a signature. Map errors with `explainError(e)`; relay failures return `{ok:false, error}` already human-readable.

Units: all stablecoins have 6 decimals; FairPass prices sit on a 0.01 grid (`price % 10_000 == 0`). Use `formatAmount` / `parseAmount`. Timestamps are uint32 seconds; show them in the viewer's local time zone with the UTC offset.

Event metadata JSON (≤ 4096 bytes, organizer-editable): `{ "description": string, "venue": string, "city"?: string, "online"?: boolean, "link"?: string (only revealed after self check-in), "image"?: string (https URL), "category"?: "meetup"|"concert"|"workshop"|"sports"|"other", "lang"?: "en"|"zh" }`. Treat it as untrusted (escape everything, only allow https image URLs, never render HTML).

## Screens (hash routes)

1. `#/`: landing. Hero with the pitch line and a live "scalper blocked" mini-demo (input a resale price for a sample event → chip verdict, calls `previewResalePrice` on the newest event, else a static example). Live stats from `GET /stats`. "How it works" in 4 steps (buy → rules locked in chips → door → organizer paid only after the show). Upcoming events grid.
2. `#/events`: upcoming + past events, search, category filter.
3. `#/e/:id`: event page. Title, date/time, venue, organizer (display name from the optional `organizer` metadata field, else the short address with a copy button), price + token, tickets left (capacity − sold), sale window state. **Rules card**: `describeRules` lines as one flat list, one line "Enforced by 4 public rule chips · Verify", and "These rules were locked on <date> and can't be changed by anyone." **Verdict stamps lead with the human outcome** and carry the chip as a small seal ("Too high · max 22.50 / checked by Resale chip #17", "On sale · 41 left / checked by Sale chip #16"). **Test the rules** widget: resale price input → `previewResalePrice` verdict, plus the "If plans change" explainer. Buy panel: quantity (respect walletLimit and `previewSale`; the limit counts purchases per wallet), token balance, a one-line pre-sign preview, "First time? You need 2 things" when no wallet is connected, then signature → relayer → success view with the ticket. On phones a sticky "price · Get tickets" bar appears while the buy button is out of view. Free events: "Get ticket". Cancelled/postponed banners.
4. `#/me`: my tickets (`ticketsOf`). One status model (`lib/status.ts`) for card and page: Upcoming · Doors open · New date · Listed · Attended (green keepsake) · Ended · Cancelled, plus a "Refund open" pill when `previewRefund` is true; past and used stubs go neutral. "Show door pass" sits on the card while doors are open. Detail `#/me/:id`: the stub and door pass are the page; Sell (live chip check, max price, what you receive after the 1% fee and royalty), Give to a friend and Refund open as sheets; Refund has a confirmation sheet; one "Advanced: pay the gas myself" disclosure. "Join online event" for selfCheckIn events.
5. `#/market`: active resale listings across events (`activeListings`), each showing face value vs asking price and "within the locked cap ✓". Gasless buy.
6. `#/create`: organizer wizard. Steps: Basics (title, description, venue/online, image URL, category) → Tickets (free or paid, token USDT0/USDG/USDC, price, capacity, per-wallet limit) → Dates (event start/end, doors open, sale window) → Rules (resale cap from `CAP_OPTIONS`, royalty 0–10%, gifts on/off, resale cutoff, refund: postponement threshold days, optional change-of-mind deadline, payout hold, attendance floor from `ATTEND_OPTIONS`; sensible presets "Meetup", "Concert", "Workshop") → Review: the exact `describeRules` text + big notice "These rules lock forever. Not even you can change them later." + checkbox → `createEvent` tx (OKB gas) → redirect to the event page and the organizer dashboard.
7. `#/org`: organizer dashboard (`eventsOf(address)`), grouped Today / Ready to pay out / Upcoming / Past, with an inline "Release payout" on ready events. Manage page `#/org/:id` per event: sold / capacity, checked in, escrow (formatted), refunds, payout state (`previewPayout`; button "Release payout" when allowed), door devices (list/add/remove via `setStaff`; add by scanning the device QR or pasting an address; "Copy scanner link" and "Show as QR code" for staff), postpone (date pickers; explain the refund consequence from the rules before confirming), cancel (strong confirm: "everyone can refund in full"), edit description.
8. `#/scan/:eventId`: door scanner (phone), full-screen without site navigation (own top bar with Exit). If the connected wallet is the organizer, one tap "Authorize this phone"; otherwise a calm "Waiting for the organizer" state. Vibration on each result, optional beep. Camera QR scanning (`qr-scanner` npm package, lazy-loaded), big full-screen result: green ADMITTED + ticket number, red REFUSED + reason (already used / wrong event / doors closed / bad signature). Before relaying, verify locally: decode pass, `ownerOf` via `getTicket`, recover signer of the pass and compare, `previewDoor`. Shows this device's session address and whether it is authorized (`isStaff`). Works offline-tolerant (queue + retry is a nice-to-have).
9. `#/verify`: "Don't trust us, verify the chips". For each chip: processor address, circuit id, gate count, pinned `*_CHIP_HASH` vs `keccak256(netlist(id))` read live from the processor (green when equal), plain-language summary (`chips[key].summary`), and links to the netlist source in the repo. Each fingerprint is shown once in short form with a match mark; full hashes sit behind a disclosure.
10. `#/help`: "How FairPass works" (what USDT0 is, what the wallet will ask, refunds, selling, rule chips), linked from the footer, the testnet banner and the onboarding block.
11. Public lists (landing, events, market) hide events whose title starts with "[test]"; `?test=1` on Events and Market shows them.
12. `#/stats`: public numbers from `GET /stats` (distinct buyers, tickets, check-ins, resales, refunds, volume).
13. `#/dining` and `#/play`: restaurants and courts (grouped from their slots), city picker, search, "tables/courts free" filter. Cards show the next open time on the stub.
14. `#/v/:organizer/:placeId[?slot=id]`: a venue. Day chips, time buttons (left per slot; disabled when full, closed or cancelled), the locked rules for the chosen time (`describeSlot`), and the shared buy panel ("Book this table"). Restaurants link to Pay the bill.
15. `#/movies` and `#/movies/:filmId[?show=id]`: films now showing (sample films carry a "Sample" tag and a note), shows by day and cinema, a seat map (seats taken come from the relayer), and the buy panel with the picked seats. Ticket pages show the seat.
16. `#/pay/:organizer/:placeId` and `#/split/:organizer/:placeId/:ref?total=&n=`: pay a restaurant bill gas-free (deposit taken off when the restaurant promised it), or split it; the split page shows each share paid and lets every friend pay theirs.
17. `#/list/:kind`: list a restaurant, court or screening: venue (and film) details, days and times, capacity, price or deposit, cut-off; the review shows the guest-facing rules and the number of transactions (up to 24 slots each).
18. Links to a slot's `#/e/:id` redirect to its venue or film page. `#/events` lists plain events only; `#/org` groups slots under "Your venues" (bookings, today's times with a scanner each, release all ready payouts, bills received).

## Relayer API (base `VITE_RELAYER_URL`)

`POST /relay/{buy|claim|resale|list|cancel-listing|gift|refund|checkin|payout}` with JSON bodies typed in `shared/src/api.ts` (`RelayRequests`), response `{ok:true, txHash, ticketIds?}` or `{ok:false, error}`. `GET /health`, `GET /stats`. Use `createRelayClient(baseUrl)`.

## Design direction

Load the `frontend-design:frontend-design` skill before designing. Ticketing + trust: confident, warm, a little bit "gig poster", not a generic crypto dashboard (no purple gradients, no glassmorphism soup). Tickets should look like real tickets (perforation, stub, big number). Make the "chip" concept tangible and friendly (e.g., a small chip glyph next to each rule with its circuit id). Clear money: always show amounts with the token symbol and what the user pays/receives. Microcopy in plain words; avoid "web3" jargon on consumer screens ("sign" → "confirm in your wallet", explain gas-free).

## Local development

1. Anvil fork running at `http://127.0.0.1:8545` (chain 196) with FairPass deployed (`contracts/deployments/local.json`, exported to `@fairpass/shared` as `deployments.local`).
2. `scripts/dev-fund.sh <address> [usdt0]` gives any address 10 OKB + USDT0 on the fork.
3. Relayer on `http://127.0.0.1:8787` (`VITE_RELAYER_URL=http://127.0.0.1:8787`).
4. `pnpm --filter app dev`.
