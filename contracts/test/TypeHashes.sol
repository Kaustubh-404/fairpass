// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

// EIP-712 type hashes of FairPass's signed actions (kept internal in the contract to save code size).
bytes32 constant CLAIM_TYPEHASH = keccak256("Claim(uint256 eventId,uint8 qty,address buyer,uint256 nonce,uint64 deadline)");
bytes32 constant LIST_TYPEHASH = keccak256("List(uint256 ticketId,uint256 price,uint256 nonce,uint64 deadline)");
bytes32 constant CANCEL_LISTING_TYPEHASH = keccak256("CancelListing(uint256 ticketId,uint256 nonce,uint64 deadline)");
bytes32 constant GIFT_TYPEHASH = keccak256("Gift(uint256 ticketId,address to,uint256 nonce,uint64 deadline)");
bytes32 constant REFUND_TYPEHASH = keccak256("Refund(uint256 ticketId,uint256 nonce,uint64 deadline)");
bytes32 constant PASS_TYPEHASH = keccak256("CheckInPass(uint256 ticketId,uint64 validUntil)");
bytes32 constant STAFF_TYPEHASH = keccak256("StaffScan(uint256 ticketId,uint64 validUntil,uint64 deadline)");
