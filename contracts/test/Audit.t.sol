// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {CLAIM_TYPEHASH, PASS_TYPEHASH} from "./TypeHashes.sol";
import {Test, console2} from "forge-std/Test.sol";
import {Base} from "./Base.t.sol";
import {FairPass} from "../src/FairPass.sol";
import {RuleChips} from "../src/RuleChips.sol";
import {TicketArt} from "../src/TicketArt.sol";
import {ITicketArt} from "../src/interfaces/ITicketArt.sol";
import {MockStable} from "./mocks/MockStable.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

/// @dev A 6-decimal stablecoin whose issuer can freeze addresses, like USDT0 / USDC.
contract FreezableStable is MockStable {
    mapping(address => bool) public frozen;

    function freeze(address who) external {
        frozen[who] = true;
    }

    function _update(address from, address to, uint256 value) internal override {
        require(!frozen[from] && !frozen[to], "frozen");
        super._update(from, to, value);
    }
}

/// @dev A transferable "ticket vault": holds FairPass tickets, signs for them via ERC-1271 on
///      behalf of whoever currently owns the vault, and sells its own ownership atomically.
contract TicketVault {
    address public owner;
    uint256 public ask;

    constructor(address o) {
        owner = o;
    }

    function execute(address target, bytes calldata data) external returns (bytes memory r) {
        require(msg.sender == owner, "owner");
        bool ok;
        (ok, r) = target.call(data);
        require(ok, "call failed");
    }

    function setAsk(uint256 a) external {
        require(msg.sender == owner, "owner");
        ask = a;
    }

    /// Trustless sale of the vault (and every ticket inside it) at any price.
    function buyVault(MockStable token, uint256 price) external {
        require(ask != 0 && price == ask, "price");
        token.transferFrom(msg.sender, owner, price);
        owner = msg.sender;
        ask = 0;
    }

    function isValidSignature(bytes32 hash, bytes calldata sig) external view returns (bytes4) {
        return ECDSA.recover(hash, sig) == owner ? bytes4(0x1626ba7e) : bytes4(0xffffffff);
    }
}

