// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {Nonces} from "@openzeppelin/contracts/utils/Nonces.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

import {RuleChips} from "./RuleChips.sol";
import {FairPassTickets} from "./FairPassTickets.sol";
import {IERC3009} from "./interfaces/IERC3009.sol";
import {ITicketArt} from "./interfaces/ITicketArt.sol";

/// @title FairPass
/// @notice Event tickets whose rules nobody can change. Every sale, resale, gift, refund, payout
///         and door scan is decided by a public TapeOut rule chip pinned at deployment, using
///         numbers the organizer fixed when creating the event. FairPass has no owner, no upgrade
///         path and no way to move escrowed money except through those rules.
contract FairPass is EIP712, Nonces, ReentrancyGuard, RuleChips {
    using SafeERC20 for IERC20;

    // ------------------------------------------------------------------ constants

    uint256 internal constant PLATFORM_FEE_BPS = 100; // 1% of what the organizer is paid
    uint256 internal constant RESALE_FEE_BPS = 100; // 1% of each resale price
    uint256 internal constant MAX_ROYALTY_BPS = 1000; // organizer share of resales, max 10%
    uint256 internal constant CENT = 1e4; // 0.01 of a 6-decimal stablecoin
    uint32 internal constant MIN_HOLD = 1 hours;
    uint32 internal constant MAX_HOLD = 60 days;
    uint32 internal constant MAX_DURATION = 30 days;
    uint32 internal constant MAX_CAPACITY = 1_000_000;
    uint8 internal constant MAX_PER_TX = 20;
    uint256 internal constant MAX_BATCH = 48;
    uint8 internal constant MAX_POSTPONES = 3;
    uint32 internal constant PASS_TTL = 15 minutes; // door passes are made at the door
    uint32 internal constant MAX_TIME = 4_000_000_000; // keeps every chip time input inside 32 bits
    uint16 internal constant MAX_THRESHOLD_DAYS = 365;
    uint256 internal constant MAX_TITLE = 96;
    uint256 internal constant MAX_METADATA = 4096;

    bytes32 private constant BUY_TAG = keccak256("FairPass.buy");
    bytes32 private constant RESALE_TAG = keccak256("FairPass.resale");

    bytes32 internal constant CLAIM_TYPEHASH =
        keccak256("Claim(uint256 eventId,uint8 qty,address buyer,uint256 nonce,uint64 deadline)");
    bytes32 internal constant LIST_TYPEHASH =
        keccak256("List(uint256 ticketId,uint256 price,uint256 nonce,uint64 deadline)");
    bytes32 internal constant CANCEL_LISTING_TYPEHASH =
        keccak256("CancelListing(uint256 ticketId,uint256 nonce,uint64 deadline)");
    bytes32 internal constant GIFT_TYPEHASH =
        keccak256("Gift(uint256 ticketId,address to,uint256 nonce,uint64 deadline)");
    bytes32 internal constant REFUND_TYPEHASH = keccak256("Refund(uint256 ticketId,uint256 nonce,uint64 deadline)");
    bytes32 internal constant PASS_TYPEHASH = keccak256("CheckInPass(uint256 ticketId,uint64 validUntil)");
    bytes32 internal constant STAFF_TYPEHASH =
        keccak256("StaffScan(uint256 ticketId,uint64 validUntil,uint64 deadline)");

    // ------------------------------------------------------------------ types

    /// @notice What an organizer chooses when creating an event. Everything is fixed forever,
    ///         except the dates, which can only move later through `postpone`.
    struct EventParams {
        address token; // payment stablecoin, or address(0) for a free event
        uint256 price; // face value in token units (multiple of CENT)
        uint32 capacity;
        uint8 walletLimit; // max tickets per wallet, 0 = unlimited
        uint32 saleStart;
        uint32 saleEnd;
        uint32 doorsOpen;
        uint32 start;
        uint32 end;
        uint8 capCode; // resale cap, see ResaleChip
        bool giftsAllowed;
        uint32 resaleCutoff; // resale closes this many seconds before start
        uint16 royaltyBps; // organizer share of each resale
        uint24 holdSecs; // payout hold after the event ends
        uint8 attendCode; // attendance floor for full payout, see EscrowChip
        uint16 thresholdDays; // a postponement of at least this many days opens refunds
        uint32 voluntaryDeadline; // buyers may refund until then; 0 = never
        bool selfCheckIn; // online events: holders check themselves in
    }

    struct Rules {
        address organizer;
        address token;
        uint32 priceCents;
        uint32 capacity;
        uint8 walletLimit;
        uint8 capCode;
        bool giftsAllowed;
        bool selfCheckIn;
        uint16 royaltyBps;
        uint8 attendCode;
        uint24 holdSecs;
        uint32 resaleCutoff;
        uint16 thresholdDays;
        uint32 voluntaryDeadline;
    }

    struct Schedule {
        uint32 saleStart;
        uint32 saleEnd;
        uint32 doorsOpen;
        uint32 start;
        uint32 end;
        uint32 originalStart;
    }

    struct Status {
        uint32 sold; // tickets outstanding (a refund before the start frees the seat)
        uint32 checkedIn;
        uint32 refunded;
        uint16 delayDays;
        uint8 postponeCount;
        bool cancelled;
        bool paidOut;
        bool partialPaid;
        uint32 refundWindowEnd;
        uint256 escrow; // token units held for this event
        uint256 usedValue; // escrow that belongs to used tickets
    }

    struct Ticket {
        uint64 eventId;
        uint8 doorState; // DoorChip state, bit 0 = used
        uint256 refundValue; // face value + resale royalties paid on this ticket
    }

    struct Listing {
        address seller;
        uint96 price;
    }

    /// @notice An EIP-3009 authorization signed by the payer.
    struct Authorization {
        uint256 validAfter;
        uint256 validBefore;
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    /// @notice A door scan signed by one of the event's staff.
    struct StaffAuth {
        address staff;
        uint64 deadline;
        bytes sig;
    }

    struct Config {
        address factory;
        address circuits;
        ChipRef sale;
        ChipRef resale;
        ChipRef escrow;
        ChipRef door;
        address[] tokens;
        address treasury;
        ITicketArt art;
    }

    // ------------------------------------------------------------------ storage

    FairPassTickets public immutable TICKETS;

    mapping(address => bool) public acceptedToken;
    address[] private _acceptedTokens;

    address public treasury;
    address public pendingTreasury;
    mapping(address => uint256) public feesOwed;

    uint256 public eventCount;
    uint256 public ticketCount;

    mapping(uint256 => Rules) private _rules;
    mapping(uint256 => Schedule) private _schedule;
    mapping(uint256 => Status) private _status;
    mapping(uint256 => string) public titleOf;
    mapping(uint256 => string) private _metadataOf;
    mapping(uint256 => mapping(address => bool)) public isStaff;
    mapping(uint256 => mapping(address => uint16)) public boughtBy;
    mapping(address => uint256[]) private _eventsByOrganizer;

    mapping(uint256 => Ticket) private _tickets;
    mapping(uint256 => Listing) public listingOf;
    uint256[] private _activeListings;
    mapping(uint256 => uint256) private _listingIndex; // ticketId => index + 1

    // ------------------------------------------------------------------ events

    event EventCreated(
        uint256 indexed eventId,
        address indexed organizer,
        address token,
        uint256 price,
        uint32 capacity,
        uint32 start,
        string title
    );
    event MetadataUpdated(uint256 indexed eventId);
    event StaffSet(uint256 indexed eventId, address indexed staff, bool allowed);
    event EventPostponed(uint256 indexed eventId, uint32 newStart, uint32 newEnd, uint16 delayDays);
    event EventCancelled(uint256 indexed eventId);
    event TicketsIssued(uint256 indexed eventId, address indexed buyer, uint256 firstTicketId, uint8 qty, uint256 paid);
    event Listed(uint256 indexed ticketId, address indexed seller, uint256 price);
    event ListingCancelled(uint256 indexed ticketId);
    event Resold(
        uint256 indexed ticketId, address indexed seller, address indexed buyer, uint256 price, uint256 royalty, uint256 fee
    );
    event Gifted(uint256 indexed ticketId, address indexed from, address indexed to);
    event CheckedIn(uint256 indexed ticketId, uint256 indexed eventId, address indexed holder, address by);
    event Refunded(uint256 indexed ticketId, uint256 indexed eventId, address indexed holder, uint256 amount);
    event PayoutReleased(uint256 indexed eventId, address indexed organizer, uint256 amount, uint256 fee, bool full);
    event FeesWithdrawn(address indexed token, address indexed to, uint256 amount);
    event TreasuryTransferStarted(address indexed from, address indexed to);
    event TreasuryTransferred(address indexed from, address indexed to);

    // ------------------------------------------------------------------ errors

    /// @dev Codes are listed in docs/ERRORS.md and mirrored in the app.
    error BadParams(uint8 code);
    error UnknownEvent();
    error NotOrganizer();
    error NotStaff();
    error NotHolder();
    error RuleRejected(uint8 chip);
    error BadQuantity();
    error BadPrice();
    error NotListed();
    error PriceChanged();
    error OwnListing();
    error Expired();
    error BadSignature();
    error TooLate();
    error NothingToPay();
    error FreeEvent();
    error NotTreasury();

    // ------------------------------------------------------------------ constructor

    constructor(Config memory c)
        EIP712("FairPass", "1")
        RuleChips(c.factory, c.circuits, c.sale, c.resale, c.escrow, c.door)
    {
        if (c.treasury == address(0)) revert BadParams(22);
        if (address(c.art) == address(0)) revert BadParams(23);
        for (uint256 i; i < c.tokens.length; ++i) {
            if (IERC20Metadata(c.tokens[i]).decimals() != 6) revert BadParams(24);
            if (!acceptedToken[c.tokens[i]]) {
                acceptedToken[c.tokens[i]] = true;
                _acceptedTokens.push(c.tokens[i]);
            }
        }
        treasury = c.treasury;
        TICKETS = new FairPassTickets(address(this), c.art);
    }

    // ================================================================== organizer

    function createEvent(EventParams memory p, string calldata title, string calldata metadata)
        external
        returns (uint256 eventId)
    {
        return _create(p, title, metadata);
    }

    /// @notice The time slots of a venue (tables, courts, screenings) in one transaction: slot i is the
    ///         template with every date except the sale start moved later by offsets[i] seconds, so
    ///         all slots go on sale together. Each slot is an ordinary event, validated as one.
    function createSlots(EventParams memory p, uint32[] calldata offsets, string calldata title, string calldata metadata)
        external
        returns (uint256 firstId)
    {
        if (offsets.length == 0 || offsets.length > MAX_BATCH) revert BadParams(26);
        firstId = eventCount + 1;
        uint32 prev;
        for (uint256 i; i < offsets.length; ++i) {
            uint32 d = offsets[i] - prev;
            prev = offsets[i];
            p.saleEnd += d;
            p.doorsOpen += d;
            p.start += d;
            p.end += d;
            if (p.voluntaryDeadline != 0) p.voluntaryDeadline += d;
            _create(p, title, metadata);
        }
    }

    function _create(EventParams memory p, string calldata title, string calldata metadata)
        private
        returns (uint256 eventId)
    {
        _validate(p, title, metadata);
        eventId = ++eventCount;
        _rules[eventId] = Rules({
            organizer: msg.sender,
            token: p.token,
            priceCents: uint32(p.price / CENT),
            capacity: p.capacity,
            walletLimit: p.walletLimit,
            capCode: p.capCode,
            giftsAllowed: p.giftsAllowed,
            selfCheckIn: p.selfCheckIn,
            royaltyBps: p.royaltyBps,
            attendCode: p.attendCode,
            holdSecs: p.holdSecs,
            resaleCutoff: p.resaleCutoff,
            thresholdDays: p.thresholdDays,
            voluntaryDeadline: p.voluntaryDeadline
        });
        _schedule[eventId] = Schedule({
            saleStart: p.saleStart,
            saleEnd: p.saleEnd,
            doorsOpen: p.doorsOpen,
            start: p.start,
            end: p.end,
            originalStart: p.start
        });
        titleOf[eventId] = title;
        _metadataOf[eventId] = metadata;
        _eventsByOrganizer[msg.sender].push(eventId);
        emit EventCreated(eventId, msg.sender, p.token, p.price, p.capacity, p.start, title);
    }

    function _validate(EventParams memory p, string calldata title, string calldata metadata) private view {
        if (bytes(title).length == 0 || bytes(title).length > MAX_TITLE) revert BadParams(1);
        if (bytes(metadata).length > MAX_METADATA) revert BadParams(2);
        if (p.token == address(0)) {
            if (p.price != 0) revert BadParams(5);
            if (p.royaltyBps != 0) revert BadParams(6);
        } else {
            if (!acceptedToken[p.token]) revert BadParams(3);
            if (p.price == 0 || p.price % CENT != 0 || p.price / CENT > type(uint32).max) revert BadParams(4);
        }
        if (p.capacity == 0 || p.capacity > MAX_CAPACITY) revert BadParams(7);
        if (p.saleStart >= p.saleEnd) revert BadParams(8);
        if (p.saleEnd > p.start) revert BadParams(9);
        if (p.start >= p.end || p.end - p.start > MAX_DURATION) revert BadParams(10);
        if (p.doorsOpen >= p.end || uint256(p.doorsOpen) + 1 days < p.start) revert BadParams(11);
        if (p.end <= block.timestamp || p.end > MAX_TIME) revert BadParams(12);
        if (p.capCode > 7) revert BadParams(13);
        if (p.resaleCutoff > p.start) revert BadParams(14);
        if (p.royaltyBps > MAX_ROYALTY_BPS) revert BadParams(15);
        if (p.holdSecs < MIN_HOLD || p.holdSecs > MAX_HOLD) revert BadParams(16);
        if (p.attendCode > 7) revert BadParams(17);
        if (p.voluntaryDeadline != 0 && p.voluntaryDeadline >= p.start) revert BadParams(18);
        if (p.thresholdDays > MAX_THRESHOLD_DAYS) revert BadParams(25);
    }

    function updateMetadata(uint256 eventId, string calldata metadata) external {
        _onlyOrganizer(eventId);
        if (bytes(metadata).length > MAX_METADATA) revert BadParams(2);
        if (block.timestamp > _schedule[eventId].end) revert TooLate();
        _metadataOf[eventId] = metadata;
        emit MetadataUpdated(eventId);
    }

    function setStaff(uint256 eventId, address staff, bool allowed) external {
        _onlyOrganizer(eventId);
        isStaff[eventId][staff] = allowed;
        emit StaffSet(eventId, staff, allowed);
    }

    /// @notice Move the event later. A delay of at least `thresholdDays` (fixed at creation)
    ///         lets every holder of an unused ticket refund until the new start.
    function postpone(uint256 eventId, uint32 newStart, uint32 newEnd, uint32 newDoorsOpen, uint32 newSaleEnd)
        external
    {
        _onlyOrganizer(eventId);
        Schedule storage s = _schedule[eventId];
        Status storage st = _status[eventId];
        // Once doors open, people may already be inside: postponing would strand them.
        if (st.cancelled || block.timestamp >= s.start || block.timestamp >= s.doorsOpen) revert TooLate();
        if (st.postponeCount >= MAX_POSTPONES) revert BadParams(19);
        if (newStart <= s.start || newEnd <= newStart || newEnd - newStart > MAX_DURATION) revert BadParams(10);
        if (newDoorsOpen >= newEnd || uint256(newDoorsOpen) + 1 days < newStart) revert BadParams(11);
        if (newSaleEnd < s.saleEnd || newSaleEnd > newStart) revert BadParams(8);
        // Never earlier than before: the end (and so the payout hold) and the doors only move later.
        if (newEnd < s.end || newDoorsOpen < s.doorsOpen) revert BadParams(10);
        if (newEnd > MAX_TIME || newStart > uint256(s.originalStart) + 365 days) revert BadParams(10);
        uint256 delay = (uint256(newStart - s.originalStart) + 1 days - 1) / 1 days;
        st.delayDays = delay > type(uint16).max ? type(uint16).max : uint16(delay);
        st.refundWindowEnd = newStart;
        st.postponeCount += 1;
        s.start = newStart;
        s.end = newEnd;
        s.doorsOpen = newDoorsOpen;
        s.saleEnd = newSaleEnd;
        emit EventPostponed(eventId, newStart, newEnd, st.delayDays);
    }

    /// @notice Cancel the event. Every ticket, used or not, becomes refundable in full.
    function cancel(uint256 eventId) external {
        _onlyOrganizer(eventId);
        Status storage st = _status[eventId];
        if (st.cancelled || st.paidOut || st.partialPaid) revert TooLate();
        st.cancelled = true;
        emit EventCancelled(eventId);
    }

    /// @notice Pays the organizer whatever the EscrowChip allows. Anyone may trigger it; only the
    ///         organizer may name another recipient (`to`), e.g. if its own address is frozen.
    function releasePayout(uint256 eventId, address to) external nonReentrant {
        Rules storage r = _rules[eventId];
        if (r.organizer == address(0)) revert UnknownEvent();
        Status storage st = _status[eventId];
        if (st.paidOut) revert TooLate();
        (bool release,, bool partialPay) = _escrow(_escrowIn(eventId, false));
        uint256 amount;
        bool full;
        if (release) {
            amount = st.escrow;
            st.escrow = 0;
            st.paidOut = true;
            full = true;
        } else if (partialPay && !st.partialPaid) {
            amount = st.usedValue;
            st.escrow -= amount;
            st.partialPaid = true;
        } else {
            revert RuleRejected(CHIP_ESCROW);
        }
        if (amount == 0) revert NothingToPay();
        uint256 fee = (amount * PLATFORM_FEE_BPS) / 10_000;
        feesOwed[r.token] += fee;
        address payee = msg.sender == r.organizer && to != address(0) ? to : r.organizer;
        IERC20(r.token).safeTransfer(payee, amount - fee);
        emit PayoutReleased(eventId, payee, amount - fee, fee, full);
    }

    // ================================================================== primary sale

    /// @notice Buy (or, for free events, claim) tickets, paying with an ERC-20 approval.
    function buy(uint256 eventId, uint8 qty) external nonReentrant returns (uint256 firstTicketId) {
        uint256 cost;
        (firstTicketId, cost) = _issue(eventId, msg.sender, qty);
        if (cost > 0) IERC20(_rules[eventId].token).safeTransferFrom(msg.sender, address(this), cost);
    }

    /// @notice Gasless purchase. The buyer signs an EIP-3009 `ReceiveWithAuthorization` for the
    ///         exact cost whose nonce commits to (chain, this contract, event, quantity, buyer,
    ///         salt), so whoever submits it cannot redirect the payment.
    function buyWithAuthorization(uint256 eventId, uint8 qty, address buyer, bytes32 salt, Authorization calldata auth)
        external
        nonReentrant
        returns (uint256 firstTicketId)
    {
        uint256 cost;
        (firstTicketId, cost) = _issue(eventId, buyer, qty);
        if (cost == 0) revert FreeEvent();
        _pull(_rules[eventId].token, buyer, cost, buyNonce(eventId, qty, buyer, salt), auth);
    }

    /// @notice Gasless claim of free tickets with the buyer's EIP-712 signature.
    function claimBySig(uint256 eventId, uint8 qty, address buyer, uint64 deadline, bytes calldata sig)
        external
        nonReentrant
        returns (uint256 firstTicketId)
    {
        if (_rules[eventId].token != address(0)) revert BadPrice();
        _checkSig(
            buyer, keccak256(abi.encode(CLAIM_TYPEHASH, eventId, qty, buyer, _useNonce(buyer), deadline)), deadline, sig
        );
        (firstTicketId,) = _issue(eventId, buyer, qty);
    }

    function buyNonce(uint256 eventId, uint8 qty, address buyer, bytes32 salt) public view returns (bytes32) {
        return keccak256(abi.encode(BUY_TAG, block.chainid, address(this), eventId, qty, buyer, salt));
    }

    function _issue(uint256 eventId, address buyer, uint8 qty) private returns (uint256 firstId, uint256 cost) {
        Rules storage r = _rules[eventId];
        if (r.organizer == address(0)) revert UnknownEvent();
        if (qty == 0 || qty > MAX_PER_TX) revert BadQuantity();
        if (buyer == address(0)) revert BadParams(20);
        if (!_saleAllows(_saleIn(eventId, buyer, qty))) revert RuleRejected(CHIP_SALE);

        Status storage st = _status[eventId];
        uint256 price = uint256(r.priceCents) * CENT;
        cost = price * qty;
        boughtBy[eventId][buyer] += qty;
        st.sold += qty;
        st.escrow += cost;
        firstId = ticketCount + 1;
        for (uint256 i; i < qty; ++i) {
            uint256 id = ++ticketCount;
            _tickets[id] = Ticket({eventId: uint64(eventId), doorState: 0, refundValue: price});
            TICKETS.mint(buyer, id);
        }
        emit TicketsIssued(eventId, buyer, firstId, qty, cost);
    }

    function _pull(address token, address from, uint256 amount, bytes32 nonce, Authorization calldata a) private {
        IERC3009(token).receiveWithAuthorization(from, address(this), amount, a.validAfter, a.validBefore, nonce, a.v, a.r, a.s);
    }

    // ================================================================== resale market

    function list(uint256 ticketId, uint256 price) external {
        _list(ticketId, msg.sender, price);
    }

    function listBySig(uint256 ticketId, uint256 price, uint64 deadline, bytes calldata sig) external {
        address holder = TICKETS.ownerOf(ticketId);
        _checkSig(
            holder, keccak256(abi.encode(LIST_TYPEHASH, ticketId, price, _useNonce(holder), deadline)), deadline, sig
        );
        _list(ticketId, holder, price);
    }

    function cancelListing(uint256 ticketId) external {
        if (listingOf[ticketId].seller != msg.sender) revert NotHolder();
        _delist(ticketId);
    }

    function cancelListingBySig(uint256 ticketId, uint64 deadline, bytes calldata sig) external {
        address seller = listingOf[ticketId].seller;
        if (seller == address(0)) revert NotListed();
        _checkSig(
            seller, keccak256(abi.encode(CANCEL_LISTING_TYPEHASH, ticketId, _useNonce(seller), deadline)), deadline, sig
        );
        _delist(ticketId);
    }

    function _list(uint256 ticketId, address seller, uint256 price) private {
        if (TICKETS.ownerOf(ticketId) != seller) revert NotHolder();
        if (_rules[_tickets[ticketId].eventId].token == address(0)) revert FreeEvent();
        if (!_priceOk(price)) revert BadPrice();
        if (!_resaleAllows(_resaleIn(ticketId, uint32(price / CENT), false))) revert RuleRejected(CHIP_RESALE);
        listingOf[ticketId] = Listing({seller: seller, price: uint96(price)});
        if (_listingIndex[ticketId] == 0) {
            _activeListings.push(ticketId);
            _listingIndex[ticketId] = _activeListings.length;
        }
        emit Listed(ticketId, seller, price);
    }

    function _delist(uint256 ticketId) private {
        uint256 idx = _listingIndex[ticketId];
        if (idx == 0) return;
        uint256 last = _activeListings[_activeListings.length - 1];
        _activeListings[idx - 1] = last;
        _listingIndex[last] = idx;
        _activeListings.pop();
        delete _listingIndex[ticketId];
        delete listingOf[ticketId];
        emit ListingCancelled(ticketId);
    }

    /// @notice Buy a listed ticket, paying with an ERC-20 approval.
    function buyResale(uint256 ticketId, uint256 expectedPrice) external nonReentrant {
        (address token, address seller, uint256 sellerAmount) = _settleResale(ticketId, msg.sender, expectedPrice);
        IERC20(token).safeTransferFrom(msg.sender, address(this), expectedPrice);
        IERC20(token).safeTransfer(seller, sellerAmount);
    }

    /// @notice Gasless resale purchase via EIP-3009; the nonce commits to (ticket, price, buyer, salt).
    function buyResaleWithAuthorization(
        uint256 ticketId,
        address buyer,
        uint256 price,
        bytes32 salt,
        Authorization calldata auth
    ) external nonReentrant {
        (address token, address seller, uint256 sellerAmount) = _settleResale(ticketId, buyer, price);
        _pull(token, buyer, price, resaleNonce(ticketId, price, buyer, salt), auth);
        IERC20(token).safeTransfer(seller, sellerAmount);
    }

    function resaleNonce(uint256 ticketId, uint256 price, address buyer, bytes32 salt) public view returns (bytes32) {
        return keccak256(abi.encode(RESALE_TAG, block.chainid, address(this), ticketId, price, buyer, salt));
    }

    function _settleResale(uint256 ticketId, address buyer, uint256 price)
        private
        returns (address token, address seller, uint256 sellerAmount)
    {
        Listing memory l = listingOf[ticketId];
        if (l.seller == address(0)) revert NotListed();
        if (l.price != price) revert PriceChanged();
        if (TICKETS.ownerOf(ticketId) != l.seller) revert NotListed();
        if (buyer == l.seller) revert OwnListing();
        if (buyer == address(0)) revert BadParams(20);
        // Re-checked at purchase: the resale deadline may have passed or the event been cancelled.
        if (!_resaleAllows(_resaleIn(ticketId, uint32(price / CENT), false))) revert RuleRejected(CHIP_RESALE);

        Ticket storage t = _tickets[ticketId];
        Rules storage r = _rules[t.eventId];
        token = r.token;
        seller = l.seller;
        uint256 fee = (price * RESALE_FEE_BPS) / 10_000;
        uint256 royalty = (price * r.royaltyBps) / 10_000;
        sellerAmount = price - fee - royalty;

        _delist(ticketId);
        feesOwed[token] += fee;
        _status[t.eventId].escrow += royalty;
        t.refundValue += royalty;
        TICKETS.move(seller, buyer, ticketId);
        emit Resold(ticketId, seller, buyer, price, royalty, fee);
    }

    // ================================================================== gifts

    function gift(uint256 ticketId, address to) external {
        _gift(ticketId, msg.sender, to);
    }

    function giftBySig(uint256 ticketId, address to, uint64 deadline, bytes calldata sig) external {
        address holder = TICKETS.ownerOf(ticketId);
        _checkSig(holder, keccak256(abi.encode(GIFT_TYPEHASH, ticketId, to, _useNonce(holder), deadline)), deadline, sig);
        _gift(ticketId, holder, to);
    }

    function _gift(uint256 ticketId, address from, address to) private {
        if (TICKETS.ownerOf(ticketId) != from) revert NotHolder();
        if (to == address(0) || to == from) revert BadParams(21);
        if (!_resaleAllows(_resaleIn(ticketId, 0, true))) revert RuleRejected(CHIP_RESALE);
        _delist(ticketId);
        TICKETS.move(from, to, ticketId);
        emit Gifted(ticketId, from, to);
    }

    // ================================================================== door

    /// @notice Check a ticket in. The holder's signed pass is always required, so nobody can use
    ///         a ticket they do not hold. Staff submit it (anyone may, for self-check-in events).
    function checkIn(uint256 ticketId, uint64 validUntil, bytes calldata holderSig) external {
        uint256 eventId = _tickets[ticketId].eventId;
        if (!_rules[eventId].selfCheckIn && !_isStaff(eventId, msg.sender)) revert NotStaff();
        _checkIn(ticketId, eventId, validUntil, holderSig, msg.sender);
    }

    /// @notice Relayed door scan: a staff member signs the scan and a relayer pays the gas.
    function checkInBySig(uint256 ticketId, uint64 validUntil, bytes calldata holderSig, StaffAuth calldata staff)
        external
    {
        uint256 eventId = _tickets[ticketId].eventId;
        if (!_isStaff(eventId, staff.staff)) revert NotStaff();
        _checkSig(
            staff.staff,
            keccak256(abi.encode(STAFF_TYPEHASH, ticketId, validUntil, staff.deadline)),
            staff.deadline,
            staff.sig
        );
        _checkIn(ticketId, eventId, validUntil, holderSig, staff.staff);
    }

    function _checkIn(uint256 ticketId, uint256 eventId, uint64 validUntil, bytes calldata holderSig, address by)
        private
    {
        address holder = TICKETS.ownerOf(ticketId);
        // Door passes are short-lived and must be signed by the holder's own key (no ERC-1271):
        // a contract "ticket vault" can never enter, so selling vault ownership cannot dodge the
        // resale cap, and a copied QR expires minutes after it was made.
        if (validUntil < block.timestamp || validUntil > block.timestamp + PASS_TTL) revert Expired();
        (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecover(
            _hashTypedDataV4(keccak256(abi.encode(PASS_TYPEHASH, ticketId, validUntil))), holderSig
        );
        if (err != ECDSA.RecoverError.NoError || signer != holder) revert BadSignature();
        Ticket storage t = _tickets[ticketId];
        (bool admit, uint8 newState) = _door(_doorIn(eventId), t.doorState);
        if (!admit) revert RuleRejected(CHIP_DOOR);
        Status storage st = _status[eventId];
        t.doorState = newState;
        st.checkedIn += 1;
        st.usedValue += t.refundValue;
        _delist(ticketId);
        emit CheckedIn(ticketId, eventId, holder, by);
    }

    // ================================================================== refunds

    function refund(uint256 ticketId) external nonReentrant {
        if (TICKETS.ownerOf(ticketId) != msg.sender) revert NotHolder();
        _refund(ticketId, msg.sender);
    }

    function refundBySig(uint256 ticketId, uint64 deadline, bytes calldata sig) external nonReentrant {
        address holder = TICKETS.ownerOf(ticketId);
        _checkSig(holder, keccak256(abi.encode(REFUND_TYPEHASH, ticketId, _useNonce(holder), deadline)), deadline, sig);
        _refund(ticketId, holder);
    }

    function _refund(uint256 ticketId, address holder) private {
        Ticket memory t = _tickets[ticketId];
        uint256 eventId = t.eventId;
        Rules storage r = _rules[eventId];
        if (r.token == address(0)) revert FreeEvent();
        Status storage st = _status[eventId];
        if (st.paidOut) revert TooLate();
        (, bool ok,) = _escrow(_escrowIn(eventId, t.doorState & 1 == 1));
        if (!ok) revert RuleRejected(CHIP_ESCROW);

        uint256 amount = t.refundValue;
        if (block.timestamp < _schedule[eventId].start) st.sold -= 1; // the seat can be sold again
        st.refunded += 1;
        st.escrow -= amount;
        _delist(ticketId);
        delete _tickets[ticketId];
        TICKETS.burn(ticketId);
        IERC20(r.token).safeTransfer(holder, amount);
        emit Refunded(ticketId, eventId, holder, amount);
    }

    // ================================================================== treasury

    function withdrawFees(address token) external nonReentrant {
        uint256 amount = feesOwed[token];
        if (amount == 0) revert NothingToPay();
        feesOwed[token] = 0;
        IERC20(token).safeTransfer(treasury, amount);
        emit FeesWithdrawn(token, treasury, amount);
    }

    function transferTreasury(address next) external {
        if (msg.sender != treasury) revert NotTreasury();
        pendingTreasury = next;
        emit TreasuryTransferStarted(treasury, next);
    }

    function acceptTreasury() external {
        if (msg.sender != pendingTreasury) revert NotTreasury();
        emit TreasuryTransferred(treasury, msg.sender);
        treasury = msg.sender;
        pendingTreasury = address(0);
    }

    // ================================================================== rule previews (free reads)
    // Each preview runs the same chip with the same inputs the real action would use.

    function previewSale(uint256 eventId, uint8 qty, address buyer) external view returns (bool) {
        if (_rules[eventId].organizer == address(0)) revert UnknownEvent();
        return _saleAllows(_saleIn(eventId, buyer, qty));
    }

    /// @notice "Test the rules": would the ResaleChip accept reselling an unused ticket for this
    ///         event at `price` (token units) right now?
    function previewResalePrice(uint256 eventId, uint256 price) external view returns (bool) {
        if (_rules[eventId].organizer == address(0)) revert UnknownEvent();
        if (!_priceOk(price)) return false;
        return _resaleAllows(_resaleInFor(eventId, uint32(price / CENT), false, false));
    }

    function previewRefund(uint256 ticketId) external view returns (bool) {
        TICKETS.ownerOf(ticketId);
        Ticket storage t = _tickets[ticketId];
        if (_status[t.eventId].paidOut || _rules[t.eventId].token == address(0)) return false;
        (, bool ok,) = _escrow(_escrowIn(t.eventId, t.doorState & 1 == 1));
        return ok;
    }

    function previewPayout(uint256 eventId) external view returns (bool release, bool partialPay) {
        if (_rules[eventId].organizer == address(0)) revert UnknownEvent();
        Status storage st = _status[eventId];
        if (st.paidOut) return (false, false);
        (release,, partialPay) = _escrow(_escrowIn(eventId, false));
        if (st.partialPaid) partialPay = false;
    }

    function previewDoor(uint256 ticketId) external view returns (bool admit) {
        TICKETS.ownerOf(ticketId);
        (admit,) = _door(_doorIn(_tickets[ticketId].eventId), _tickets[ticketId].doorState);
    }

    // ================================================================== views

    function getEvent(uint256 eventId)
        external
        view
        returns (
            Rules memory rules,
            Schedule memory schedule,
            Status memory status,
            string memory title,
            string memory metadata
        )
    {
        rules = _rules[eventId];
        if (rules.organizer == address(0)) revert UnknownEvent();
        return (rules, _schedule[eventId], _status[eventId], titleOf[eventId], _metadataOf[eventId]);
    }

    function startOf(uint256 eventId) external view returns (uint32 start, bool cancelled) {
        return (_schedule[eventId].start, _status[eventId].cancelled);
    }

    function getTicket(uint256 ticketId)
        external
        view
        returns (uint256 eventId, address holder, uint256 refundValue, bool used, uint256 listedPrice)
    {
        holder = TICKETS.ownerOf(ticketId);
        Ticket storage t = _tickets[ticketId];
        return (t.eventId, holder, t.refundValue, t.doorState & 1 == 1, listingOf[ticketId].price);
    }

    function eventsOf(address organizer) external view returns (uint256[] memory) {
        return _eventsByOrganizer[organizer];
    }

    function activeListings(uint256 offset, uint256 limit) external view returns (uint256[] memory ids, uint256 total) {
        total = _activeListings.length;
        if (offset >= total) return (new uint256[](0), total);
        uint256 n = total - offset < limit ? total - offset : limit;
        ids = new uint256[](n);
        for (uint256 i; i < n; ++i) {
            ids[i] = _activeListings[offset + i];
        }
    }

    function acceptedTokens() external view returns (address[] memory) {
        return _acceptedTokens;
    }

    // ================================================================== internals

    function _priceOk(uint256 price) private pure returns (bool) {
        return price != 0 && price % CENT == 0 && price / CENT <= type(uint32).max;
    }

    function _onlyOrganizer(uint256 eventId) private view {
        address o = _rules[eventId].organizer;
        if (o == address(0)) revert UnknownEvent();
        if (o != msg.sender) revert NotOrganizer();
    }

    function _isStaff(uint256 eventId, address who) private view returns (bool) {
        return who == _rules[eventId].organizer || isStaff[eventId][who];
    }

    function _checkSig(address signer, bytes32 structHash, uint64 deadline, bytes calldata sig) private view {
        if (block.timestamp > deadline) revert Expired();
        if (!SignatureChecker.isValidSignatureNow(signer, _hashTypedDataV4(structHash), sig)) revert BadSignature();
    }

    function _saleIn(uint256 eventId, address buyer, uint8 qty) private view returns (SaleIn memory) {
        Rules storage r = _rules[eventId];
        Schedule storage s = _schedule[eventId];
        Status storage st = _status[eventId];
        uint16 bought = boughtBy[eventId][buyer];
        return SaleIn({
            nowTs: uint32(block.timestamp),
            saleStart: s.saleStart,
            saleEnd: s.saleEnd,
            sold: st.sold,
            capacity: r.capacity,
            qty: qty,
            walletBought: bought > type(uint8).max ? type(uint8).max : uint8(bought),
            walletLimit: r.walletLimit,
            cancelled: st.cancelled
        });
    }

    function _resaleIn(uint256 ticketId, uint32 priceCents, bool isGift) private view returns (ResaleIn memory) {
        Ticket storage t = _tickets[ticketId];
        return _resaleInFor(t.eventId, priceCents, isGift, t.doorState & 1 == 1);
    }

    function _resaleInFor(uint256 eventId, uint32 priceCents, bool isGift, bool used)
        private
        view
        returns (ResaleIn memory)
    {
        Rules storage r = _rules[eventId];
        return ResaleIn({
            price: priceCents,
            face: r.priceCents,
            capCode: r.capCode,
            isGift: isGift,
            giftsAllowed: r.giftsAllowed,
            nowTs: uint32(block.timestamp),
            resaleDeadline: _schedule[eventId].start - r.resaleCutoff,
            used: used,
            cancelled: _status[eventId].cancelled
        });
    }

    function _escrowIn(uint256 eventId, bool used) private view returns (EscrowIn memory) {
        Rules storage r = _rules[eventId];
        Status storage st = _status[eventId];
        return EscrowIn({
            nowTs: uint32(block.timestamp),
            eventEnd: _schedule[eventId].end,
            holdSecs: r.holdSecs,
            sold: st.sold,
            checkedIn: st.checkedIn,
            attendCode: r.attendCode,
            cancelled: st.cancelled,
            delayDays: st.delayDays,
            thresholdDays: r.thresholdDays,
            refundWindowEnd: st.refundWindowEnd,
            voluntaryDeadline: r.voluntaryDeadline,
            used: used
        });
    }

    function _doorIn(uint256 eventId) private view returns (DoorIn memory) {
        Schedule storage s = _schedule[eventId];
        return DoorIn({
            scan: true,
            nowTs: uint32(block.timestamp),
            doorsOpen: s.doorsOpen,
            doorsClose: s.end,
            cancelled: _status[eventId].cancelled
        });
    }
}
