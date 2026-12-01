# FairPass contracts

Foundry project. Solidity 0.8.28, Cancun, `via_ir`.

| Contract | Role |
|---|---|
| `src/FairPass.sol` | Core: events, escrow, sale, resale market, gifts, door, refunds, payouts, fees, EIP-712 relayed actions, EIP-3009 gasless payments, rule previews. No owner, no proxy. |
| `src/RuleChips.sol` | Pins the four TapeOut rule chips (processor, circuit id, netlist hash), packs inputs exactly like the TypeScript layout, re-hashes the netlist on every evaluation. |
| `src/FairPassTickets.sol` | ERC-721 tickets; only the core can mint, burn or move them. |
| `src/TicketArt.sol` | Onchain SVG ticket metadata. |
| `src/testnet/TestTapeOut.sol` | Testnet-only TAP-02 evaluator (TapeOut exists only on mainnet); parity with mainnet TapeOut proven by `test/Parity.t.sol`. |
| `src/testnet/TestStable.sol` | Testnet-only faucet dollar with EIP-3009 and EIP-2612. |

## Setup

```bash
git submodule update --init        # forge-std
npm ci                             # OpenZeppelin 5.4
pnpm --filter @fairpass/circuits build   # chip netlists → ../circuits/out (read by tests and scripts)
forge build
```

## Tests

```bash
forge test                                                       # unit, cross-implementation, security regressions, invariants
FORK=1 forge test --match-contract "ForkTest|ParityTest|AuditForkTokensTest" -vv   # against live X Layer mainnet
```

## Deploy

- Testnet: `DEPLOYER_KEY=… forge script script/DeployTestnet.s.sol --rpc-url xlayer_testnet --broadcast --slow`
- Mainnet: see [`../docs/DEPLOY.md`](../docs/DEPLOY.md)

Deployments are written to `deployments/<chainId>.json` and exported to the app and relayer with `node ../scripts/export-abi.mjs`.