/// @notice Security review. `test_fixed_*` are regressions for fixed findings (they pass when the
///         attack is blocked). F3 and F6 document accepted limitations (they pass when the
///         weakness is present): see docs/SECURITY.md.
contract AuditTest is Base {
    // ------------------------------------------------------------------ helpers

    function _status(uint256 id) internal view returns (FairPass.Status memory st) {
        (,, st,,) = fp.getEvent(id);
    }

    function _sched(uint256 id) internal view returns (FairPass.Schedule memory s) {
        (, s,,,) = fp.getEvent(id);
    }

    function _fund(address who, uint256 amount) internal {
        usd.mint(who, amount);
        vm.prank(who);
        usd.approve(address(fp), type(uint256).max);
    }

    // ================================================================== F1: bearer door pass

    /// FIXED (F1): a door pass made days before the event is rejected; passes live <= 15 minutes,
    /// so a pass a staff device saw earlier cannot be replayed to burn an absent holder's ticket.
    function test_fixed_F1_longLivedPassRejected() public {
        uint256 id = _create();
        uint256 a = _buy(alice, id, 1);
        FairPass.Schedule memory s = _sched(id);
        bytes memory oldPass = _pass(alicePk, a, s.end); // signed 3 days early
        vm.warp(s.doorsOpen);
        vm.prank(staff);
        vm.expectRevert(FairPass.Expired.selector);
        fp.checkIn(a, s.end, oldPass);
        // A pass made at the door works.
        uint64 until = uint64(block.timestamp + 10 minutes);
        vm.prank(staff);
        fp.checkIn(a, until, _pass(alicePk, a, until));
    }

    /// FIXED (F1): on self-check-in events a leaked, long-lived pass no longer works.
    function test_fixed_F1_selfCheckInLeakedPassRejected() public {
        FairPass.EventParams memory p = _params();
        p.selfCheckIn = true;
        uint256 id = _create(p);
        uint256 a = _buy(alice, id, 1);
        bytes memory passA = _pass(alicePk, a, p.end);
        vm.warp(p.doorsOpen);
        vm.prank(makeAddr("stranger"));
        vm.expectRevert(FairPass.Expired.selector);
        fp.checkIn(a, p.end, passA);
    }

    // ================================================================== F2: postpone moves dates earlier

    /// FIXED (F2): postponing can never move the end (payout hold) or the doors earlier.
    function test_fixed_F2_postponeCannotMoveEndOrDoorsEarlier() public {
        FairPass.EventParams memory p = _params();
        p.end = p.start + 30 days;
        uint256 id = _create(p);
        uint32 newStart = p.start + 1;
        vm.prank(organizer);
        vm.expectRevert(abi.encodeWithSelector(FairPass.BadParams.selector, uint8(10)));
        fp.postpone(id, newStart, newStart + 1, newStart - 1 days, p.saleEnd);
        vm.prank(organizer);
        vm.expectRevert(abi.encodeWithSelector(FairPass.BadParams.selector, uint8(10)));
        fp.postpone(id, newStart, p.end + 1, p.doorsOpen - 1, p.saleEnd);
        vm.prank(organizer); // a real postponement (everything later) is fine
        fp.postpone(id, newStart + 1 days, p.end + 1 days, p.doorsOpen + 1 days, p.saleEnd);
    }

    // ================================================================== F3: attendance floor manipulation

    /// Organizer defeats the attendance floor for a no-show event by buying and checking in its
    /// own tickets. Cost: 1% platform fee on the self-bought tickets.
    function test_F3a_organizerSybilMeetsAttendanceFloor() public {
        uint256 id = _create(); // 50% floor, walletLimit 4
        // 8 real buyers, none of whom will be admitted (event is a no-show).
        for (uint256 i; i < 8; ++i) {
            address u = address(uint160(0x1000 + i));
            _fund(u, PRICE);
            _buy(u, id, 1);
        }
        // Organizer-controlled wallets buy 8 tickets and check them in at doorsOpen.
        uint256 spent;
        for (uint256 w; w < 2; ++w) {
            uint256 pk = 0xD00D + w;
            address sock = vm.addr(pk);
            _fund(sock, 4 * PRICE);
            uint256 first = _buy(sock, id, 4);
            spent += 4 * PRICE;
            for (uint256 k; k < 4; ++k) {
                _checkInAt(first + k, pk, _sched(id).doorsOpen);
            }
        }
        FairPass.Schedule memory s = _sched(id);
        vm.warp(s.end + 24 hours);
        (bool release,) = fp.previewPayout(id);
        assertTrue(release);
        fp.releasePayout(id, address(0));
        uint256 got = usd.balanceOf(organizer);
        // Organizer recovers its own spend and takes all 8 real buyers' money minus 1% fee.
        assertEq(got, 16 * PRICE - (16 * PRICE) / 100);
        assertEq(got - spent, 8 * PRICE - (16 * PRICE) / 100);
        // None of the real buyers can refund.
        assertFalse(fp.previewRefund(1));
    }

    /// A griefer buys tickets, never attends, pushes attendance below the floor, then gets a
    /// full refund: free (capital lock only) and the organizer loses the no-shows' revenue.
    function test_F3b_grieferFlipsFullPayoutToPartialForFree() public {
        uint256 id = _create(); // 50% floor
        // 4 real buyers, 3 attend (75% >= 50%: organizer would get everything).
        uint256[4] memory pks = [uint256(0xE1), 0xE2, 0xE3, 0xE4];
        uint256[4] memory tk;
        for (uint256 i; i < 4; ++i) {
            address u = vm.addr(pks[i]);
            _fund(u, PRICE);
            tk[i] = _buy(u, id, 1);
        }
        address griefer = makeAddr("griefer");
        _fund(griefer, 4 * PRICE);
        uint256 before = usd.balanceOf(griefer);
        uint256 g = _buy(griefer, id, 4);

        FairPass.Schedule memory s = _sched(id);
        for (uint256 i; i < 3; ++i) {
            _checkInAt(tk[i], pks[i], s.doorsOpen);
        }
        vm.warp(s.end + 24 hours);
        (bool release, bool partialPay) = fp.previewPayout(id);
        assertFalse(release, "3 of 8 < 50%");
        assertTrue(partialPay);
        fp.releasePayout(id, address(0));
        for (uint256 k; k < 4; ++k) {
            vm.prank(griefer);
            fp.refund(g + k);
        }
        assertEq(usd.balanceOf(griefer), before, "griefer paid nothing");
        assertEq(usd.balanceOf(organizer), 3 * PRICE - (3 * PRICE) / 100, "organizer lost the no-show ticket");
        vm.prank(vm.addr(pks[3]));
        fp.refund(tk[3]); // real no-show refunded too
    }

    /// floor(sold * share): small events have no attendance protection at all.
    function test_F3c_attendanceFloorRoundsToZeroForSmallEvents() public {
        FairPass.EventParams memory p = _params();
        p.attendCode = 5; // 6.25%
        p.walletLimit = 0;
        uint256 id = _create(p);
        _fund(alice, 15 * PRICE);
        _buy(alice, id, 15);
        vm.warp(p.end + p.holdSecs);
        (bool release,) = fp.previewPayout(id); // nobody attended
        assertTrue(release);
    }

    // ================================================================== F4: thresholdDays unbounded + uint32 time

    /// FIXED (F4): the postponement threshold is capped and no time can approach 2^32.
    function test_fixed_F4_thresholdCappedAndTimesBounded() public {
        FairPass.EventParams memory p = _params();
        p.thresholdDays = type(uint16).max;
        vm.prank(organizer);
        vm.expectRevert(abi.encodeWithSelector(FairPass.BadParams.selector, uint8(25)));
        fp.createEvent(p, "x", "");
        p = _params();
        uint256 id = _create(p);
        uint32 newEnd = type(uint32).max - 1 hours;
        uint32 newStart = newEnd - 1 days;
        vm.prank(organizer);
        vm.expectRevert(abi.encodeWithSelector(FairPass.BadParams.selector, uint8(10)));
        fp.postpone(id, newStart, newEnd, newStart - 1 hours, p.saleEnd);
    }

    // ================================================================== F5: frozen organizer

    /// USDT0/USDC can freeze addresses. If the organizer is frozen after an attended event, the
    /// full payout reverts forever, unused tickets cannot be refunded (attendance met) and there
    /// is no way to redirect the payout: escrow is stranded unless the organizer cancels.
    function test_fixed_F5_frozenOrganizerCanRedirectPayout() public {
        FreezableStable fz = new FreezableStable();
        address[] memory tokens = new address[](1);
        tokens[0] = address(fz);
        FairPass fp2 = new FairPass(
            FairPass.Config({
                factory: address(tape),
                circuits: address(tape),
                sale: RuleChips.ChipRef(fp.SALE_CHIP_ID(), fp.SALE_CHIP_HASH()),
                resale: RuleChips.ChipRef(fp.RESALE_CHIP_ID(), fp.RESALE_CHIP_HASH()),
                escrow: RuleChips.ChipRef(fp.ESCROW_CHIP_ID(), fp.ESCROW_CHIP_HASH()),
                door: RuleChips.ChipRef(fp.DOOR_CHIP_ID(), fp.DOOR_CHIP_HASH()),
                tokens: tokens,
                treasury: treasury,
                art: ITicketArt(address(new TicketArt()))
            })
        );
        FairPass.EventParams memory p = _params();
        p.token = address(fz);
        p.attendCode = 0;
        vm.prank(organizer);
        uint256 id = fp2.createEvent(p, "x", "");
        fz.mint(alice, 2 * PRICE);
        vm.startPrank(alice);
        fz.approve(address(fp2), type(uint256).max);
        uint256 t = fp2.buy(id, 2);
        vm.stopPrank();

        fz.freeze(organizer);
        vm.warp(p.end + p.holdSecs + 365 days);
        vm.expectRevert(bytes("frozen"));
        fp2.releasePayout(id, address(0));
        assertFalse(fp2.previewRefund(t));
        // FIXED (F5): only the organizer may redirect the payout to a fresh address.
        address fresh = makeAddr("fresh");
        vm.prank(bob);
        vm.expectRevert(bytes("frozen"));
        fp2.releasePayout(id, fresh);
        vm.prank(organizer);
        fp2.releasePayout(id, fresh);
        assertEq(fz.balanceOf(fresh), 2 * PRICE - (2 * PRICE) / 100);
    }

    // ================================================================== F6: relayer gas griefing (on-chain part)

    /// The relayer estimates gas OUTSIDE its serial queue and sends later. A buyer who empties
    /// their balance (or cancels the EIP-3009 auth) in between makes the relayed tx revert in
    /// `_pull`, i.e. after the expensive chip evaluation and 20 mints. Shows the gas burned by
    /// such a late revert, which the relayer pays.
    function test_F6_lateRevertInBuyWithAuthorization_burnsRelayerGas() public {
        uint256 id = _create(_freeWalletParams());
        bytes32 salt = keccak256("grief");
        uint256 cost = 20 * PRICE;
        _fund(alice, cost);
        FairPass.Authorization memory a = _auth(alicePk, alice, cost, fp.buyNonce(id, 20, alice, salt));
        bytes memory call = abi.encodeCall(FairPass.buyWithAuthorization, (id, 20, alice, salt, a));

        // 1) relayer's eth_estimateGas succeeds
        uint256 snap = vm.snapshotState();
        vm.prank(relayer);
        (bool ok,) = address(fp).call(call);
        assertTrue(ok);
        vm.revertToState(snap);

        // 2) attacker moves the funds away before the relayer's tx lands
        uint256 bal = usd.balanceOf(alice);
        vm.prank(alice);
        usd.transfer(bob, bal);

        // 3) relayer's tx reverts at the very end
        uint256 g = gasleft();
        vm.prank(relayer);
        (ok,) = address(fp).call(call);
        uint256 burned = g - gasleft();
        assertFalse(ok);
        console2.log("gas burned by reverted relayed buy (mock TapeOut):", burned);
        assertGt(burned, 1_000_000);
    }

    /// Free-event claims are sponsored for any fresh, unfunded key: an attacker creates one free
    /// event and has the relayer mint up to 20 tickets per request for unlimited throwaway buyers.
    function test_F6_freeClaimFromFreshKey_costsAttackerNothing() public {
        FairPass.EventParams memory p = _freeWalletParams();
        p.token = address(0);
        p.price = 0;
        p.royaltyBps = 0;
        p.capacity = 1_000_000;
        uint256 id = _create(p);
        uint256 total;
        for (uint256 i; i < 3; ++i) {
            uint256 pk = uint256(keccak256(abi.encode("throwaway", i)));
            address buyer = vm.addr(pk);
            assertEq(buyer.balance, 0);
            uint64 deadline = uint64(block.timestamp + 1 hours);
            bytes memory sig =
                _sign(pk, keccak256(abi.encode(CLAIM_TYPEHASH, id, uint8(20), buyer, uint256(0), deadline)));
            uint256 g = gasleft();
            vm.prank(relayer);
            fp.claimBySig(id, 20, buyer, deadline, sig);
            total += g - gasleft();
        }
        console2.log("avg gas per sponsored 20-ticket claim (mock TapeOut):", total / 3);
    }

    function _freeWalletParams() internal view returns (FairPass.EventParams memory p) {
        p = _params();
        p.walletLimit = 0;
        p.capacity = 1_000;
    }

    // ================================================================== F7: resale cap bypass via ERC-1271 vaults

    /// FIXED (F7): a ticket held by a contract "vault" can never enter (door passes need the
    /// holder's own ECDSA key), so selling vault ownership cannot dodge the resale cap.
    function test_fixed_F7_vaultHeldTicketCannotEnter() public {
        FairPass.EventParams memory p = _params();
        p.capCode = 1;
        p.giftsAllowed = false;
        uint256 id = _create(p);
        TicketVault vault = new TicketVault(alice);
        vm.prank(alice);
        usd.transfer(address(vault), PRICE);
        vm.startPrank(alice);
        vault.execute(address(usd), abi.encodeCall(usd.approve, (address(fp), PRICE)));
        bytes memory r = vault.execute(address(fp), abi.encodeCall(FairPass.buy, (id, uint8(1))));
        uint256 t = abi.decode(r, (uint256));
        vault.setAsk(3 * PRICE);
        vm.stopPrank();
        vm.prank(bob);
        usd.approve(address(vault), 3 * PRICE);
        vm.prank(bob);
        vault.buyVault(usd, 3 * PRICE);
        vm.warp(p.doorsOpen);
        uint64 until = uint64(block.timestamp + 10 minutes);
        bytes memory pass = _pass(bobPk, t, until);
        vm.prank(staff);
        vm.expectRevert(FairPass.BadSignature.selector);
        fp.checkIn(t, until, pass);
    }

    // ================================================================== guarantees that hold (regression checks)

    /// A used ticket cannot be refunded unless cancelled, so usedValue <= escrow at payout and the
    /// balance invariant holds across resale, check-in, partial payout and refunds.
    function test_holds_solvencyAcrossLifecycle() public {
        uint256 id = _create();
        uint256 a = _buy(alice, id, 2);
        uint256 b = _buy(bob, id, 2);
        vm.prank(alice);
        fp.list(a, 22.5e6);
        vm.prank(bob);
        fp.buyResale(a, 22.5e6);
        vm.prank(bob);
        fp.list(a, 21e6);
        vm.prank(alice);
        fp.buyResale(a, 21e6);
        _checkInAt(a, alicePk, _sched(id).doorsOpen);
        vm.warp(_sched(id).end + 24 hours);
        fp.releasePayout(id, address(0)); // 1 of 4 < 50%: partial
        vm.prank(alice);
        fp.refund(a + 1);
        for (uint256 k; k < 2; ++k) {
            vm.prank(bob);
            fp.refund(b + k);
        }
        uint256[] memory ev = new uint256[](1);
        ev[0] = id;
        _assertSolvent(ev);
        assertEq(_status(id).escrow, 0);
    }
}

