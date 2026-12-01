// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "forge-std/Test.sol";
import {SementsulV3Factory, SementsulV3Pool} from "../contracts/SementsulV3.sol";
import {SementsulSwapRouter} from "../contracts/SementsulSwapRouter.sol";
import {ExactInputSingleParams, ExactOutputSingleParams} from "../contracts/SementsulSwapRouter.sol";

contract LtToken {
    string public name = "T";
    string public symbol = "T";
    uint8 public decimals = 18;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 a) external {
        balanceOf[to] += a;
    }

    function approve(address sp, uint256 a) external returns (bool) {
        allowance[msg.sender][sp] = a;
        return true;
    }

    function transfer(address to, uint256 a) external returns (bool) {
        balanceOf[msg.sender] -= a;
        balanceOf[to] += a;
        return true;
    }

    function transferFrom(address from, address to, uint256 a) external returns (bool) {
        allowance[from][msg.sender] -= a;
        balanceOf[from] -= a;
        balanceOf[to] += a;
        return true;
    }
}

/// @notice A price limit pointed the wrong way must fail with a clear reason.
///
/// When a caller passes a sqrtPriceLimitX96 that is on the wrong side of the
/// current price, the pool rejects it with 'SEM: P_LIMIT'. That message says
/// nothing about which input was wrong, so a router user sees an opaque revert
/// from deep inside the stack. The router now rejects it up front with
/// LIMIT_WRONG_SIDE, which names the actual mistake.
contract LimitDirectionTest is Test {
    SementsulV3Factory factory;
    SementsulV3Pool pool;
    SementsulSwapRouter router;
    LtToken tA;
    LtToken tB;

    uint24 constant FEE = 500;
    int24 constant SPACING = 10;
    int24 constant LOWER = -6000;
    int24 constant UPPER = 6000;
    uint160 constant P = 79228162514264337593543950336; // 1:1

    address lp = address(0xAA);
    address user = address(0xC0);
    address wbnbStub = address(0xBEEF);

    uint160 constant MIN_SQRT = 4295128739;
    uint160 constant MAX_SQRT = 1461446703485210103287273052203988822378723970342;

    function setUp() public {
        uint24[] memory fees = new uint24[](1);
        fees[0] = FEE;
        int24[] memory spacings = new int24[](1);
        spacings[0] = SPACING;

        tA = new LtToken();
        tB = new LtToken();
        factory = new SementsulV3Factory(fees, spacings, address(this));

        (LtToken lo, LtToken hi) = address(tA) < address(tB) ? (tA, tB) : (tB, tA);
        pool = SementsulV3Pool(factory.createPool(address(lo), address(hi), FEE));

        pool.initializePrice(P);

        lo.mint(lp, 1e27);
        hi.mint(lp, 1e27);
        vm.startPrank(lp);
        lo.approve(address(pool), type(uint256).max);
        hi.approve(address(pool), type(uint256).max);
        pool.mint(lp, LOWER, UPPER, 1e23);
        vm.stopPrank();

        router = new SementsulSwapRouter(address(factory), wbnbStub);

        tA.mint(user, 1e24);
        tB.mint(user, 1e24);
        vm.startPrank(user);
        tA.approve(address(router), type(uint256).max);
        tB.approve(address(router), type(uint256).max);
        vm.stopPrank();
    }

    function _swap(address tin, address tout, uint256 amount, uint160 limit) internal returns (uint256) {
        ExactInputSingleParams memory p = ExactInputSingleParams({
            tokenIn: tin,
            tokenOut: tout,
            fee: FEE,
            recipient: user,
            deadline: block.timestamp + 600,
            amountIn: amount,
            amountOutMinimum: 0,
            sqrtPriceLimitX96: limit
        });
        vm.prank(user);
        return router.exactInputSingle(p);
    }

    /// @dev Reverting variant. Prank must come BEFORE expectRevert: a cheatcode
    /// call in between consumes the expectation, so the test then reports
    /// "next call did not revert" even when the contract behaves correctly.
    function _expectSwapReverts(address tin, address tout, uint256 amount, uint160 limit, bytes memory err)
        internal
    {
        ExactInputSingleParams memory p = ExactInputSingleParams({
            tokenIn: tin,
            tokenOut: tout,
            fee: FEE,
            recipient: user,
            deadline: block.timestamp + 600,
            amountIn: amount,
            amountOutMinimum: 0,
            sqrtPriceLimitX96: limit
        });
        vm.prank(user);
        vm.expectRevert(err);
        router.exactInputSingle(p);
    }

    /// Zero limit means "to the edge of the range" and must always work.
    function test_zeroLimitWorks() public {
        uint256 out = _swap(address(tA), address(tB), 1e18, 0);
        assertGt(out, 0, "swap with zero limit must succeed");
    }

    /// Addresses decide which token is token0, so the tests must ask the pool
    /// rather than assume. Getting this wrong is what made the first version of
    /// this file fail: it treated tA as token0 unconditionally.
    function _sellToken0() internal view returns (address) {
        return pool.token0();
    }

    function _sellToken1() internal view returns (address) {
        return pool.token1();
    }

    /// Selling token0 moves the price DOWN, so a limit ABOVE the current price
    /// is unreachable and must be rejected.
    function test_limitAbovePriceOnSellReverts() public {
        _expectSwapReverts(
            _sellToken0(), _sellToken1(), 1e18, P + (P / 100), bytes("SementsulRouter: LIMIT_WRONG_SIDE")
        );
    }

    /// Selling token1 moves the price UP, so a limit BELOW it is unreachable.
    function test_limitBelowPriceOnBuyReverts() public {
        _expectSwapReverts(
            _sellToken1(), _sellToken0(), 1e18, P - (P / 100), bytes("SementsulRouter: LIMIT_WRONG_SIDE")
        );
    }

    /// A floor below the price is the correct shape when selling token0.
    function test_limitBelowPriceOnSellWorks() public {
        uint160 ok = P - (P / 100);
        uint256 out = _swap(_sellToken0(), _sellToken1(), 1e18, ok);
        assertGt(out, 0, "sell with a lower limit must succeed");
    }

    /// And the mirror case: a ceiling above the price when selling token1.
    function test_limitAbovePriceOnBuyWorks() public {
        uint160 ok = P + (P / 100);
        uint256 out = _swap(_sellToken1(), _sellToken0(), 1e18, ok);
        assertGt(out, 0, "buy with a higher limit must succeed");
    }

    /// An out-of-bounds limit is still rejected, as before.
    function test_outOfBoundsLimitReverts() public {
        _expectSwapReverts(_sellToken0(), _sellToken1(), 1e18, MIN_SQRT, bytes("SementsulRouter: BAD_LIMIT"));
        _expectSwapReverts(_sellToken0(), _sellToken1(), 1e18, MAX_SQRT, bytes("SementsulRouter: BAD_LIMIT"));
    }

    /// exactOutputSingle takes the same path and must behave identically.
    function test_exactOutputLimitWrongSideReverts() public {
        // Resolve the tokens BEFORE registering the expectation. Reading
        // pool.token0() inside the struct literal is an external call, and any
        // call between expectRevert and the target consumes the expectation,
        // which made this test report "did not revert" against a correct
        // contract.
        address t0 = _sellToken0();
        address t1 = _sellToken1();
        uint160 tooHigh = P + (P / 100);

        ExactOutputSingleParams memory p = ExactOutputSingleParams({
            tokenIn: t0,
            tokenOut: t1,
            fee: FEE,
            recipient: user,
            deadline: block.timestamp + 600,
            amountOut: 1e17,
            amountInMaximum: type(uint256).max,
            sqrtPriceLimitX96: tooHigh
        });

        vm.prank(user);
        vm.expectRevert(bytes("SementsulRouter: LIMIT_WRONG_SIDE"));
        router.exactOutputSingle(p);
    }
}
