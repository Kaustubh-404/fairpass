# Deployments

## X Layer testnet (chain 1952) — live

TapeOut and the mainnet stablecoins are not deployed on X Layer testnet, so the testnet stack uses two clearly labeled stand-ins:
`TestTapeOut`, a TAP-02 evaluator proven bit-for-bit identical to the real TapeOut processor on every chip and test vector (`contracts/test/Parity.t.sol`, run against mainnet), and `tUSD`, a no-value faucet dollar with EIP-3009 like USDT0.

| Item | Address / ID |
|---|---|
| FairPass (with `createSlots`) | [`0x083b0e17d9df23e9B63f176341b1e9C9332ea141`](https://www.oklink.com/xlayer-test/address/0x083b0e17d9df23e9B63f176341b1e9C9332ea141) |
| FairPassTickets | [`0x40B1930367fBC8aC5A4A934490f453834E578631`](https://www.oklink.com/xlayer-test/address/0x40B1930367fBC8aC5A4A934490f453834E578631) |
| TicketArt | [`0xEBA417335ea039642F94D0549B10CEaC96bDB41E`](https://www.oklink.com/xlayer-test/address/0xEBA417335ea039642F94D0549B10CEaC96bDB41E) |
| TestTapeOut (stand-in processor) | [`0x98cD6A3169dA34a3E8De3cEB95F83005D8c08450`](https://www.oklink.com/xlayer-test/address/0x98cD6A3169dA34a3E8De3cEB95F83005D8c08450) |
| tUSD (FairPass Test Dollar) | [`0x695cad5aECF1c404c13d3c7fCE1783879Ef3DBA8`](https://www.oklink.com/xlayer-test/address/0x695cad5aECF1c404c13d3c7fCE1783879Ef3DBA8) |
| Sale chip | circuit 1, netlist `0xde167619be8be15d59b97851b10e342a10d438c46027cf165cc3ab70da307314` |
| Resale chip | circuit 2, netlist `0xbee24c4ad284cb6c3e752d8961050bd32848ccdc8101202efca99ba5c83d8ec7` |
| Escrow chip | circuit 3, netlist `0xab440282a867fd5bb4bd90de204a251ad66a9976d134aa8d4df2b55d268655ad` |
| Door chip | circuit 4, netlist `0x8b3cf2a6d1a8c043797b9b4c5a26895a6e05e9dd979118a09a37243a9b514743` |
| Demo venues organizer | [`0x15829BE426C9E32bcd11ad577bd967a01f99834C`](https://www.oklink.com/xlayer-test/address/0x15829BE426C9E32bcd11ad577bd967a01f99834C) (Sample Cinema with three made-up films, Juniper Table, Rally Point; events 1–80, through 7 Dec 2026) |
| Deployed at block | 47744974 (2 Dec 2026) |

Verified on this deployment over HTTP through the relayer:
- `relayer/test/e2e.test.ts` (`DEPLOYMENT=1952`): faucet bootstrap, gasless buy, scalper listing refused by the Resale chip, fair listing, gasless resale, gift, refund, door scan admitted then refused, payout refused while locked, stats.
- `relayer/test/venues.e2e.test.ts` (testnet case): a venue lists a table slot and a screening with `createSlots`; a guest books the table and two picked seats gaslessly; a gasless bill payment reaches the venue and is filed under its bill reference.

The previous testnet deployment (FairPass `0x25204E1b58ee8892430e1a333b9560F45479bbD4`, block 47659750, without `createSlots`) still exists but the app no longer points at it.

## X Layer mainnet (chain 196)

Not deployed yet. After `forge script script/Deploy.s.sol --broadcast`, copy the values from `contracts/deployments/196.json` here, together with every transaction hash and the DeWEB site.

| Item | Address / ID |
|---|---|
| FairPass | ‹› |
| FairPassTickets | ‹› |
| TicketArt | ‹› |
| TapeOut processor (circuits) | ‹› |
| Sale chip | circuit ‹id›, netlist `0xde167619be8be15d59b97851b10e342a10d438c46027cf165cc3ab70da307314` |
| Resale chip | circuit ‹id›, netlist `0xbee24c4ad284cb6c3e752d8961050bd32848ccdc8101202efca99ba5c83d8ec7` |
| Escrow chip | circuit ‹id›, netlist `0xab440282a867fd5bb4bd90de204a251ad66a9976d134aa8d4df2b55d268655ad` |
| Door chip | circuit ‹id›, netlist `0x8b3cf2a6d1a8c043797b9b4c5a26895a6e05e9dd979118a09a37243a9b514743` |
| DeWEB site | ‹https://id-2-cpu.tapekit.org› |
| Relayer | ‹https://…› |
