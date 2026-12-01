// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ERC721Enumerable} from "@openzeppelin/contracts/token/ERC721/extensions/ERC721Enumerable.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {ITicketArt} from "./interfaces/ITicketArt.sol";

/// @title FairPassTickets
/// @notice The ERC-721 ticket token. Only the FairPass core (which deploys this contract) can
///         mint, burn or move tickets, and it only does so after a TapeOut rule chip says yes.
///         Ordinary transfers and approvals are disabled, so a ticket cannot be sold around the
///         resale cap through an outside marketplace.
contract FairPassTickets is ERC721Enumerable {
    address public immutable CORE;
    ITicketArt public immutable ART;

    error OnlyCore();
    error TransfersLocked();

    constructor(address core, ITicketArt art) ERC721("FairPass Ticket", "FPASS") {
        CORE = core;
        ART = art;
    }

    modifier onlyCore() {
        if (msg.sender != CORE) revert OnlyCore();
        _;
    }

    function mint(address to, uint256 ticketId) external onlyCore {
        _mint(to, ticketId);
    }

    function burn(uint256 ticketId) external onlyCore {
        _burn(ticketId);
    }

    function move(address from, address to, uint256 ticketId) external onlyCore {
        _transfer(from, to, ticketId);
    }

    function ticketsOf(address holder) external view returns (uint256[] memory ids) {
        uint256 n = balanceOf(holder);
        ids = new uint256[](n);
        for (uint256 i; i < n; ++i) {
            ids[i] = tokenOfOwnerByIndex(holder, i);
        }
    }

    function tokenURI(uint256 ticketId) public view override returns (string memory) {
        _requireOwned(ticketId);
        return ART.tokenURI(CORE, ticketId);
    }

    // ------------------------------------------------------------------ transfers are rule-bound

    function approve(address, uint256) public pure override(ERC721, IERC721) {
        revert TransfersLocked();
    }

    function setApprovalForAll(address, bool) public pure override(ERC721, IERC721) {
        revert TransfersLocked();
    }

    /// @dev Also blocks both safeTransferFrom variants, which route through transferFrom.
    function transferFrom(address, address, uint256) public pure override(ERC721, IERC721) {
        revert TransfersLocked();
    }
}
