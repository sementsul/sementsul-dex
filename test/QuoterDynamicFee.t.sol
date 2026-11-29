// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {SementsulV3Factory, SementsulV3Pool} from "../contracts/SementsulV3.sol";
import {SementsulV3Quoter} from "../contracts/SementsulV3Quoter.sol";

/// @notice One question only: with the dynamic fee switched ON, does the
///         quoter return the same number the swap actually delivers?
///
/// This matters because we are about to rely on the quoter for aggregator
/// integration, and the quoter works by calling the real swap and catching the
/// revert. If the fee depends on state that the quoter does not reproduce, the
/// quote silently diverges and every routed trade reverts on slippage.

contract MiniERC20 {
    string public name;
    string public symbol;
    uint8 public constant decimals = 18;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    constructor(string memory n, string memory s) {
        name = n;
        symbol = s;
    }

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        require(balanceOf[msg.sender] >= amount, "balance");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        require(balanceOf[from] >= amount, "balance");
        require(allowance[from][msg.sender] >= amount, "allowance");
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}

contract QuoterDynamicFeeTest is Test {
    SementsulV3Factory factory;
    SementsulV3Pool pool;
    SementsulV3Quoter quoter;
    MiniERC20 tokenA;
    MiniERC20 tokenB;

    address alice = address(0xA11CE);
    address admin = address(this);

    uint24 constant FEE = 500;

    function setUp() public {
        tokenA = new MiniERC20("A", "A");
        tokenB = new MiniERC20("B", "B");

        uint24[] memory fees = new uint24[](1);
        fees[0] = FEE;
        int24[] memory spacings = new int24[](1);
        spacings[0] = 10;

        factory = new SementsulV3Factory(fees, spacings, admin);
        address p = factory.createPool(address(tokenA), address(tokenB), FEE);
        pool = SementsulV3Pool(p);
        pool.initializePrice(1 << 96);
        quoter = new SementsulV3Quoter(address(factory), address(0xBEEF));

        tokenA.mint(alice, 1_000_000 ether);
        tokenB.mint(alice, 1_000_000 ether);

        vm.startPrank(alice);
        tokenA.approve(address(pool), type(uint256).max);
        tokenB.approve(address(pool), type(uint256).max);
        pool.mint(alice, -6000, 6000, 100_000 ether);
        vm.stopPrank();
    }

    /// @dev The quoter reverts with the deltas encoded; this decodes them.
    function _quote(address tokenIn, address tokenOut, uint256 amountIn) internal returns (uint256) {
        bytes memory path = abi.encodePacked(tokenIn, FEE, tokenOut);
        try quoter.quoteExactInput(path, amountIn) returns (uint256 out) {
            return out;
        } catch (bytes memory reason) {
            // QuoterError(uint256 amountOut, uint256 gasEstimate) style, or
            // plain revert from the pool. Either way this test only cares
            // whether the value matches, so a revert is a failure.
            revert(string(abi.encodePacked("quote reverted: ", reason)));
        }
    }

    function _swap(address who, address tokenIn, address tokenOut, uint256 amountIn) internal returns (uint256 out) {
        MiniERC20(tokenIn).mint(who, amountIn);
        vm.startPrank(who);
        MiniERC20(tokenIn).approve(address(pool), amountIn);
        bool zeroForOne = tokenIn == pool.token0();
        (int256 a0, int256 a1) = pool.swap(
            who,
            zeroForOne,
            int256(amountIn),
            zeroForOne ? 4295128740 : 1461446703485210103287273052203988822378723970341,
            ""
        );
        vm.stopPrank();
        out = uint256(-(zeroForOne ? a1 : a0));
        require(tokenOut != address(0), "");
    }

    function test_quoteMatchesSwapWithDynamicFeeOff() public {
        uint256 amountIn = 1 ether;
        uint256 quoted = _quote(address(tokenA), address(tokenB), amountIn);
        uint256 actual = _swap(alice, address(tokenA), address(tokenB), amountIn);
        assertEq(quoted, actual, "quote must equal execution with boost off");
    }

    function test_quoteMatchesSwapWithDynamicFeeOn() public {
        pool.setDynamicFee(1e6); // boost = 1e6 -> fee scales with size
        assertEq(pool.dynamicFeeBoost(), 1e6, "boost should be set");

        uint256 amountIn = 1 ether;
        uint256 quoted = _quote(address(tokenA), address(tokenB), amountIn);
        uint256 actual = _swap(alice, address(tokenA), address(tokenB), amountIn);
        assertEq(quoted, actual, "quote must equal execution with boost on");
    }

    function test_quoteMatchesSwapForLargeSizedSwapWithBoost() public {
        pool.setDynamicFee(19e6);
        // deliberately large relative to liquidity: this is where the boost bites
        uint256 amountIn = 50_000 ether;
        uint256 quoted = _quote(address(tokenA), address(tokenB), amountIn);
        uint256 actual = _swap(alice, address(tokenA), address(tokenB), amountIn);
        assertEq(quoted, actual, "quote must track the boosted fee");
    }

    function testFuzz_quoteAlwaysMatchesExecution(uint256 amountIn, uint256 boost) public {
        amountIn = bound(amountIn, 1e9, 200_000 ether);
        boost = bound(boost, 0, 19e6);
        pool.setDynamicFee(boost);

        uint256 quoted = _quote(address(tokenA), address(tokenB), amountIn);
        uint256 actual = _swap(alice, address(tokenA), address(tokenB), amountIn);
        assertEq(quoted, actual, "quote drift at any size/boost");
    }
}