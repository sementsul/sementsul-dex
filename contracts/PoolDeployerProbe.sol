// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// MEASUREMENT ONLY - not deployed, not wired into the live factory.
// Purpose: prove how much of the factory's 24,517 bytes is the embedded pool
// creation code, by moving that code into a separate contract.

import {SementsulV3Pool} from "./SementsulV3.sol";

contract PoolDeployerProbe {
    address public immutable factory;

    constructor() {
        factory = msg.sender;
    }

    function deploy(address token0, address token1, uint24 fee) external returns (address pool) {
        require(msg.sender == factory, "Sementsul: FORBIDDEN");
        pool = address(new SementsulV3Pool{salt: keccak256(abi.encode(token0, token1, fee))}());
    }

    /// @notice the same CREATE2 address the factory can compute, but anchored
    /// to this contract's address instead of the factory's.
    function poolFor(address token0, address token1, uint24 fee) external view returns (address) {
        bytes32 salt = keccak256(abi.encode(token0, token1, fee));
        return address(
            uint160(
                uint256(
                    keccak256(
                        abi.encodePacked(hex"ff", address(this), salt, keccak256(type(SementsulV3Pool).creationCode))
                    )
                )
            )
        );
    }
}