// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {console2} from "forge-std/console2.sol";
import {FairPassDeployer, ITapeOutFactoryAdmin, IERC20Approve} from "./FairPassDeployer.sol";

/// @notice Deploys FairPass to X Layer (or a local fork of it).
///
///   Environment:
///     DEPLOYER_KEY   private key that sends every transaction (never commit it)
///     TREASURY       address that receives FairPass's 1% fees (default: the deployer)
///     PROCESSOR      optional existing TapeOut processor (circuits address) to publish the chips
///                    on, e.g. the open processor #409. Unset = create a dedicated "FairPass"
///                    processor, which costs BEM since the factory upgrade.
///     DEPLOYMENT_OUT output file name under ./deployments (default: <chainid>.json)
///
///   Dry run (no broadcast):  forge script script/Deploy.s.sol --rpc-url xlayer
///   Deploy:                  forge script script/Deploy.s.sol --rpc-url xlayer --broadcast --slow
contract Deploy is FairPassDeployer {
    function run() external {
        uint256 key = vm.envUint("DEPLOYER_KEY");
        address operator = vm.addr(key);
        address treasury = vm.envOr("TREASURY", operator);
        address processor = vm.envOr("PROCESSOR", address(0));

        Quote memory q = _quote(processor);
        console2.log("operator:", operator);
        console2.log("treasury:", treasury);
        console2.log(processor == address(0) ? "processor: NEW FairPass processor" : "processor: existing");
        if (processor != address(0)) console2.log("  ", processor);
        console2.log("gates to mint  NAND:", q.nand, " LATCH:", q.latch);
        console2.log("TapeOut fees   OKB (wei):", q.okb);
        console2.log("TapeOut fees   BEM (1e-8):", q.bem);
        require(operator.balance >= q.okb + 0.01 ether, "operator needs the OKB fees + 0.01 OKB for gas");
        if (q.bem > 0) {
            uint256 bemBal = IERC20Approve(ITapeOutFactoryAdmin(FACTORY).bem()).balanceOf(operator);
            require(bemBal >= q.bem, "operator needs BEM for a new processor (or set PROCESSOR)");
        }

        vm.startBroadcast(key);
        Deployment memory d = _deployAll(operator, treasury, processor);
        vm.stopBroadcast();

        string memory o = "deployment";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeUint(o, "block", block.number);
        vm.serializeAddress(o, "factory", FACTORY);
        vm.serializeAddress(o, "processor", d.circuits);
        vm.serializeAddress(o, "transistors", d.transistors);
        vm.serializeUint(o, "saleChip", d.saleId);
        vm.serializeUint(o, "resaleChip", d.resaleId);
        vm.serializeUint(o, "escrowChip", d.escrowId);
        vm.serializeUint(o, "doorChip", d.doorId);
        vm.serializeAddress(o, "ticketArt", d.art);
        vm.serializeAddress(o, "tickets", d.tickets);
        vm.serializeAddress(o, "treasury", treasury);
        vm.serializeAddress(o, "USDT0", USDT0);
        vm.serializeAddress(o, "USDG", USDG);
        vm.serializeAddress(o, "USDC", USDC);
        string memory json = vm.serializeAddress(o, "fairpass", d.fairpass);
        string memory name = vm.envOr("DEPLOYMENT_OUT", string.concat(vm.toString(block.chainid), ".json"));
        vm.writeJson(json, string.concat(vm.projectRoot(), "/deployments/", name));

        console2.log("FairPass:", d.fairpass);
        console2.log("Tickets: ", d.tickets);
        console2.log("chips (sale, resale, escrow):", d.saleId, d.resaleId, d.escrowId);
        console2.log("door chip:", d.doorId);
    }
}
