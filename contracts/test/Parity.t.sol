// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {FairPassDeployer} from "../script/FairPassDeployer.sol";
import {TestTapeOut} from "../src/testnet/TestTapeOut.sol";

interface IEval {
    function eval(uint256 id, bytes calldata inputs) external view returns (bytes memory);
    function step(uint256 id, bytes calldata state, bytes calldata inputs) external view returns (bytes memory, bytes memory);
}

/// @notice Proves the testnet stand-in evaluator is bit-for-bit identical to the real TapeOut
///         processor on X Layer mainnet, using every chip and every shared test vector.
///         Run with: FORK=1 forge test --match-contract ParityTest -vv
contract ParityTest is Test, FairPassDeployer {
    function setUp() public {
        if (vm.envOr("FORK", uint256(0)) == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(vm.envOr("FORK_RPC", string("https://rpc.xlayer.tech")));
    }

    function test_standInMatchesRealTapeOut() public {
        address op = makeAddr("op");
        vm.deal(op, 1 ether);
        address shared = 0x39E44DbA62811E87fDe122CA4d6c082568a384D0; // processor #409, OKB fees
        vm.startPrank(op);
        Deployment memory d = _deployAll(op, op, shared);
        vm.stopPrank();
        TestTapeOut standIn = new TestTapeOut();

        string[4] memory keys = ["sale", "resale", "escrow", "door"];
        uint256[4] memory realIds = [d.saleId, d.resaleId, d.escrowId, d.doorId];
        uint256 compared;
        for (uint256 k; k < 4; ++k) {
            Chip memory c = _loadChip(keys[k]);
            uint256 sid = standIn.tapeout(c.netlist, c.nIn, c.nOut);
            string memory json = vm.readFile(string.concat(vm.projectRoot(), "/../circuits/out/vectors/", keys[k], ".json"));
            for (uint256 i; i < 48; ++i) {
                string memory at = string.concat(".vectors[", vm.toString(i), "]");
                bytes memory inputs = vm.parseJsonBytes(json, string.concat(at, ".inputs"));
                if (k == 3) {
                    bytes memory state = vm.parseJsonBytes(json, string.concat(at, ".state"));
                    (bytes memory rs, bytes memory ro) = IEval(d.circuits).step(realIds[k], state, inputs);
                    (bytes memory ss, bytes memory so) = standIn.step(sid, state, inputs);
                    assertEq(ro, so, "door outputs");
                    assertEq(rs, ss, "door state");
                    assertEq(ro, vm.parseJsonBytes(json, string.concat(at, ".outputs")), "door vs TS");
                } else {
                    bytes memory real = IEval(d.circuits).eval(realIds[k], inputs);
                    assertEq(real, standIn.eval(sid, inputs), string.concat(keys[k], " real vs stand-in"));
                    assertEq(real, vm.parseJsonBytes(json, string.concat(at, ".outputs")), string.concat(keys[k], " real vs TS"));
                }
                compared++;
            }
        }
        assertEq(compared, 192);
    }
}
