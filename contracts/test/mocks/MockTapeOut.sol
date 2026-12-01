// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {TestTapeOut} from "../../src/testnet/TestTapeOut.sol";

/// @notice Unit-test processor: the testnet stand-in plus a helper that corrupts a stored netlist.
contract MockTapeOut is TestTapeOut {
    function tamper(uint256 id, bytes calldata nl) external {
        _c[id].nl = nl;
    }
}
