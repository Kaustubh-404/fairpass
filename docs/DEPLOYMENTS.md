# Deployments

## X Layer testnet (chain 1952) — live

TapeOut and the mainnet stablecoins are not deployed on X Layer testnet, so the testnet stack uses two clearly labeled stand-ins:
`TestTapeOut`, a TAP-02 evaluator proven bit-for-bit identical to the real TapeOut processor on every chip and test vector (`contracts/test/Parity.t.sol`, run against mainnet), and `tUSD`, a no-value faucet dollar with EIP-3009 like USDT0.

| Item | Address / ID |
|---|---|
| FairPass | [`0x25204E1b58ee8892430e1a333b9560F45479bbD4`](https://www.oklink.com/xlayer-test/address/0x25204E1b58ee8892430e1a333b9560F45479bbD4) |
| FairPassTickets | [`0xDA4ed9AeccA3eBBcBD34CF70D68D0dA3a867AE53`](https://www.oklink.com/xlayer-test/address/0xDA4ed9AeccA3eBBcBD34CF70D68D0dA3a867AE53) |
| TicketArt | [`0x4C5e97F2757bc3B945dC5a9140d9ad5753693EEc`](https://www.oklink.com/xlayer-test/address/0x4C5e97F2757bc3B945dC5a9140d9ad5753693EEc) |
| TestTapeOut (stand-in processor) | [`0x4EaC95fd02deD502D0Ad801d60Fa4A7C5d957fDa`](https://www.oklink.com/xlayer-test/address/0x4EaC95fd02deD502D0Ad801d60Fa4A7C5d957fDa) |
| tUSD (FairPass Test Dollar) | [`0x8696713668c9DdD4cF2C51BF61F0Bb714d7b32d6`](https://www.oklink.com/xlayer-test/address/0x8696713668c9DdD4cF2C51BF61F0Bb714d7b32d6) |
| Sale chip | circuit 1, netlist `0xde167619be8be15d59b97851b10e342a10d438c46027cf165cc3ab70da307314` |
| Resale chip | circuit 2, netlist `0xbee24c4ad284cb6c3e752d8961050bd32848ccdc8101202efca99ba5c83d8ec7` |
| Escrow chip | circuit 3, netlist `0xab440282a867fd5bb4bd90de204a251ad66a9976d134aa8d4df2b55d268655ad` |
| Door chip | circuit 4, netlist `0x8b3cf2a6d1a8c043797b9b4c5a26895a6e05e9dd979118a09a37243a9b514743` |
| Deployed at block | 47659750 |

Verified on testnet: every chip's live netlist hashes to the pinned fingerprint, and the full gasless lifecycle passes over HTTP through the relayer (`relayer/test/e2e.test.ts` with `DEPLOYMENT=1952`): faucet bootstrap, gasless buy, scalper listing refused by the Resale chip, fair listing, gasless resale, gift, refund, door scan admitted then refused, payout refused while locked, stats.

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
