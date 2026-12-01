// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ITapeOutCircuits, ITapeOutFactory} from "../interfaces/ITapeOut.sol";

/// @title TestTapeOut
/// @notice TESTNET STAND-IN for a TapeOut processor and factory. TapeOut is deployed only on X Layer
///         mainnet, so FairPass's testnet deployment evaluates the same TAP-02 NAND/LATCH netlists
///         with this contract. `test/Parity.t.sol` proves it returns bit-for-bit the same outputs and
///         next states as the real TapeOut processor on every chip and test vector. Mainnet FairPass
///         uses the real TapeOut processor. Circuits are immutable once taped out.
contract TestTapeOut is ITapeOutCircuits, ITapeOutFactory {
    event TapedOut(uint256 indexed circuitId, address indexed author, uint32 gateCount, uint32 nState);

    struct Circ {
        bytes nl;
        uint32 nIn;
        uint32 nOut;
        uint32 nState;
        uint32 gates;
    }

    mapping(uint256 => Circ) internal _c;
    mapping(uint256 => address) public ownerOf;
    uint256 public count;

    function isCPU(address a) external view returns (bool) {
        return a == address(this);
    }

    function tapeout(bytes calldata nl, uint32 nIn, uint32 nOut) external returns (uint256 id) {
        require(nOut > 0, "no outputs");
        (uint32 nState, uint32 gates) = _scan(nl);
        require(gates >= nOut, "too few signals for outputs");
        id = ++count;
        _c[id] = Circ(nl, nIn, nOut, nState, gates);
        ownerOf[id] = msg.sender;
        emit TapedOut(id, msg.sender, gates, nState);
    }

    function netlist(uint256 id) external view returns (bytes memory) {
        require(_c[id].gates > 0, "no circuit");
        return _c[id].nl;
    }

    function circuitInfo(uint256 id) external view returns (uint32, uint32, uint32, uint32) {
        Circ storage c = _c[id];
        require(c.gates > 0, "no circuit");
        return (c.nIn, c.nOut, c.nState, c.gates);
    }

    function eval(uint256 id, bytes calldata inputs) external view returns (bytes memory out) {
        require(_c[id].nState == 0, "has latch: use step");
        (, out) = _run(id, "", inputs);
    }

    function step(uint256 id, bytes calldata state, bytes calldata inputs)
        external
        view
        returns (bytes memory newState, bytes memory outputs)
    {
        return _run(id, state, inputs);
    }

    function _scan(bytes calldata nl) internal pure returns (uint32 nState, uint32 gates) {
        uint256 p;
        while (p < nl.length) {
            uint8 op = uint8(nl[p]);
            if (op == 0) {
                require(p + 7 <= nl.length, "truncated NAND");
                p += 7;
            } else if (op == 1) {
                require(p + 4 <= nl.length, "truncated LATCH");
                p += 4;
                nState++;
            } else {
                revert("unsupported element");
            }
            gates++;
        }
    }

    function _u24(bytes memory b, uint256 p) private pure returns (uint256) {
        return (uint256(uint8(b[p])) << 16) | (uint256(uint8(b[p + 1])) << 8) | uint256(uint8(b[p + 2]));
    }

    function _bit(bytes memory b, uint256 i) private pure returns (uint8) {
        uint256 byteIdx = i >> 3;
        if (byteIdx >= b.length) return 0;
        return (uint8(b[byteIdx]) >> (i & 7)) & 1;
    }

    function _run(uint256 id, bytes memory state, bytes memory inputs)
        internal
        view
        returns (bytes memory ns, bytes memory out)
    {
        Circ storage c = _c[id];
        require(c.gates > 0, "no circuit");
        bytes memory nl = c.nl;
        uint256 base = 2 + uint256(c.nIn);
        uint8[] memory sig = new uint8[](base + c.gates);
        sig[1] = 1;
        for (uint256 i; i < c.nIn; ++i) {
            sig[2 + i] = _bit(inputs, i);
        }
        uint256[] memory latchD = new uint256[](c.nState);
        uint256 li;
        uint256 p;
        uint256 k = base;
        while (p < nl.length) {
            if (uint8(nl[p]) == 0) {
                uint256 a = _u24(nl, p + 1);
                uint256 b = _u24(nl, p + 4);
                require(a < k && b < k, "NAND: future signal");
                sig[k] = (sig[a] & sig[b]) == 1 ? 0 : 1;
                p += 7;
            } else {
                latchD[li] = _u24(nl, p + 1);
                sig[k] = _bit(state, li);
                li++;
                p += 4;
            }
            k++;
        }
        out = new bytes((uint256(c.nOut) + 7) >> 3);
        uint256 first = k - c.nOut;
        for (uint256 j; j < c.nOut; ++j) {
            if (sig[first + j] == 1) out[j >> 3] = bytes1(uint8(out[j >> 3]) | uint8(1 << (j & 7)));
        }
        ns = new bytes((uint256(c.nState) + 7) >> 3);
        for (uint256 j; j < c.nState; ++j) {
            if (sig[latchD[j]] == 1) ns[j >> 3] = bytes1(uint8(ns[j >> 3]) | uint8(1 << (j & 7)));
        }
    }
}
