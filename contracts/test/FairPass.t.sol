// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {CLAIM_TYPEHASH, LIST_TYPEHASH, REFUND_TYPEHASH, STAFF_TYPEHASH} from "./TypeHashes.sol";
import {Base} from "./Base.t.sol";
import {FairPass} from "../src/FairPass.sol";
import {FairPassTickets} from "../src/FairPassTickets.sol";
import {RuleChips} from "../src/RuleChips.sol";

contract FairPassTest is Base {
    uint8 constant SALE = 0;
    uint8 constant RESALE = 1;
    uint8 constant ESCROW = 2;
    uint8 constant DOOR = 3;

    function _rejected(uint8 chip) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(FairPass.RuleRejected.selector, chip);
    }

    // ================================================================== creation

    function test_createEvent_storesRulesForever() public {
        uint256 id = _create();
        (FairPass.Rules memory r, FairPass.Schedule memory s,, string memory title,) = fp.getEvent(id);
        assertEq(r.organizer, organizer);
        assertEq(r.priceCents, 2000);
        assertEq(r.capCode, 3);
        assertEq(s.start, T0 + 3 days);
        assertEq(title, "Builders Night");
        assertEq(fp.eventsOf(organizer).length, 1);
    }

    function _tryCreate(FairPass.EventParams memory p) internal {
        vm.prank(organizer);
        fp.createEvent(p, "x", "");
    }

    function test_createEvent_validates() public {
        FairPass.EventParams memory p = _params();
        p.price = 20e6 + 1; // not a whole cent
        vm.expectRevert(abi.encodeWithSelector(FairPass.BadParams.selector, uint8(4)));
        _tryCreate(p);

        p = _params();
        p.token = makeAddr("random token");
        vm.expectRevert(abi.encodeWithSelector(FairPass.BadParams.selector, uint8(3)));
        _tryCreate(p);

        p = _params();
        p.holdSecs = 10 minutes;
        vm.expectRevert(abi.encodeWithSelector(FairPass.BadParams.selector, uint8(16)));
        _tryCreate(p);

        p = _params();
        p.saleEnd = p.start + 1;
        vm.expectRevert(abi.encodeWithSelector(FairPass.BadParams.selector, uint8(9)));
        _tryCreate(p);

        p = _params();
        p.royaltyBps = 1001;
        vm.expectRevert(abi.encodeWithSelector(FairPass.BadParams.selector, uint8(15)));
        _tryCreate(p);
    }

    // ================================================================== primary sale

    function test_buy_escrowsAndMints() public {
        uint256 id = _create();
        uint256 first = _buy(alice, id, 2);
        assertEq(tix.ownerOf(first), alice);
        assertEq(tix.ownerOf(first + 1), alice);
        assertEq(usd.balanceOf(address(fp)), 2 * PRICE);
        (,, FairPass.Status memory st,,) = fp.getEvent(id);
        assertEq(st.sold, 2);
        assertEq(st.escrow, 2 * PRICE);
        assertEq(tix.ticketsOf(alice).length, 2);
        assertTrue(bytes(tix.tokenURI(first)).length > 100);
    }

    function test_buy_respectsSaleWindow() public {
        FairPass.EventParams memory p = _params();
        p.saleStart = T0 + 1 days;
        uint256 id = _create(p);
        assertFalse(fp.previewSale(id, 1, alice));
        vm.prank(alice);
        vm.expectRevert(_rejected(SALE));
        fp.buy(id, 1);
        vm.warp(T0 + 1 days);
        assertTrue(fp.previewSale(id, 1, alice));
        _buy(alice, id, 1);
        vm.warp(p.saleEnd + 1);
        vm.prank(alice);
        vm.expectRevert(_rejected(SALE));
        fp.buy(id, 1);
    }

    function test_buy_respectsWalletLimitAndCapacity() public {
        FairPass.EventParams memory p = _params();
        p.capacity = 5;
        uint256 id = _create(p);
        _buy(alice, id, 3);
        vm.prank(alice);
        vm.expectRevert(_rejected(SALE)); // 3 + 2 > walletLimit 4
        fp.buy(id, 2);
        _buy(alice, id, 1);
        vm.prank(bob);
        vm.expectRevert(_rejected(SALE)); // 4 + 2 > capacity 5
        fp.buy(id, 2);
        _buy(bob, id, 1);
        (,, FairPass.Status memory st,,) = fp.getEvent(id);
        assertEq(st.sold, 5);
    }

    function test_buyWithAuthorization_isGaslessAndUnredirectable() public {
        uint256 id = _create();
        uint256 other = _create();
        bytes32 salt = keccak256("s1");
        FairPass.Authorization memory a = _auth(alicePk, alice, 2 * PRICE, fp.buyNonce(id, 2, alice, salt));

        // A relayer cannot spend Alice's authorization on a different event or quantity.
        vm.prank(relayer);
        vm.expectRevert(bytes("invalid signature"));
        fp.buyWithAuthorization(other, 2, alice, salt, a);

        vm.prank(relayer);
        uint256 first = fp.buyWithAuthorization(id, 2, alice, salt, a);
        assertEq(tix.ownerOf(first), alice);
        assertEq(usd.balanceOf(address(fp)), 2 * PRICE);

        vm.prank(relayer); // replay
        vm.expectRevert(bytes("authorization is used"));
        fp.buyWithAuthorization(id, 2, alice, salt, a);
    }

    function test_freeEvent_claimBySig() public {
        FairPass.EventParams memory p = _params();
        p.token = address(0);
        p.price = 0;
        p.royaltyBps = 0;
        uint256 id = _create(p);
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes memory sig =
            _sign(alicePk, keccak256(abi.encode(CLAIM_TYPEHASH, id, uint8(1), alice, uint256(0), deadline)));
        vm.prank(relayer);
        uint256 t = fp.claimBySig(id, 1, alice, deadline, sig);
        assertEq(tix.ownerOf(t), alice);
        // Nonce consumed: the same signature cannot claim again.
        vm.prank(relayer);
        vm.expectRevert(FairPass.BadSignature.selector);
        fp.claimBySig(id, 1, alice, deadline, sig);
        // Free tickets can never be resold.
        vm.prank(alice);
        vm.expectRevert(FairPass.FreeEvent.selector);
        fp.list(t, 1e6);
    }

    // ================================================================== transfers

    function test_ticketsCannotLeaveTheRules() public {
        uint256 id = _create();
        uint256 t = _buy(alice, id, 1);
        vm.startPrank(alice);
        vm.expectRevert(FairPassTickets.TransfersLocked.selector);
        tix.transferFrom(alice, bob, t);
        vm.expectRevert(FairPassTickets.TransfersLocked.selector);
        tix.safeTransferFrom(alice, bob, t);
        vm.expectRevert(FairPassTickets.TransfersLocked.selector);
        tix.approve(bob, t);
        vm.expectRevert(FairPassTickets.TransfersLocked.selector);
        tix.setApprovalForAll(bob, true);
        vm.stopPrank();
        vm.expectRevert(FairPassTickets.OnlyCore.selector);
        tix.mint(alice, 999);
    }

    // ================================================================== resale

    function test_resale_capIsEnforcedByChip() public {
        uint256 id = _create();
        uint256 t = _buy(alice, id, 1);
        // capCode 3 = face + 12.5% → max 22.50
        assertTrue(fp.previewResalePrice(id, 22.5e6));
        assertFalse(fp.previewResalePrice(id, 22.51e6));
        assertFalse(fp.previewResalePrice(id, 60e6));
        vm.prank(alice);
        vm.expectRevert(_rejected(RESALE));
        fp.list(t, 60e6);
        vm.prank(alice);
        fp.list(t, 22.5e6);
        (uint256[] memory ids, uint256 total) = fp.activeListings(0, 10);
        assertEq(total, 1);
        assertEq(ids[0], t);
    }

    function test_resale_splitsMoneyAndMovesTicket() public {
        uint256 id = _create();
        uint256 t = _buy(alice, id, 1);
        uint256 price = 22e6;
        vm.prank(alice);
        fp.list(t, price);
        uint256 aliceBefore = usd.balanceOf(alice);

        vm.prank(bob);
        vm.expectRevert(FairPass.PriceChanged.selector);
        fp.buyResale(t, 21e6);

        vm.prank(bob);
        fp.buyResale(t, price);
        assertEq(tix.ownerOf(t), bob);
        uint256 fee = price / 100; // 1%
        uint256 royalty = (price * 500) / 10_000; // 5%
        assertEq(usd.balanceOf(alice) - aliceBefore, price - fee - royalty);
        assertEq(fp.feesOwed(address(usd)), fee);
        (,, uint256 refundValue,,) = fp.getTicket(t);
        assertEq(refundValue, PRICE + royalty);
        (,, FairPass.Status memory st,,) = fp.getEvent(id);
        assertEq(st.escrow, PRICE + royalty);
        (, uint256 total) = fp.activeListings(0, 10);
        assertEq(total, 0);
        uint256[] memory ev = new uint256[](1);
        ev[0] = id;
        _assertSolvent(ev);
    }

    function test_resale_gaslessWithAuthorization() public {
        uint256 id = _create();
        uint256 t = _buy(alice, id, 1);
        vm.prank(alice);
        fp.list(t, 21e6);
        bytes32 salt = keccak256("r1");
        FairPass.Authorization memory a = _auth(bobPk, bob, 21e6, fp.resaleNonce(t, 21e6, bob, salt));
        vm.prank(relayer);
        fp.buyResaleWithAuthorization(t, bob, 21e6, salt, a);
        assertEq(tix.ownerOf(t), bob);
    }

    function test_resale_closesAtDeadline_andRecheckedAtPurchase() public {
        uint256 id = _create();
        uint256 t = _buy(alice, id, 1);
        vm.prank(alice);
        fp.list(t, 21e6);
        vm.warp(T0 + 3 days - 1 hours + 1); // resale cutoff passed
        vm.prank(bob);
        vm.expectRevert(_rejected(RESALE));
        fp.buyResale(t, 21e6);
    }

    function test_listBySig_and_cancel() public {
        uint256 id = _create();
        uint256 t = _buy(alice, id, 1);
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes memory sig =
            _sign(alicePk, keccak256(abi.encode(LIST_TYPEHASH, t, uint256(21e6), uint256(0), deadline)));
        vm.prank(relayer);
        fp.listBySig(t, 21e6, deadline, sig);
        (address seller, uint96 price) = fp.listingOf(t);
        assertEq(seller, alice);
        assertEq(price, 21e6);
        vm.prank(bob);
        vm.expectRevert(FairPass.NotHolder.selector);
        fp.cancelListing(t);
        vm.prank(alice);
        fp.cancelListing(t);
        (seller,) = fp.listingOf(t);
        assertEq(seller, address(0));
    }

    function test_gift() public {
        uint256 id = _create();
        uint256 t = _buy(alice, id, 1);
        vm.prank(alice);
        fp.gift(t, bob);
        assertEq(tix.ownerOf(t), bob);

        FairPass.EventParams memory p = _params();
        p.giftsAllowed = false;
        uint256 id2 = _create(p);
        uint256 t2 = _buy(alice, id2, 1);
        vm.prank(alice);
        vm.expectRevert(_rejected(RESALE));
        fp.gift(t2, bob);
    }

    // ================================================================== door

    function test_checkIn_onceOnly_andNeedsHolderPass() public {
        uint256 id = _create();
        uint256 t = _buy(alice, id, 1);
        uint32 doors = T0 + 3 days - 1 hours;

        // Doors not open yet.
        vm.warp(doors - 1);
        uint64 until = uint64(doors + 10 minutes);
        bytes memory pass = _pass(alicePk, t, until);
        assertFalse(fp.previewDoor(t));
        vm.prank(staff);
        vm.expectRevert(_rejected(DOOR));
        fp.checkIn(t, until, pass);

        vm.warp(doors);
        // A pass signed by someone else is useless.
        bytes memory forged = _pass(bobPk, t, until);
        vm.prank(staff);
        vm.expectRevert(FairPass.BadSignature.selector);
        fp.checkIn(t, until, forged);
        // Non-staff cannot scan.
        vm.prank(bob);
        vm.expectRevert(FairPass.NotStaff.selector);
        fp.checkIn(t, until, pass);

        vm.prank(staff);
        fp.checkIn(t, until, pass);
        (,,, bool used,) = fp.getTicket(t);
        assertTrue(used);
        // Second scan is refused by the chip's latch.
        vm.prank(staff);
        vm.expectRevert(_rejected(DOOR));
        fp.checkIn(t, until, pass);
        // Used tickets cannot be resold or gifted.
        vm.prank(alice);
        vm.expectRevert(_rejected(RESALE));
        fp.gift(t, bob);
    }

    function test_checkInBySig_relayedStaffScan() public {
        uint256 id = _create();
        uint256 t = _buy(alice, id, 1);
        vm.warp(T0 + 3 days);
        uint64 until = uint64(block.timestamp + 10 minutes);
        bytes memory pass = _pass(alicePk, t, until);
        uint64 sd = uint64(block.timestamp + 5 minutes);
        bytes memory staffSig = _sign(staffPk, keccak256(abi.encode(STAFF_TYPEHASH, t, until, sd)));
        vm.prank(relayer);
        fp.checkInBySig(t, until, pass, FairPass.StaffAuth(staff, sd, staffSig));
        (,,, bool used,) = fp.getTicket(t);
        assertTrue(used);
    }

    function test_selfCheckIn_forOnlineEvents() public {
        FairPass.EventParams memory p = _params();
        p.selfCheckIn = true;
        uint256 id = _create(p);
        uint256 t = _buy(alice, id, 1);
        vm.warp(p.doorsOpen);
        uint64 until = uint64(block.timestamp + 10 minutes);
        vm.prank(relayer);
        fp.checkIn(t, until, _pass(alicePk, t, until));
        (,,, bool used,) = fp.getTicket(t);
        assertTrue(used);
    }

    // ================================================================== refunds

    function test_refund_onlyWhenRulesSaySo() public {
        uint256 id = _create();
        uint256 t = _buy(alice, id, 1);
        assertFalse(fp.previewRefund(t));
        vm.prank(alice);
        vm.expectRevert(_rejected(ESCROW));
        fp.refund(t);
    }

    function test_cancel_refundsEveryoneInFull_includingRoyalty() public {
        uint256 id = _create();
        uint256 t1 = _buy(alice, id, 1);
        uint256 t2 = _buy(alice, id, 1);
        vm.prank(alice);
        fp.list(t1, 22e6);
        vm.prank(bob);
        fp.buyResale(t1, 22e6);

        vm.prank(organizer);
        fp.cancel(id);
        assertTrue(fp.previewRefund(t1));

        uint256 bobBefore = usd.balanceOf(bob);
        vm.prank(bob);
        fp.refund(t1);
        uint256 royalty = (22e6 * 500) / 10_000;
        assertEq(usd.balanceOf(bob) - bobBefore, PRICE + royalty);

        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes memory sig =
            _sign(alicePk, keccak256(abi.encode(REFUND_TYPEHASH, t2, fp.nonces(alice), deadline)));
        vm.prank(relayer);
        fp.refundBySig(t2, deadline, sig);

        (,, FairPass.Status memory st,,) = fp.getEvent(id);
        assertEq(st.escrow, 0);
        assertEq(usd.balanceOf(address(fp)), fp.feesOwed(address(usd)));
        vm.expectRevert(FairPass.TooLate.selector);
        vm.prank(organizer);
        fp.cancel(id);
        // Nothing to pay out after cancellation.
        vm.warp(T0 + 30 days);
        vm.expectRevert(_rejected(ESCROW));
        fp.releasePayout(id, address(0));
    }

    function test_cancelAfterEntry_refundsUsedTicketsToo() public {
        uint256 id = _create();
        uint256 a = _buy(alice, id, 1);
        uint256 b = _buy(bob, id, 1);
        _checkInAt(a, alicePk, T0 + 3 days); // Alice got in, then the show is called off
        vm.prank(organizer);
        fp.cancel(id);
        assertTrue(fp.previewRefund(a));
        vm.prank(alice);
        fp.refund(a);
        vm.prank(bob);
        fp.refund(b);
        (,, FairPass.Status memory st,,) = fp.getEvent(id);
        assertEq(st.escrow, 0); // nothing stranded
        assertEq(usd.balanceOf(address(fp)), 0);
    }

    function test_postpone_notAfterDoorsOpen() public {
        uint256 id = _create();
        uint32 s = T0 + 3 days;
        vm.warp(s - 1 hours); // doors open
        vm.prank(organizer);
        vm.expectRevert(FairPass.TooLate.selector);
        fp.postpone(id, s + 8 days, s + 8 days + 4 hours, s + 8 days - 1 hours, s - 1 hours);
    }

    function test_postpone_opensRefundWindowOnlyIfBigEnough() public {
        uint256 id = _create();
        uint256 t = _buy(alice, id, 1);
        uint32 s = T0 + 3 days;

        // A 2-day delay is under the 7-day threshold: no refunds.
        vm.prank(organizer);
        fp.postpone(id, s + 2 days, s + 2 days + 4 hours, s + 2 days - 1 hours, s - 1 hours);
        assertFalse(fp.previewRefund(t));

        // Pushing to +8 days from the original start opens refunds until the new start.
        uint32 ns = s + 8 days;
        vm.prank(organizer);
        fp.postpone(id, ns, ns + 4 hours, ns - 1 hours, s - 1 hours);
        assertTrue(fp.previewRefund(t));
        vm.warp(ns + 1);
        assertFalse(fp.previewRefund(t));
        vm.warp(ns - 1);
        vm.prank(alice);
        fp.refund(t);
        (,, FairPass.Status memory st,,) = fp.getEvent(id);
        assertEq(st.sold, 0); // seat freed
        assertEq(st.delayDays, 8);
    }

    function test_voluntaryRefundUntilDeadline() public {
        FairPass.EventParams memory p = _params();
        p.voluntaryDeadline = T0 + 1 days;
        uint256 id = _create(p);
        uint256 t = _buy(alice, id, 1);
        assertTrue(fp.previewRefund(t));
        vm.warp(T0 + 1 days + 1);
        assertFalse(fp.previewRefund(t));
    }

    // ================================================================== venue slots

    function _slot(uint32 start) internal view returns (FairPass.EventParams memory p) {
        // A restaurant table: 5.00 deposit, one booking per wallet, free cancellation until 24h
        // before, arrive within 15 minutes, no resale, deposit kept for a no-show.
        p.token = address(usd);
        p.price = 5e6;
        p.capacity = 6;
        p.walletLimit = 1;
        p.saleStart = T0;
        p.start = start;
        p.saleEnd = start - 15 minutes;
        p.doorsOpen = start - 30 minutes;
        p.end = start + 15 minutes;
        p.capCode = 0;
        p.giftsAllowed = true;
        p.holdSecs = 1 hours;
        p.attendCode = 0;
        p.voluntaryDeadline = start - 24 hours;
    }

    function test_createSlots_shiftsEveryDate() public {
        FairPass.EventParams memory p = _slot(T0 + 3 days);
        uint32[] memory offs = new uint32[](3);
        offs[1] = 1 hours;
        offs[2] = 1 days;
        vm.prank(organizer);
        uint256 first = fp.createSlots(p, offs, "Table for 2", '{"kind":"dining"}');
        assertEq(first, 1);
        assertEq(fp.eventCount(), 3);
        assertEq(fp.eventsOf(organizer).length, 3);
        for (uint256 i; i < 3; ++i) {
            (FairPass.Rules memory r, FairPass.Schedule memory s,, string memory title,) = fp.getEvent(first + i);
            assertEq(r.organizer, organizer);
            assertEq(r.capacity, 6);
            assertEq(r.voluntaryDeadline, p.voluntaryDeadline + offs[i]);
            assertEq(s.start, p.start + offs[i]);
            assertEq(s.end, p.end + offs[i]);
            assertEq(s.doorsOpen, p.doorsOpen + offs[i]);
            assertEq(s.saleEnd, p.saleEnd + offs[i]);
            assertEq(s.saleStart, p.saleStart); // every slot goes on sale at once
            assertEq(s.originalStart, p.start + offs[i]);
            assertEq(title, "Table for 2");
        }
    }

    function test_createSlots_validatesEverySlotAtomically() public {
        FairPass.EventParams memory p = _slot(T0 + 3 days);
        uint32[] memory none = new uint32[](0);
        vm.prank(organizer);
        vm.expectRevert(abi.encodeWithSelector(FairPass.BadParams.selector, uint8(26)));
        fp.createSlots(p, none, "x", "");

        uint32[] memory many = new uint32[](49);
        for (uint32 i; i < 49; ++i) many[i] = i * 1 hours;
        vm.prank(organizer);
        vm.expectRevert(abi.encodeWithSelector(FairPass.BadParams.selector, uint8(26)));
        fp.createSlots(p, many, "x", "");

        // offsets must not go backwards
        uint32[] memory back = new uint32[](2);
        back[0] = 1 hours;
        vm.prank(organizer);
        vm.expectRevert();
        fp.createSlots(p, back, "x", "");

        // the second slot ends past MAX_TIME, so nothing is created, not even the valid first slot
        uint32[] memory far = new uint32[](2);
        far[1] = uint32(4e9) - p.end + 1;
        vm.prank(organizer);
        vm.expectRevert(abi.encodeWithSelector(FairPass.BadParams.selector, uint8(12)));
        fp.createSlots(p, far, "x", "");
        assertEq(fp.eventCount(), 0);
    }

    function test_diningSlot_depositRules() public {
        uint32 start = T0 + 3 days;
        uint32[] memory offs = new uint32[](1);
        vm.prank(organizer);
        uint256 id = fp.createSlots(_slot(start), offs, "Table for 2", "");
        vm.prank(organizer);
        fp.setStaff(id, staff, true);

        uint256 a = _buy(alice, id, 1);
        uint256 b = _buy(bob, id, 1);
        vm.prank(alice);
        vm.expectRevert(_rejected(SALE)); // one booking per wallet
        fp.buy(id, 1);

        // free cancellation until 24h before; after that the deposit stays
        assertTrue(fp.previewRefund(a));
        vm.warp(start - 24 hours + 1);
        assertFalse(fp.previewRefund(a));

        // alice arrives within the window; bob never comes, and too late is too late
        _checkInAt(a, alicePk, start + 5 minutes);
        vm.warp(start + 15 minutes + 1);
        assertFalse(fp.previewDoor(b));

        // the restaurant is paid both deposits (minus the 1% fee) after the short hold
        vm.warp(start + 15 minutes + 1 hours);
        fp.releasePayout(id, address(0));
        assertEq(usd.balanceOf(organizer), 10e6 - 10e6 / 100);
    }

    function test_diningSlot_restaurantCancelRefundsDeposit() public {
        uint32 start = T0 + 3 days;
        uint32[] memory offs = new uint32[](1);
        vm.prank(organizer);
        uint256 id = fp.createSlots(_slot(start), offs, "Table for 2", "");
        uint256 a = _buy(alice, id, 1);
        vm.warp(start - 1 hours);
        assertFalse(fp.previewRefund(a));
        vm.prank(organizer);
        fp.cancel(id);
        uint256 before = usd.balanceOf(alice);
        vm.prank(alice);
        fp.refund(a);
        assertEq(usd.balanceOf(alice) - before, 5e6);
    }

    // ================================================================== payout

    function test_payout_fullWhenEnoughPeopleAttend() public {
        uint256 id = _create();
        uint256 a = _buy(alice, id, 2);
        _buy(bob, id, 2);
        uint32 start = T0 + 3 days;
        _checkInAt(a, alicePk, start);
        _checkInAt(a + 1, alicePk, start); // 2 of 4 = 50% → attendance met

        vm.warp(start + 4 hours + 24 hours - 1);
        (bool release,) = fp.previewPayout(id);
        assertFalse(release);
        vm.expectRevert(_rejected(ESCROW));
        fp.releasePayout(id, address(0));

        vm.warp(start + 4 hours + 24 hours);
        (release,) = fp.previewPayout(id);
        assertTrue(release);
        fp.releasePayout(id, address(0)); // anyone can trigger it
        uint256 gross = 4 * PRICE;
        assertEq(usd.balanceOf(organizer), gross - gross / 100);
        assertEq(fp.feesOwed(address(usd)), gross / 100);

        // Unused tickets can no longer be refunded after a full payout.
        assertFalse(fp.previewRefund(a + 2));
        vm.prank(bob);
        vm.expectRevert(FairPass.TooLate.selector);
        fp.refund(a + 2);

        fp.withdrawFees(address(usd));
        assertEq(usd.balanceOf(treasury), gross / 100);
        assertEq(usd.balanceOf(address(fp)), 0);
    }

    function test_payout_partialWhenTooFewAttend_restRefundable() public {
        uint256 id = _create();
        uint256 a = _buy(alice, id, 1);
        uint256 b = _buy(bob, id, 3);
        uint32 start = T0 + 3 days;
        _checkInAt(a, alicePk, start); // 1 of 4 < 50%

        vm.warp(start + 4 hours + 24 hours);
        (bool release, bool partialPay) = fp.previewPayout(id);
        assertFalse(release);
        assertTrue(partialPay);
        fp.releasePayout(id, address(0));
        assertEq(usd.balanceOf(organizer), PRICE - PRICE / 100); // paid only for the ticket that was used

        // No double partial payout.
        vm.expectRevert(_rejected(ESCROW));
        fp.releasePayout(id, address(0));

        // Every unused ticket is refundable; the used one is not.
        assertFalse(fp.previewRefund(a));
        uint256 bobBefore = usd.balanceOf(bob);
        for (uint256 i; i < 3; ++i) {
            vm.prank(bob);
            fp.refund(b + i);
        }
        assertEq(usd.balanceOf(bob) - bobBefore, 3 * PRICE);
        uint256[] memory ev = new uint256[](1);
        ev[0] = id;
        _assertSolvent(ev);
        (,, FairPass.Status memory st,,) = fp.getEvent(id);
        assertEq(st.escrow, 0);
    }

    function test_payout_noAttendanceRule() public {
        FairPass.EventParams memory p = _params();
        p.attendCode = 0;
        uint256 id = _create(p);
        _buy(alice, id, 2);
        vm.warp(p.end + p.holdSecs);
        fp.releasePayout(id, address(0));
        assertEq(usd.balanceOf(organizer), 2 * PRICE - (2 * PRICE) / 100);
    }

    // ================================================================== integrity

    function test_tamperedChipHaltsEverything() public {
        uint256 id = _create();
        tape.tamper(fp.SALE_CHIP_ID(), hex"0000000200000300000002000004");
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(RuleChips.ChipTampered.selector, uint8(0)));
        fp.buy(id, 1);
    }

    function test_onlyOrganizerManagesEvent() public {
        uint256 id = _create();
        vm.startPrank(bob);
        vm.expectRevert(FairPass.NotOrganizer.selector);
        fp.cancel(id);
        vm.expectRevert(FairPass.NotOrganizer.selector);
        fp.setStaff(id, bob, true);
        vm.expectRevert(FairPass.NotOrganizer.selector);
        fp.postpone(id, T0 + 10 days, T0 + 10 days + 1 hours, T0 + 10 days, T0 + 1 days);
        vm.stopPrank();
    }

    function test_doorPassMustBeFresh() public {
        uint256 id = _create();
        uint256 t = _buy(alice, id, 1);
        vm.warp(T0 + 3 days);
        uint64 tooLong = uint64(block.timestamp + 16 minutes);
        bytes memory pass = _pass(alicePk, t, tooLong);
        vm.prank(staff);
        vm.expectRevert(FairPass.Expired.selector);
        fp.checkIn(t, tooLong, pass);
    }

    function test_treasuryIsTwoStep() public {
        address next = makeAddr("next");
        vm.prank(bob);
        vm.expectRevert(FairPass.NotTreasury.selector);
        fp.transferTreasury(next);
        vm.prank(treasury);
        fp.transferTreasury(next);
        vm.prank(next);
        fp.acceptTreasury();
        assertEq(fp.treasury(), next);
    }

    // ================================================================== fuzz

    /// @dev Any listing price the chip accepts is within the organizer's cap, and every price
    ///      within the cap (on the cent grid) is accepted.
    function testFuzz_resaleCapExact(uint32 cents) public {
        uint256 id = _create();
        cents = uint32(bound(cents, 1, 10_000));
        bool ok = fp.previewResalePrice(id, uint256(cents) * 1e4);
        assertEq(ok, cents <= 2000 + (2000 >> 3));
    }
}