interface IEIP3009Token {
    function DOMAIN_SEPARATOR() external view returns (bytes32);
    function balanceOf(address) external view returns (uint256);
}

/// @notice Fork check that every accepted mainnet token enforces EIP-3009's `to == msg.sender`
///         for receiveWithAuthorization. If one did not, anyone holding a buyer's signed auth
///         could push the money into FairPass with no tickets and no escrow entry (stranded).
///         Run with: FORK=1 forge test --match-contract AuditFork -vv
contract AuditForkTokensTest is Test {
    address constant USDT0 = 0x779Ded0c9e1022225f8E0630b35a9b54bE713736;
    address constant USDG = 0x4ae46a509F6b1D9056937BA4500cb143933D2dc8;
    address constant USDC = 0x74b7F16337b8972027F6196A17a631aC6dE26d22;
    bytes32 constant RWA_TYPEHASH = keccak256(
        "ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)"
    );

    function setUp() public {
        if (vm.envOr("FORK", uint256(0)) == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(vm.envOr("FORK_RPC", string("https://rpc.xlayer.tech")));
    }

    function _check(address token) internal {
        uint256 pk = 0xBEEF01;
        address from = vm.addr(pk);
        address payee = makeAddr("fairpass-like payee");
        deal(token, from, 10e6);
        assertEq(IEIP3009Token(token).balanceOf(from), 10e6, "deal");
        bytes32 nonce = keccak256("n");
        uint256 vb = block.timestamp + 1 hours;
        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01",
                IEIP3009Token(token).DOMAIN_SEPARATOR(),
                keccak256(abi.encode(RWA_TYPEHASH, from, payee, uint256(1e6), uint256(0), vb, nonce))
            )
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        bytes memory data = abi.encodeWithSignature(
            "receiveWithAuthorization(address,address,uint256,uint256,uint256,bytes32,uint8,bytes32,bytes32)",
            from,
            payee,
            uint256(1e6),
            uint256(0),
            vb,
            nonce,
            v,
            r,
            s
        );
        vm.prank(makeAddr("third party"));
        (bool ok,) = token.call(data);
        assertFalse(ok, "third party could execute receiveWithAuthorization");
        vm.prank(payee);
        (ok,) = token.call(data);
        assertTrue(ok, "payee could not execute its own authorization");
    }

    function test_fork_USDT0_enforcesPayee() public {
        _check(USDT0);
    }

    function test_fork_USDG_enforcesPayee() public {
        _check(USDG);
    }

    function test_fork_USDC_enforcesPayee() public {
        _check(USDC);
    }
}

