// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice A TapeOut processor's circuits contract (ERC-721 of circuits, TAP-02 evaluation).
interface ITapeOutCircuits {
    function eval(uint256 id, bytes calldata inputs) external view returns (bytes memory outputs);

    function step(uint256 id, bytes calldata state, bytes calldata inputs)
        external
        view
        returns (bytes memory newState, bytes memory outputs);

    function netlist(uint256 id) external view returns (bytes memory);

    function circuitInfo(uint256 id) external view returns (uint32 nIn, uint32 nOut, uint32 nState, uint32 gateCount);
}

/// @notice The TapeOut processor factory.
interface ITapeOutFactory {
    function isCPU(address circuits) external view returns (bool);
}
