// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {console2} from "forge-std/console2.sol";
import {Script} from "forge-std/Script.sol";
import {FairPass} from "../src/FairPass.sol";
import {RuleChips} from "../src/RuleChips.sol";
import {TicketArt} from "../src/TicketArt.sol";
import {ITicketArt} from "../src/interfaces/ITicketArt.sol";
import {TestTapeOut} from "../src/testnet/TestTapeOut.sol";
import {TestStable} from "../src/testnet/TestStable.sol";

/// @notice Deploys the full FairPass stack to X Layer testnet (chain 1952), where TapeOut and the
///         mainnet stablecoins do not exist: a TAP-02 stand-in processor (bit-for-bit parity with
///         mainnet TapeOut, see test/Parity.t.sol) and a faucet test dollar with EIP-3009.
///
///   DEPLOYER_KEY=0x… TREASURY=0x… forge script script/DeployTestnet.s.sol --rpc-url xlayer_testnet --broadcast --slow
contract DeployTestnet is Script {
    string internal constant TOKEN_NAME = "FairPass Test Dollar";
    string internal constant TOKEN_SYMBOL = "tUSD";

    function _chip(string memory key) internal view returns (bytes memory nl, bytes32 h, uint32 nIn, uint32 nOut) {
        string memory json = vm.readFile(string.concat(vm.projectRoot(), "/../circuits/out/", key, ".json"));
        nl = vm.parseJsonBytes(json, ".netlist");
        h = vm.parseJsonBytes32(json, ".netlistHash");
        nIn = uint32(vm.parseJsonUint(json, ".nIn"));
        nOut = uint32(vm.parseJsonUint(json, ".nOut"));
        require(keccak256(nl) == h, "chip artifact hash mismatch");
    }

    function run() external {
        uint256 key = vm.envUint("DEPLOYER_KEY");
        address operator = vm.addr(key);
        address treasury = vm.envOr("TREASURY", operator);
        require(block.chainid == 1952 || block.chainid == 31337, "not X Layer testnet");
        console2.log("operator:", operator, "balance (wei):", operator.balance);

        string[4] memory keys = ["sale", "resale", "escrow", "door"];
        RuleChips.ChipRef[4] memory refs;

        vm.startBroadcast(key);
        TestTapeOut tape = new TestTapeOut();
        for (uint256 i; i < 4; ++i) {
            (bytes memory nl, bytes32 h, uint32 nIn, uint32 nOut) = _chip(keys[i]);
            refs[i] = RuleChips.ChipRef(tape.tapeout(nl, nIn, nOut), h);
        }
        TestStable usd = new TestStable(TOKEN_NAME, TOKEN_SYMBOL);
        TicketArt art = new TicketArt();
        address[] memory tokens = new address[](1);
        tokens[0] = address(usd);
        FairPass fp = new FairPass(
            FairPass.Config({
                factory: address(tape),
                circuits: address(tape),
                sale: refs[0],
                resale: refs[1],
                escrow: refs[2],
                door: refs[3],
                tokens: tokens,
                treasury: treasury,
                art: ITicketArt(address(art))
            })
        );
        usd.faucet();
        vm.stopBroadcast();

        string memory o = "deployment";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeUint(o, "block", block.number);
        vm.serializeBool(o, "tapeoutStandIn", true);
        vm.serializeAddress(o, "factory", address(tape));
        vm.serializeAddress(o, "processor", address(tape));
        vm.serializeAddress(o, "transistors", address(0));
        vm.serializeUint(o, "saleChip", refs[0].id);
        vm.serializeUint(o, "resaleChip", refs[1].id);
        vm.serializeUint(o, "escrowChip", refs[2].id);
        vm.serializeUint(o, "doorChip", refs[3].id);
        vm.serializeAddress(o, "ticketArt", address(art));
        vm.serializeAddress(o, "tickets", address(fp.TICKETS()));
        vm.serializeAddress(o, "treasury", treasury);
        vm.serializeAddress(o, "testToken", address(usd));
        vm.serializeString(o, "testTokenName", TOKEN_NAME);
        vm.serializeString(o, "testTokenSymbol", TOKEN_SYMBOL);
        string memory json = vm.serializeAddress(o, "fairpass", address(fp));
        string memory name = vm.envOr("DEPLOYMENT_OUT", string.concat(vm.toString(block.chainid), ".json"));
        vm.writeJson(json, string.concat(vm.projectRoot(), "/deployments/", name));

        console2.log("FairPass:      ", address(fp));
        console2.log("Tickets:       ", address(fp.TICKETS()));
        console2.log("TestTapeOut:   ", address(tape));
        console2.log("tUSD:          ", address(usd));
    }
}
