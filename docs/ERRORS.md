# Error codes

`RuleRejected(chip)`: 0 Sale, 1 Resale, 2 Escrow, 3 Door.

`BadParams(code)`:

| Code | Meaning |
|---|---|
| 1 | Title must be 1–96 bytes |
| 2 | Metadata longer than 4096 bytes |
| 3 | Payment token not accepted |
| 4 | Price must be a positive multiple of 0.01 that fits 32 bits of cents |
| 5 | Free event with a price |
| 6 | Royalty on a free event |
| 7 | Capacity must be 1–1,000,000 |
| 8 | Sale window invalid (or postponed sale end earlier / after new start) |
| 9 | Sale ends after the event starts |
| 10 | Event must end after it starts and last ≤ 30 days |
| 11 | Doors must open ≤ 24h before start and before the end |
| 12 | Event already over |
| 13 | Unknown resale cap code |
| 14 | Resale cutoff longer than the time before start |
| 15 | Royalty above 10% |
| 16 | Payout hold outside 1 hour – 60 days |
| 17 | Unknown attendance code |
| 18 | Change-of-mind deadline not before the start |
| 19 | More than 3 postponements |
| 20 | Missing buyer |
| 21 | Bad gift recipient |
| 22 | Missing treasury (constructor) |
| 23 | Missing ticket art (constructor) |
| 24 | Token is not 6 decimals (constructor) |
| 25 | Postponement refund threshold over 365 days |
| 26 | `createSlots` got no time slots or more than 48 |
