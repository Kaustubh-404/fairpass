#!/usr/bin/env bash
# Local fork only: gives an address OKB (gas) and USDT0 by writing storage on anvil.
#   scripts/dev-fund.sh <address> [usdt0_amount=1000] [rpc=http://127.0.0.1:8545]
set -euo pipefail
ADDR=${1:?address}
AMOUNT=${2:-1000}
RPC=${3:-http://127.0.0.1:8545}
USDT0=0x779Ded0c9e1022225f8E0630b35a9b54bE713736
[ "$(cast chain-id --rpc-url "$RPC")" = "196" ] || { echo "not an X Layer fork"; exit 1; }
case "$RPC" in *127.0.0.1*|*localhost*) ;; *) echo "refusing: dev funding only works on a local fork"; exit 1;; esac
cast rpc anvil_setBalance "$ADDR" 0x8AC7230489E80000 --rpc-url "$RPC" >/dev/null   # 10 OKB
SLOT=$(cast index address "$ADDR" 51)                                              # USDT0 balances mapping
VAL=$(cast to-uint256 $((AMOUNT * 1000000)))
cast rpc anvil_setStorageAt "$USDT0" "$SLOT" "$VAL" --rpc-url "$RPC" >/dev/null
echo "$ADDR: $(cast balance "$ADDR" --rpc-url "$RPC" --ether) OKB, $(cast call $USDT0 'balanceOf(address)(uint256)' "$ADDR" --rpc-url "$RPC" | awk '{print $1/1e6}') USDT0"
