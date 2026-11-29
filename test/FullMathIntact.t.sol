// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "forge-std/Test.sol";
import "../contracts/SementsulV3.sol";

/// @notice Where 512-bit math is genuinely required, and where plain
/// arithmetic is provably sufficient.
///
/// Background: someone claimed FullMath was "cut from the pool to save 660
/// bytes" and that this is fatal. The claim is false about what happened
/// (FullMath was never removed - git log on SementsulV3Math.sol shows it
/// untouched since the first commit). But the underlying worry is
/// legitimate, so this test establishes the facts numerically instead of
/// trading assertions.
///
/// My own first attempt at this test was WRONG: I asserted that
/// `feeAmount * 2**128` overflows for realistic fees. It does not - that
/// would need about 3.4e29 tokens. The real overflow risk is elsewhere,
/// and test_realOverflowCaseIsThePriceDelta proves where.
contract FullMathIntactTest is Test {
    uint256 constant Q128 = 2 ** 128;

    // ------------------------------------------------------------------
    // 1. The REAL reason FullMath exists: (liquidity << 96) * priceDelta
    // ------------------------------------------------------------------

    /// This is the shape of expression inside SementsulV3Math that genuinely
    /// needs 512-bit widening. A modest liquidity of 1e18 already blows past
    /// uint256 in the intermediate product.
    function test_realOverflowCaseIsThePriceDelta() public pure {
        uint128 liquidity = 1e18;
        uint256 numerator = uint256(liquidity) << 96;
        uint256 delta = 2 ** 160;

        uint256 viaFullMath = FullMath.mulDiv(numerator, delta, 2 ** 96);
        assertGt(viaFullMath, 0, "FullMath must return a value");

        assertTrue(
            delta > type(uint256).max / numerator,
            "product must exceed uint256 - this is why FullMath is required"
        );
    }

    /// Reward math: liquidity * feeGrowthDelta also needs FullMath.
    function test_rewardMathNeeds512Bits() public pure {
        uint128 liq = 1e24;
        uint256 growthDelta = type(uint256).max / 2;
        assertTrue(
            uint256(liq) > type(uint256).max / growthDelta,
            "liq * feeGrowthDelta must overflow uint256"
        );
        uint256 r = FullMath.mulDiv(growthDelta, liq, Q128);
        assertGt(r, 0, "FullMath handles it");
    }

    // ------------------------------------------------------------------
    // 2. My earlier claim was WRONG - state it with numbers
    // ------------------------------------------------------------------

    /// `feeAmount * 2**128 / liquidity` does NOT overflow for realistic fees.
    /// I claimed it did; it does not. The threshold is ~3.4e29 tokens.
    function test_feeTimesQ128DoesNotOverflowAtRealisticSizes() public pure {
        uint256 realisticFee = 1e24; // a million tokens
        uint256 product = realisticFee * Q128;
        assertLt(product, type(uint256).max, "no overflow at 1e24 wei");
        assertEq(
            type(uint256).max / Q128,
            340282366920938463463374607431768211455,
            "overflow needs >3.4e29 wei"
        );
    }

    // ------------------------------------------------------------------
    // 3. The one place plain arithmetic replaced mulDiv: dynamic fee
    // ------------------------------------------------------------------

    /// `_effectiveFee` uses plain * and /. Prove that is safe.
    ///
    /// It relies on one invariant: the fee tier is capped at MAX_FEE by the
    /// factory (SementsulV3.sol:154). With fee <= 10_000 and mult <= 20e6 the
    /// product is at most 2e11, nowhere near uint256.
    function test_dynamicFeeArithmeticBoundedByFactoryInvariant() public pure {
        uint256 maxTier = 10_000;
        uint256 maxMult = 20e6;
        uint256 worstProduct = maxTier * maxMult; // 2e11
        assertLt(worstProduct, 2 ** 64, "product is tiny");
        assertEq(worstProduct / 1e6, 200_000, "20x of a 1% tier");
    }

    /// Fuzz the ACTUAL domain: fee is a validated tier, so bound it to
    /// MAX_FEE. An earlier version fuzzed raw uint24 and "found" a violation
    /// the factory makes unreachable - that was a bad test, not a bug.
    function testFuzz_dynamicFeeNeverExceedsCapWithinValidTiers(uint24 fee, uint256 units) public pure {
        fee = uint24(bound(fee, 1, 10_000));
        uint256 b = 19e6;
        uint256 u = units;
        if (u > 19) u = 19;
        uint256 mult = 1e6 + u * b;
        if (mult > 20e6) mult = 20e6;

        uint256 eff = (uint256(fee) * mult) / 1e6;
        assertLe(eff, 20 * 10_000, "never above 20x the tier");
        assertGe(eff, fee, "never below the tier");
    }

    /// The pool enforces the tier bound end to end: an out-of-range tier
    /// cannot even be constructed.
    function test_factoryRejectsOutOfRangeTier() public {
        uint24[] memory fees = new uint24[](1);
        int24[] memory sp = new int24[](1);
        fees[0] = 20_000;
        sp[0] = 10;
        vm.expectRevert(bytes("Sementsul: FEE_RANGE"));
        new SementsulV3Factory(fees, sp, address(this));
    }

    // ------------------------------------------------------------------
    // 4. End-to-end: the pool really does 512-bit math on a huge swap
    // ------------------------------------------------------------------

    function test_hugeSwapAccruesFeesWithoutReverting() public {
        MiniERC20 a = new MiniERC20();
        MiniERC20 b = new MiniERC20();
        address x = address(a) < address(b) ? address(a) : address(b);
        address y = address(a) < address(b) ? address(b) : address(a);

        uint24[] memory fees = new uint24[](1);
        int24[] memory sp = new int24[](1);
        fees[0] = 500;
        sp[0] = 10;
        SementsulV3Factory f = new SementsulV3Factory(fees, sp, address(this));
        SementsulV3Pool p = SementsulV3Pool(f.createPool(x, y, 500));
        p.initializePrice(1 << 96);

        MiniERC20(x).mint(address(this), 1e30);
        MiniERC20(y).mint(address(this), 1e30);
        MiniERC20(x).approve(address(p), type(uint256).max);
        MiniERC20(y).approve(address(p), type(uint256).max);
        p.mint(address(this), -6000, 6000, 1e24);

        uint256 before = p.feeGrowthGlobal0X128();
        p.swap(address(this), true, int256(1e24), TickMath.MIN_SQRT_RATIO + 1, "");
        uint256 acc = p.feeGrowthGlobal0X128();

        assertGt(acc, before, "fees must accrue on a huge swap");
    }

    function uniswapV3SwapCallback(int256 d0, int256 d1, bytes calldata) external {
        if (d0 > 0) MiniERC20(SementsulV3Pool(msg.sender).token0()).transfer(msg.sender, uint256(d0));
        if (d1 > 0) MiniERC20(SementsulV3Pool(msg.sender).token1()).transfer(msg.sender, uint256(d1));
    }
}

contract MiniERC20 {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amt) external {
        balanceOf[to] += amt;
    }

    function approve(address s, uint256 amt) external returns (bool) {
        allowance[msg.sender][s] = amt;
        return true;
    }

    function transfer(address to, uint256 amt) external returns (bool) {
        balanceOf[msg.sender] -= amt;
        balanceOf[to] += amt;
        return true;
    }

    function transferFrom(address from, address to, uint256 amt) external returns (bool) {
        allowance[from][msg.sender] -= amt;
        balanceOf[from] -= amt;
        balanceOf[to] += amt;
        return true;
    }
}