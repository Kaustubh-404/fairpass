// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {PASS_TYPEHASH} from "./TypeHashes.sol";
import {Test, console2} from "forge-std/Test.sol";
import {FairPassDeployer, ITapeOutFactoryAdmin} from "../script/FairPassDeployer.sol";
import {FairPass} from "../src/FairPass.sol";
import {FairPassTickets} from "../src/FairPassTickets.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

interface IUSDT0 {
    function DOMAIN_SEPARATOR() external view returns (bytes32);
    function RECEIVE_WITH_AUTHORIZATION_TYPEHASH() external view returns (bytes32);
}

/// @notice Full rehearsal against the real TapeOut contracts and real USDT0 on an X Layer fork.
///         Run with: FORK=1 forge test --match-contract ForkTest -vv
contract ForkTest is Test, FairPassDeployer {
    FairPass fp;
    FairPassTickets tix;
    Deployment d;

    address deployer = makeAddr("deployer");
    address treasury = makeAddr("treasury");
    uint256 orgPk = 0x0A11CE;
    address organizer = vm.addr(orgPk);
    uint256 alicePk = 0xA1;
    address alice = vm.addr(alicePk);
    uint256 bobPk = 0xB0B;
    address bob = vm.addr(bobPk);
    address relayer = makeAddr("relayer");

    function setUp() public {
        if (vm.envOr("FORK", uint256(0)) == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(vm.envOr("FORK_RPC", string("https://rpc.xlayer.tech")));
        address processor = vm.envOr("PROCESSOR", address(0));
        Quote memory q = _quote(processor);
        console2.log("quote OKB (wei):", q.okb);
        console2.log("quote BEM (1e-8):", q.bem);
        vm.deal(deployer, 1 ether);
        address bem = ITapeOutFactoryAdmin(FACTORY).bem();
        deal(bem, deployer, q.bem);
        uint256 before = deployer.balance;
        vm.startPrank(deployer);
        d = _deployAll(deployer, treasury, processor);
        vm.stopPrank();
        console2.log("OKB spent on fees (wei):", before - deployer.balance);
        console2.log("BEM left (must be 0):", IERC20(bem).balanceOf(deployer));
        fp = FairPass(d.fairpass);
        tix = FairPassTickets(d.tickets);
        console2.log("processor circuits:", d.circuits);
        console2.log("chips sale/resale/escrow/door:", d.saleId, d.resaleId, d.escrowId);
        console2.log("door chip:", d.doorId);

        deal(USDT0, alice, 1_000e6);
        deal(USDT0, bob, 1_000e6);
        assertEq(IERC20(USDT0).balanceOf(alice), 1_000e6, "deal USDT0");
    }

    function _params() internal view returns (FairPass.EventParams memory p) {
        uint32 t0 = uint32(block.timestamp);
        p.token = USDT0;
        p.price = 2e6;
        p.capacity = 50;
        p.walletLimit = 4;
        p.saleStart = t0;
        p.start = t0 + 2 days;
        p.saleEnd = p.start - 1 hours;
        p.end = p.start + 3 hours;
        p.doorsOpen = p.start - 30 minutes;
        p.capCode = 2; // +6.25%
        p.giftsAllowed = true;
        p.resaleCutoff = 1 hours;
        p.royaltyBps = 500;
        p.holdSecs = 1 hours;
        p.attendCode = 2;
        p.thresholdDays = 7;
    }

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

    function _sign(uint256 pk, bytes32 structHash) internal pure returns (bytes memory) {
        return _signDigest(pk, structHash, bytes32(0));
    }

    function _signDigest(uint256 pk, bytes32 structHash, bytes32 domain) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, keccak256(abi.encodePacked("\x19\x01", domain, structHash)));
        return abi.encodePacked(r, s, v);
    }

    function _usdt0Auth(uint256 pk, address from, uint256 value, bytes32 nonce)
        internal
        view
        returns (FairPass.Authorization memory a)
    {
        a.validBefore = block.timestamp + 1 hours;
        bytes32 structHash = keccak256(
            abi.encode(
                IUSDT0(USDT0).RECEIVE_WITH_AUTHORIZATION_TYPEHASH(), from, address(fp), value, 0, a.validBefore, nonce
            )
        );
        (a.v, a.r, a.s) =
            vm.sign(pk, keccak256(abi.encodePacked("\x19\x01", IUSDT0(USDT0).DOMAIN_SEPARATOR(), structHash)));
    }

    function test_fork_fullLifecycleOnRealTapeOut() public {
        vm.prank(organizer);
        uint256 id = fp.createEvent(_params(), "TapeOut Builders Night", '{"venue":"Online"}');

        // Gasless USDT0 purchase via EIP-3009, submitted by a relayer.
        bytes32 salt = keccak256("fork");
        FairPass.Authorization memory a = _usdt0Auth(alicePk, alice, 4e6, fp.buyNonce(id, 2, alice, salt));
        uint256 g = gasleft();
        vm.prank(relayer);
        uint256 first = fp.buyWithAuthorization(id, 2, alice, salt, a);
        console2.log("gas: buyWithAuthorization x2", g - gasleft());
        assertEq(tix.ownerOf(first), alice);
        assertEq(IERC20(USDT0).balanceOf(address(fp)), 4e6);

        // Resale cap on the real ResaleChip: 2.00 + 6.25% = 2.125 → 2.12 allowed, 2.13 refused.
        assertTrue(fp.previewResalePrice(id, 2.12e6));
        assertFalse(fp.previewResalePrice(id, 2.13e6));
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(FairPass.RuleRejected.selector, uint8(1)));
        fp.list(first, 6e6);
        g = gasleft();
        vm.prank(alice);
        fp.list(first, 2.12e6);
        console2.log("gas: list", g - gasleft());

        vm.prank(bob);
        IERC20(USDT0).approve(address(fp), type(uint256).max);
        g = gasleft();
        vm.prank(bob);
        fp.buyResale(first, 2.12e6);
        console2.log("gas: buyResale", g - gasleft());
        assertEq(tix.ownerOf(first), bob);

        // Door: the real DoorChip (sequential, step) admits once.
        (,, FairPass.Schedule memory s,,) = _ev(id);
        vm.warp(s.doorsOpen);
        uint64 until = uint64(block.timestamp + 10 minutes);
        bytes memory pass = _signDigest(bobPk, keccak256(abi.encode(PASS_TYPEHASH, first, until)), _domain());
        g = gasleft();
        vm.prank(organizer);
        fp.checkIn(first, until, pass);
        console2.log("gas: checkIn", g - gasleft());
        vm.prank(organizer);
        vm.expectRevert(abi.encodeWithSelector(FairPass.RuleRejected.selector, uint8(3)));
        fp.checkIn(first, until, pass);

        // 1 of 2 attended = 50% → full payout after end + hold.
        vm.warp(s.end + 1 hours);
        g = gasleft();
        fp.releasePayout(id, address(0));
        console2.log("gas: releasePayout", g - gasleft());
        uint256 royalty = (2.12e6 * 500) / 10_000;
        uint256 gross = 4e6 + royalty;
        assertEq(IERC20(USDT0).balanceOf(organizer), gross - gross / 100);
        assertEq(IERC20(USDT0).balanceOf(address(fp)), fp.feesOwed(USDT0));
    }

    function test_fork_cancelRefund() public {
        vm.prank(organizer);
        uint256 id = fp.createEvent(_params(), "Cancelled show", "");
        vm.prank(alice);
        IERC20(USDT0).approve(address(fp), type(uint256).max);
        vm.prank(alice);
        uint256 t = fp.buy(id, 1);
        vm.prank(organizer);
        fp.cancel(id);
        uint256 before = IERC20(USDT0).balanceOf(alice);
        uint256 g = gasleft();
        vm.prank(alice);
        fp.refund(t);
        console2.log("gas: refund", g - gasleft());
        assertEq(IERC20(USDT0).balanceOf(alice) - before, 2e6);
    }

    function _ev(uint256 id)
        internal
        view
        returns (FairPass.Rules memory r, FairPass.Status memory st, FairPass.Schedule memory s, string memory, string memory)
    {
        (r, s, st,,) = fp.getEvent(id);
        return (r, st, s, "", "");
    }
}