/// @notice Random sequences of every state-changing action on one paid event; checks the escrow
///         accounting invariants after each step.
contract AuditHandler is Test {
    FairPass internal fp;
    MockStable internal usd;
    uint256 internal eventId;
    address internal organizer;
    uint256[3] internal pks = [uint256(0xA1), 0xB0B, 0xC4C];
    address internal staff;
    uint256 internal staffPk = 0x57AF;

    constructor(FairPass fp_, MockStable usd_, uint256 eventId_, address organizer_) {
        fp = fp_;
        usd = usd_;
        eventId = eventId_;
        organizer = organizer_;
        staff = vm.addr(staffPk);
    }

    function _actor(uint256 seed) internal view returns (address, uint256) {
        uint256 pk = pks[seed % 3];
        return (vm.addr(pk), pk);
    }

    function _ticket(uint256 seed) internal view returns (uint256 id, address holder, bool ok) {
        uint256 n = fp.ticketCount();
        if (n == 0) return (0, address(0), false);
        id = 1 + (seed % n);
        try fp.TICKETS().ownerOf(id) returns (address h) {
            return (id, h, true);
        } catch {
            return (id, address(0), false);
        }
    }

    function buy(uint256 who, uint8 qty) external {
        (address a,) = _actor(who);
        qty = uint8(bound(qty, 1, 3));
        vm.prank(a);
        try fp.buy(eventId, qty) {} catch {}
    }

    function list(uint256 seed, uint256 cents) external {
        (uint256 id, address h, bool ok) = _ticket(seed);
        if (!ok) return;
        vm.prank(h);
        try fp.list(id, bound(cents, 1, 2300) * 1e4) {} catch {}
    }

    function buyResale(uint256 seed, uint256 who) external {
        (uint256 id,, bool ok) = _ticket(seed);
        if (!ok) return;
        (, uint96 price) = fp.listingOf(id);
        (address a,) = _actor(who);
        vm.prank(a);
        try fp.buyResale(id, price) {
            okResale++;
        } catch {}
    }

    function gift(uint256 seed, uint256 to) external {
        (uint256 id, address h, bool ok) = _ticket(seed);
        if (!ok) return;
        (address b,) = _actor(to);
        vm.prank(h);
        try fp.gift(id, b) {} catch {}
    }

    function checkIn(uint256 seed) external {
        (uint256 id, address h, bool ok) = _ticket(seed);
        if (!ok) return;
        uint256 pk;
        for (uint256 i; i < 3; ++i) {
            if (vm.addr(pks[i]) == h) pk = pks[i];
        }
        uint64 until = uint64(block.timestamp + 1 hours);
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("FairPass"),
                keccak256("1"),
                block.chainid,
                address(fp)
            )
        );
        bytes32 digest =
            keccak256(abi.encodePacked("\x19\x01", domain, keccak256(abi.encode(PASS_TYPEHASH, id, until))));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        vm.prank(staff);
        try fp.checkIn(id, until, abi.encodePacked(r, s, v)) {
            okCheckIn++;
        } catch {}
    }

    function refund(uint256 seed) external {
        (uint256 id, address h, bool ok) = _ticket(seed);
        if (!ok) return;
        vm.prank(h);
        try fp.refund(id) {
            okRefund++;
        } catch {}
    }

    function cancel(uint256 coin) external {
        if (coin % 8 != 0) return;
        vm.prank(organizer);
        try fp.cancel(eventId) {} catch {}
    }

    function postpone(uint32 days_) external {
        (, FairPass.Schedule memory s,,,) = fp.getEvent(eventId);
        uint32 ns = s.start + uint32(bound(days_, 1, 10)) * 1 days;
        vm.prank(organizer);
        try fp.postpone(eventId, ns, ns + 4 hours, ns - 1 hours, s.saleEnd) {} catch {}
    }

    uint256 public okPayout;
    uint256 public okRefund;
    uint256 public okResale;
    uint256 public okCheckIn;

    function payout() external {
        try fp.releasePayout(eventId, address(0)) {
            okPayout++;
        } catch {}
    }

    function withdraw() external {
        try fp.withdrawFees(address(usd)) {} catch {}
    }

    function warp(uint256 secs, uint8 phase) external {
        (, FairPass.Schedule memory s,,,) = fp.getEvent(eventId);
        uint256 target;
        phase = phase % 4;
        if (phase == 0) target = block.timestamp + bound(secs, 0, 12 hours);
        else if (phase == 1) target = s.doorsOpen + bound(secs, 0, 2 hours);
        else if (phase == 2) target = s.end + 1 days + bound(secs, 0, 2 hours); // hold = 24h
        else target = s.start - bound(secs, 1, 2 hours);
        if (target > block.timestamp) vm.warp(target);
    }
}

