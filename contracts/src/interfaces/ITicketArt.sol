// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface ITicketArt {
    /// @notice Renders metadata for ticket `ticketId` of the FairPass core at `core`.
    function tokenURI(address core, uint256 ticketId) external view returns (string memory);
}
