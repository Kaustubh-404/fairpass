// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ITapeOutCircuits, ITapeOutFactory} from "./interfaces/ITapeOut.sol";

/// @title RuleChips
/// @notice Pins FairPass's four TapeOut rule chips and evaluates them.
/// @dev Field order and widths MUST match circuits/src/chips/*.ts exactly. Inputs are packed
///      LSB-first into one uint256 (every chip has <= 256 input bits) and then into bytes, so
///      bit i of the packed value is bit (i & 7) of byte (i >> 3), which is TapeOut's encoding.
///      Every evaluation first re-checks that the chip's netlist still hashes to the fingerprint
///      pinned at deployment.
abstract contract RuleChips {
    struct ChipRef {
        uint256 id;
        bytes32 netlistHash;
    }

    struct SaleIn {
        uint32 nowTs;
        uint32 saleStart;
        uint32 saleEnd;
        uint32 sold;
        uint32 capacity;
        uint8 qty;
        uint8 walletBought;
        uint8 walletLimit;
        bool cancelled;
    }

    struct ResaleIn {
        uint32 price; // cents
        uint32 face; // cents
        uint8 capCode;
        bool isGift;
        bool giftsAllowed;
        uint32 nowTs;
        uint32 resaleDeadline;
        bool used;
        bool cancelled;
    }

    struct EscrowIn {
        uint32 nowTs;
        uint32 eventEnd;
        uint24 holdSecs;
        uint32 sold;
        uint32 checkedIn;
        uint8 attendCode;
        bool cancelled;
        uint16 delayDays;
        uint16 thresholdDays;
        uint32 refundWindowEnd;
        uint32 voluntaryDeadline;
        bool used;
    }

    struct DoorIn {
        bool scan;
        uint32 nowTs;
        uint32 doorsOpen;
        uint32 doorsClose;
        bool cancelled;
    }

    uint8 internal constant CHIP_SALE = 0;
    uint8 internal constant CHIP_RESALE = 1;
    uint8 internal constant CHIP_ESCROW = 2;
    uint8 internal constant CHIP_DOOR = 3;

    error ChipMismatch(uint8 chip);
    error ChipTampered(uint8 chip);
    error NotATapeOutProcessor();

    /// @notice The TapeOut processor (circuits contract) that holds the FairPass chips.
    ITapeOutCircuits public immutable CHIPS;
    uint256 public immutable SALE_CHIP_ID;
    uint256 public immutable RESALE_CHIP_ID;
    uint256 public immutable ESCROW_CHIP_ID;
    uint256 public immutable DOOR_CHIP_ID;
    bytes32 public immutable SALE_CHIP_HASH;
    bytes32 public immutable RESALE_CHIP_HASH;
    bytes32 public immutable ESCROW_CHIP_HASH;
    bytes32 public immutable DOOR_CHIP_HASH;

    constructor(
        address factory,
        address circuits,
        ChipRef memory sale,
        ChipRef memory resale,
        ChipRef memory escrow,
        ChipRef memory door
    ) {
        if (!ITapeOutFactory(factory).isCPU(circuits)) revert NotATapeOutProcessor();
        CHIPS = ITapeOutCircuits(circuits);
        _pin(CHIP_SALE, sale, 185, 1, 0);
        _pin(CHIP_RESALE, resale, 135, 1, 0);
        _pin(CHIP_ESCROW, escrow, 253, 3, 0);
        _pin(CHIP_DOOR, door, 98, 1, 1);
        SALE_CHIP_ID = sale.id;
        RESALE_CHIP_ID = resale.id;
        ESCROW_CHIP_ID = escrow.id;
        DOOR_CHIP_ID = door.id;
        SALE_CHIP_HASH = sale.netlistHash;
        RESALE_CHIP_HASH = resale.netlistHash;
        ESCROW_CHIP_HASH = escrow.netlistHash;
        DOOR_CHIP_HASH = door.netlistHash;
    }

    function _pin(uint8 chip, ChipRef memory ref, uint32 nIn, uint32 nOut, uint32 nState) private view {
        (uint32 i, uint32 o, uint32 s,) = ITapeOutCircuits(CHIPS).circuitInfo(ref.id);
        if (i != nIn || o != nOut || s != nState) revert ChipMismatch(chip);
        if (keccak256(ITapeOutCircuits(CHIPS).netlist(ref.id)) != ref.netlistHash) revert ChipTampered(chip);
    }

    function _verify(uint8 chip, uint256 id, bytes32 h) private view {
        if (keccak256(CHIPS.netlist(id)) != h) revert ChipTampered(chip);
    }

    // ------------------------------------------------------------------ packing

    function _bytes(uint256 acc, uint256 nBits) private pure returns (bytes memory out) {
        uint256 n = (nBits + 7) >> 3;
        out = new bytes(n);
        for (uint256 i; i < n; ++i) {
            out[i] = bytes1(uint8(acc >> (i << 3)));
        }
    }

    function _bit(bytes memory b, uint256 i) private pure returns (bool) {
        uint256 byteIdx = i >> 3;
        if (byteIdx >= b.length) return false;
        return (uint8(b[byteIdx]) >> (i & 7)) & 1 == 1;
    }

    function _b(bool v) private pure returns (uint256) {
        return v ? 1 : 0;
    }

    function packSale(SaleIn memory x) internal pure returns (bytes memory) {
        uint256 a = uint256(x.nowTs);
        a |= uint256(x.saleStart) << 32;
        a |= uint256(x.saleEnd) << 64;
        a |= uint256(x.sold) << 96;
        a |= uint256(x.capacity) << 128;
        a |= uint256(x.qty) << 160;
        a |= uint256(x.walletBought) << 168;
        a |= uint256(x.walletLimit) << 176;
        a |= _b(x.cancelled) << 184;
        return _bytes(a, 185);
    }

    function packResale(ResaleIn memory x) internal pure returns (bytes memory) {
        uint256 a = uint256(x.price);
        a |= uint256(x.face) << 32;
        a |= uint256(x.capCode & 7) << 64;
        a |= _b(x.isGift) << 67;
        a |= _b(x.giftsAllowed) << 68;
        a |= uint256(x.nowTs) << 69;
        a |= uint256(x.resaleDeadline) << 101;
        a |= _b(x.used) << 133;
        a |= _b(x.cancelled) << 134;
        return _bytes(a, 135);
    }

    function packEscrow(EscrowIn memory x) internal pure returns (bytes memory) {
        uint256 a = uint256(x.nowTs);
        a |= uint256(x.eventEnd) << 32;
        a |= uint256(x.holdSecs) << 64;
        a |= uint256(x.sold) << 88;
        a |= uint256(x.checkedIn) << 120;
        a |= uint256(x.attendCode & 7) << 152;
        a |= _b(x.cancelled) << 155;
        a |= uint256(x.delayDays) << 156;
        a |= uint256(x.thresholdDays) << 172;
        a |= uint256(x.refundWindowEnd) << 188;
        a |= uint256(x.voluntaryDeadline) << 220;
        a |= _b(x.used) << 252;
        return _bytes(a, 253);
    }

    function packDoor(DoorIn memory x) internal pure returns (bytes memory) {
        uint256 a = _b(x.scan);
        a |= uint256(x.nowTs) << 1;
        a |= uint256(x.doorsOpen) << 33;
        a |= uint256(x.doorsClose) << 65;
        a |= _b(x.cancelled) << 97;
        return _bytes(a, 98);
    }

    // ------------------------------------------------------------------ evaluation

    function _saleAllows(SaleIn memory x) internal view returns (bool) {
        _verify(CHIP_SALE, SALE_CHIP_ID, SALE_CHIP_HASH);
        return _bit(CHIPS.eval(SALE_CHIP_ID, packSale(x)), 0);
    }

    function _resaleAllows(ResaleIn memory x) internal view returns (bool) {
        _verify(CHIP_RESALE, RESALE_CHIP_ID, RESALE_CHIP_HASH);
        return _bit(CHIPS.eval(RESALE_CHIP_ID, packResale(x)), 0);
    }

    /// @return release organizer may take the whole escrow
    /// @return refund  this (unused) ticket may be refunded
    /// @return partialPay organizer may take only the value of used tickets
    function _escrow(EscrowIn memory x) internal view returns (bool release, bool refund, bool partialPay) {
        _verify(CHIP_ESCROW, ESCROW_CHIP_ID, ESCROW_CHIP_HASH);
        bytes memory out = CHIPS.eval(ESCROW_CHIP_ID, packEscrow(x));
        return (_bit(out, 0), _bit(out, 1), _bit(out, 2));
    }

    /// @return admit    the holder may enter
    /// @return newState the ticket's next door state (bit 0 = used)
    function _door(DoorIn memory x, uint8 state) internal view returns (bool admit, uint8 newState) {
        _verify(CHIP_DOOR, DOOR_CHIP_ID, DOOR_CHIP_HASH);
        bytes memory st = new bytes(1);
        st[0] = bytes1(state);
        (bytes memory ns, bytes memory out) = CHIPS.step(DOOR_CHIP_ID, st, packDoor(x));
        admit = _bit(out, 0);
        newState = ns.length > 0 ? uint8(ns[0]) : 0;
    }
}