contract AuditInvariantTest is Base {
    AuditHandler internal h;
    uint256 internal id;

    function setUp() public override {
        super.setUp();
        FairPass.EventParams memory p = _params();
        p.voluntaryDeadline = T0 + 1 days;
        id = _create(p);
        usd.mint(vm.addr(0xC4C), 1_000e6);
        vm.prank(vm.addr(0xC4C));
        usd.approve(address(fp), type(uint256).max);
        h = new AuditHandler(fp, usd, id, organizer);
        targetContract(address(h));
    }

    /// forge-config: default.invariant.runs = 128
    /// forge-config: default.invariant.depth = 60
    function invariant_balanceEqualsEscrowPlusFees() public view {
        uint256[] memory ev = new uint256[](1);
        ev[0] = id;
        _assertSolvent(ev);
    }

    /// forge-config: default.invariant.runs = 128
    /// forge-config: default.invariant.depth = 60
    function invariant_escrowMatchesLiveTickets() public view {
        (,, FairPass.Status memory st,,) = fp.getEvent(id);
        uint256 live;
        uint256 used;
        for (uint256 t = 1; t <= fp.ticketCount(); ++t) {
            try tix.ownerOf(t) {
                (,, uint256 rv, bool u,) = fp.getTicket(t);
                live += rv;
                if (u) used += rv;
            } catch {}
        }
        if (st.paidOut) {
            assertEq(st.escrow, 0);
        } else if (st.partialPaid) {
            assertEq(st.escrow + st.usedValue, live, "partial: escrow + usedValue == live");
            assertEq(st.usedValue, used);
        } else {
            assertEq(st.escrow, live, "escrow == sum of live refund values");
        }
        if (!st.cancelled && !st.paidOut && !st.partialPaid) assertLe(st.usedValue, st.escrow);
    }

    function afterInvariant() external view {
        console2.log("ok payouts/refunds/resales:", h.okPayout(), h.okRefund(), h.okResale());
        console2.log("ok checkins:", h.okCheckIn());
    }
}
