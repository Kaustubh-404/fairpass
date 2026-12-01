// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {RuleChips} from "../src/RuleChips.sol";
import {MockTapeOut} from "./mocks/MockTapeOut.sol";

/// @dev Exposes RuleChips' internal packers so they can be compared with the TypeScript layout.
contract RuleChipsHarness is RuleChips {
    constructor(address t, ChipRef memory a, ChipRef memory b, ChipRef memory c, ChipRef memory d)
        RuleChips(t, t, a, b, c, d)
    {}

    function sale(SaleIn memory x) external pure returns (bytes memory) {
        return packSale(x);
    }

    function resale(ResaleIn memory x) external pure returns (bytes memory) {
        return packResale(x);
    }

    function escrow(EscrowIn memory x) external pure returns (bytes memory) {
        return packEscrow(x);
    }

    function door(DoorIn memory x) external pure returns (bytes memory) {
        return packDoor(x);
    }
}

/// @notice Cross-checks three independent implementations against each other:
///         TS simulator outputs (in the vector files) == Solidity TAP-02 evaluator outputs, and
///         TS input packing == Solidity input packing.
contract ChipsTest is Test {
    MockTapeOut tape;
    RuleChipsHarness h;
    mapping(string => uint256) ids;

    function setUp() public {
        tape = new MockTapeOut();
        string[4] memory keys = ["sale", "resale", "escrow", "door"];
        RuleChips.ChipRef[4] memory refs;
        for (uint256 i; i < 4; ++i) {
            string memory json = vm.readFile(string.concat("../circuits/out/", keys[i], ".json"));
            bytes memory nl = vm.parseJsonBytes(json, ".netlist");
            uint256 id = tape.tapeout(nl, uint32(vm.parseJsonUint(json, ".nIn")), uint32(vm.parseJsonUint(json, ".nOut")));
            ids[keys[i]] = id;
            refs[i] = RuleChips.ChipRef(id, keccak256(nl));
        }
        h = new RuleChipsHarness(address(tape), refs[0], refs[1], refs[2], refs[3]);
    }

    function _vectors(string memory key) internal view returns (string memory json, uint256 n) {
        json = vm.readFile(string.concat("../circuits/out/vectors/", key, ".json"));
        n = 48;
    }

    function _at(string memory, uint256 i, string memory field) internal pure returns (string memory) {
        return string.concat(".vectors[", vm.toString(i), "].", field);
    }

    function test_evaluatorMatchesTypeScript() public view {
        string[4] memory keys = ["sale", "resale", "escrow", "door"];
        for (uint256 k; k < 4; ++k) {
            (string memory json, uint256 n) = _vectors(keys[k]);
            for (uint256 i; i < n; ++i) {
                bytes memory inputs = vm.parseJsonBytes(json, _at(json, i, "inputs"));
                bytes memory want = vm.parseJsonBytes(json, _at(json, i, "outputs"));
                if (k == 3) {
                    bytes memory state = vm.parseJsonBytes(json, _at(json, i, "state"));
                    (bytes memory ns, bytes memory out) = tape.step(ids[keys[k]], state, inputs);
                    assertEq(out, want, string.concat(keys[k], " out #", vm.toString(i)));
                    assertEq(ns, vm.parseJsonBytes(json, _at(json, i, "newState")), "door state");
                } else {
                    assertEq(tape.eval(ids[keys[k]], inputs), want, string.concat(keys[k], " #", vm.toString(i)));
                }
            }
        }
    }

    function test_packingMatchesTypeScript() public view {
        (string memory json, uint256 n) = _vectors("sale");
        for (uint256 i; i < n; ++i) {
            uint256[] memory v = vm.parseJsonUintArray(json, _at(json, i, "values"));
            bytes memory got = h.sale(
                RuleChips.SaleIn(
                    uint32(v[0]), uint32(v[1]), uint32(v[2]), uint32(v[3]), uint32(v[4]),
                    uint8(v[5]), uint8(v[6]), uint8(v[7]), v[8] == 1
                )
            );
            assertEq(got, vm.parseJsonBytes(json, _at(json, i, "inputs")), "sale pack");
        }
        (json, n) = _vectors("resale");
        for (uint256 i; i < n; ++i) {
            uint256[] memory v = vm.parseJsonUintArray(json, _at(json, i, "values"));
            bytes memory got = h.resale(
                RuleChips.ResaleIn(
                    uint32(v[0]), uint32(v[1]), uint8(v[2]), v[3] == 1, v[4] == 1,
                    uint32(v[5]), uint32(v[6]), v[7] == 1, v[8] == 1
                )
            );
            assertEq(got, vm.parseJsonBytes(json, _at(json, i, "inputs")), "resale pack");
        }
        (json, n) = _vectors("escrow");
        for (uint256 i; i < n; ++i) {
            uint256[] memory v = vm.parseJsonUintArray(json, _at(json, i, "values"));
            bytes memory got = h.escrow(
                RuleChips.EscrowIn(
                    uint32(v[0]), uint32(v[1]), uint24(v[2]), uint32(v[3]), uint32(v[4]), uint8(v[5]),
                    v[6] == 1, uint16(v[7]), uint16(v[8]), uint32(v[9]), uint32(v[10]), v[11] == 1
                )
            );
            assertEq(got, vm.parseJsonBytes(json, _at(json, i, "inputs")), "escrow pack");
        }
        (json, n) = _vectors("door");
        for (uint256 i; i < n; ++i) {
            uint256[] memory v = vm.parseJsonUintArray(json, _at(json, i, "values"));
            bytes memory got =
                h.door(RuleChips.DoorIn(v[0] == 1, uint32(v[1]), uint32(v[2]), uint32(v[3]), v[4] == 1));
            assertEq(got, vm.parseJsonBytes(json, _at(json, i, "inputs")), "door pack");
        }
    }

    function test_rejectsTamperedOrMismatchedChips() public {
        string memory json = vm.readFile("../circuits/out/sale.json");
        bytes memory nl = vm.parseJsonBytes(json, ".netlist");
        RuleChips.ChipRef memory good = RuleChips.ChipRef(ids["sale"], keccak256(nl));
        RuleChips.ChipRef memory r = RuleChips.ChipRef(ids["resale"], keccak256(tape.netlist(ids["resale"])));
        RuleChips.ChipRef memory e = RuleChips.ChipRef(ids["escrow"], keccak256(tape.netlist(ids["escrow"])));
        RuleChips.ChipRef memory d = RuleChips.ChipRef(ids["door"], keccak256(tape.netlist(ids["door"])));

        // Wrong fingerprint.
        RuleChips.ChipRef memory bad = RuleChips.ChipRef(ids["sale"], bytes32(uint256(1)));
        vm.expectRevert(abi.encodeWithSelector(RuleChips.ChipTampered.selector, uint8(0)));
        new RuleChipsHarness(address(tape), bad, r, e, d);

        // Wrong interface (resale chip pinned as the sale chip).
        vm.expectRevert(abi.encodeWithSelector(RuleChips.ChipMismatch.selector, uint8(0)));
        new RuleChipsHarness(address(tape), r, r, e, d);

        new RuleChipsHarness(address(tape), good, r, e, d);
    }
}
