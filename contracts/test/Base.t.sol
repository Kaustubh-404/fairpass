// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {PASS_TYPEHASH} from "./TypeHashes.sol";
import {Test} from "forge-std/Test.sol";
import {FairPass} from "../src/FairPass.sol";
import {FairPassTickets} from "../src/FairPassTickets.sol";
import {RuleChips} from "../src/RuleChips.sol";
import {TicketArt} from "../src/TicketArt.sol";
import {ITicketArt} from "../src/interfaces/ITicketArt.sol";
import {MockTapeOut} from "./mocks/MockTapeOut.sol";
import {MockStable} from "./mocks/MockStable.sol";

abstract contract Base is Test {
    MockTapeOut internal tape;
    MockStable internal usd;
    FairPass internal fp;
    FairPassTickets internal tix;

    address internal treasury = makeAddr("treasury");
    uint256 internal orgPk = 0xA11CE;
    address internal organizer = vm.addr(orgPk);
    uint256 internal alicePk = 0xA1;
    address internal alice = vm.addr(alicePk);
    uint256 internal bobPk = 0xB0B;
    address internal bob = vm.addr(bobPk);
    uint256 internal staffPk = 0x57AF;
    address internal staff = vm.addr(staffPk);
    address internal relayer = makeAddr("relayer");

    uint256 internal constant PRICE = 20e6; // 20.00
    uint32 internal T0;

    struct ChipFile {
        bytes netlist;
        bytes32 netlistHash;
        uint32 nIn;
        uint32 nOut;
    }

    function _chip(string memory key) internal view returns (ChipFile memory c) {
        string memory json = vm.readFile(string.concat("../circuits/out/", key, ".json"));
        c.netlist = vm.parseJsonBytes(json, ".netlist");
        c.netlistHash = vm.parseJsonBytes32(json, ".netlistHash");
        c.nIn = uint32(vm.parseJsonUint(json, ".nIn"));
        c.nOut = uint32(vm.parseJsonUint(json, ".nOut"));
        assertEq(keccak256(c.netlist), c.netlistHash, key);
    }

    function _tapeout(string memory key) internal returns (RuleChips.ChipRef memory ref) {
        ChipFile memory c = _chip(key);
        ref.id = tape.tapeout(c.netlist, c.nIn, c.nOut);
        ref.netlistHash = c.netlistHash;
    }

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        T0 = uint32(block.timestamp);
        tape = new MockTapeOut();
        usd = new MockStable();
        address[] memory tokens = new address[](1);
        tokens[0] = address(usd);
        fp = new FairPass(
            FairPass.Config({
                factory: address(tape),
                circuits: address(tape),
                sale: _tapeout("sale"),
                resale: _tapeout("resale"),
                escrow: _tapeout("escrow"),
                door: _tapeout("door"),
                tokens: tokens,
                treasury: treasury,
                art: ITicketArt(address(new TicketArt()))
            })
        );
        tix = fp.TICKETS();
        usd.mint(alice, 1_000e6);
        usd.mint(bob, 1_000e6);
        vm.prank(alice);
        usd.approve(address(fp), type(uint256).max);
        vm.prank(bob);
        usd.approve(address(fp), type(uint256).max);
    }

    // ------------------------------------------------------------------ events

    function _params() internal view returns (FairPass.EventParams memory p) {
        p.token = address(usd);
        p.price = PRICE;
        p.capacity = 100;
        p.walletLimit = 4;
        p.saleStart = T0;
        p.start = T0 + 3 days;
        p.saleEnd = p.start - 1 hours;
        p.end = p.start + 4 hours;
        p.doorsOpen = p.start - 1 hours;
        p.capCode = 3; // face + 12.5%
        p.giftsAllowed = true;
        p.resaleCutoff = 1 hours;
        p.royaltyBps = 500; // 5%
        p.holdSecs = 24 hours;
        p.attendCode = 2; // 50% must attend for full payout
        p.thresholdDays = 7;
        p.voluntaryDeadline = 0;
        p.selfCheckIn = false;
    }

    function _create(FairPass.EventParams memory p) internal returns (uint256 id) {
        vm.prank(organizer);
        id = fp.createEvent(p, "Builders Night", '{"venue":"Online"}');
        vm.prank(organizer);
        fp.setStaff(id, staff, true);
    }

    function _create() internal returns (uint256) {
        return _create(_params());
    }

    function _buy(address who, uint256 eventId, uint8 qty) internal returns (uint256 first) {
        vm.prank(who);
        first = fp.buy(eventId, qty);
    }

    // ------------------------------------------------------------------ signatures

    function _domain() internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("FairPass"),
                keccak256("1"),
                block.chainid,
                address(fp)
            )
        );
    }

    function _sign(uint256 pk, bytes32 structHash) internal view returns (bytes memory) {
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", _domain(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _pass(uint256 holderPk, uint256 ticketId, uint64 validUntil) internal view returns (bytes memory) {
        return _sign(holderPk, keccak256(abi.encode(PASS_TYPEHASH, ticketId, validUntil)));
    }

    function _auth(uint256 pk, address from, uint256 value, bytes32 nonce)
        internal
        view
        returns (FairPass.Authorization memory a)
    {
        a.validAfter = 0;
        a.validBefore = block.timestamp + 1 hours;
        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01",
                usd.DOMAIN_SEPARATOR(),
                keccak256(
                    abi.encode(
                        usd.RECEIVE_WITH_AUTHORIZATION_TYPEHASH(),
                        from,
                        address(fp),
                        value,
                        a.validAfter,
                        a.validBefore,
                        nonce
                    )
                )
            )
        );
        (a.v, a.r, a.s) = vm.sign(pk, digest);
    }

    function _checkInAt(uint256 ticketId, uint256 holderPk, uint32 when) internal {
        vm.warp(when);
        uint64 until = uint64(when + 10 minutes);
        bytes memory pass = _pass(holderPk, ticketId, until);
        vm.prank(staff);
        fp.checkIn(ticketId, until, pass);
    }

    /// @dev Every escrowed and fee unit must be backed by tokens held by FairPass.
    function _assertSolvent(uint256[] memory eventIds) internal view {
        uint256 owed = fp.feesOwed(address(usd));
        for (uint256 i; i < eventIds.length; ++i) {
            (,, FairPass.Status memory st,,) = fp.getEvent(eventIds[i]);
            owed += st.escrow;
        }
        assertEq(usd.balanceOf(address(fp)), owed, "FairPass balance != escrow + fees");
    }
}
