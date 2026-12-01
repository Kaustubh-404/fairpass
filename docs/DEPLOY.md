# Mainnet deployment runbook (X Layer, chain 196)

Everything below was rehearsed on a live X Layer fork with the same scripts. Only the person holding the keys runs the broadcast steps.

## 0. Prerequisites

- Node 24, pnpm 10, Foundry.
- A **deployer** wallet with ~0.05 OKB (TapeOut fees ≈ 0.0065 OKB + gas).
- Choose the processor:
  - **Shared processor #409** (`0x39E44DbA62811E87fDe122CA4d6c082568a384D0`, OKB fees, open to anyone): set `PROCESSOR`.
  - **Dedicated "FairPass" processor**: leave `PROCESSOR` unset. Since TapeOut's November factory upgrade this costs **0.12 BEM** (0.1 deploy + 2 × 0.01 mint fees) on X Layer in the deployer wallet, plus the same OKB tape-out fees.
- A **treasury** address for the 1% fees (a team multisig or hardware wallet).
- A **relayer** hot wallet with ~0.05 OKB (gas only).
- For DeWEB: ~0.09 OKB in the wallet that holds the anchor circuit (container 0.08 OKB + upload gas).

## 1. Build and test

```bash
pnpm install
pnpm chips && pnpm test:chips
pnpm test:contracts
pnpm test:fork                                   # dedicated-processor path
PROCESSOR=0x39E44DbA62811E87fDe122CA4d6c082568a384D0 pnpm test:fork   # shared-processor path
```

## 2. Dry run against mainnet (no broadcast)

```bash
cd contracts
export DEPLOYER_KEY=0x...        # never commit; prefer `cast wallet import` + --account in real use
export TREASURY=0x...
export PROCESSOR=0x39E44DbA62811E87fDe122CA4d6c082568a384D0   # or unset for a dedicated processor
forge script script/Deploy.s.sol --rpc-url xlayer
```

Check the printed quote (gates, OKB, BEM) and balances.

## 3. Deploy

```bash
forge script script/Deploy.s.sol --rpc-url xlayer --broadcast --slow
# → contracts/deployments/196.json
cd .. && pnpm abi
```

Optional: verify sources on OKLink (`forge verify-contract … --verifier-url <OKLink plugin URL>` with `OKLINK_API_KEY`).

## 4. Relayer

```bash
cd relayer && cp .env.example .env    # RELAYER_KEY, DEPLOYMENT=196, ALLOWED_ORIGINS=<app origins>, TEAM_ADDRESSES
docker build -f relayer/Dockerfile -t fairpass-relayer ..   # from repo root: docker build -f relayer/Dockerfile .
docker run -p 8787:8787 -v fairpass-data:/data --env-file .env fairpass-relayer
curl https://<relayer>/health
```

Any host that runs a long-lived container with a small persistent volume works (Railway, Render, Fly.io, a VPS). Keep the relayer wallet topped up with a little OKB.

## 5. App

```bash
# Vercel (gasless via relayer)
VITE_DEPLOYMENT=196 VITE_RELAYER_URL=https://<relayer> pnpm --filter app build
# DeWEB (onchain copy; direct-wallet mode because the gateway's CSP blocks outside calls)
VITE_DEPLOYMENT=196 VITE_DEWEB=1 pnpm --filter app build
```

## 6. Publish the app on DeWEB

Anchor the site on a circuit the publisher holds (e.g. one of the FairPass chips you taped out):

```bash
DEWEB_KEY=0x... node tools/src/deweb-publish.ts --circuits <processor> --id <circuitId> \
  --dir app/dist --open --bind
# → https://<id>-2-<cpu>.tapekit.org  (tape://<id>.2.<cpu>.tape)
```

Re-running uploads only changed files and verifies every file's SHA-256.

## 7. Smoke test on mainnet

Create a small free event and a 1 USDT0 event from the app; buy, list within the cap, try a listing above the cap (must be refused), gift, door-scan with a staff device, and check `/stats`. Record every transaction hash in `docs/DEPLOYMENTS.md`.
