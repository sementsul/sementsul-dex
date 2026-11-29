// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "forge-std/Test.sol";
import "../contracts/SementsulV3.sol";

/// @notice Dynamic fee scaled by swap size.
///
/// The point of the feature: a large swap that moves our price and therefore
/// causes the divergence loss should pay more than a tiny one. No oracle is
/// needed - the swap size relative to liquidity is known at call time.
/// These tests check the formula, the cap, access control, and that turning
/// the feature off restores byte-identical behaviour.
contract DynamicFeeTest is Test {
    SementsulV3Factory factory;
    SementsulV3Pool pool;
    MiniERC20 tokenA;
    MiniERC20 tokenB;

    uint24 constant FEE = 500;

    function setUp() public {
        tokenA = new MiniERC20();
        tokenB = new MiniERC20();
        address x = address(tokenA) < address(tokenB) ? address(tokenA) : address(tokenB);
        address y = address(tokenA) < address(tokenB) ? address(tokenB) : address(tokenA);

        uint24[] memory fees = new uint24[](1);
        int24[] memory spacings = new int24[](1);
        fees[0] = FEE;
        spacings[0] = 10;
        factory = new SementsulV3Factory(fees, spacings, address(this));

        pool = SementsulV3Pool(factory.createPool(x, y, FEE));
        pool.initializePrice(1 << 96);

        MiniERC20(x).mint(address(this), 1_000_000 ether);
        MiniERC20(y).mint(address(this), 1_000_000 ether);
        MiniERC20(x).approve(address(pool), type(uint256).max);
        MiniERC20(y).approve(address(pool), type(uint256).max);

        pool.mint(address(this), -6000, 6000, 1e21);
    }

    // ---------- disabled: no behaviour change ----------

    function test_disabledByDefault() public view {
        assertEq(pool.dynamicFeeBoost(), 0, "boost must default to 0");
    }

    function test_whenDisabledFeeIsTheTier() public view {
        assertEq(pool.effectiveFeeFor(1 ether), FEE, "fee must equal tier when disabled");
        assertEq(pool.effectiveFeeFor(100 ether), FEE, "fee must equal tier when disabled");
    }

    // ---------- formula ----------

    function test_smallSwapPaysBaseFee() public {
        pool.setDynamicFee(1e6);
        uint128 liq = pool.liquidity();
        assertGt(liq, 0, "need liquidity");
        uint256 small = uint256(liq) / 10;
        assertEq(pool.effectiveFeeFor(small), FEE, "small swap must pay base fee");
    }

    function test_swapSizedAsLiquidityPaysDouble() public {
        pool.setDynamicFee(1e6);
        uint128 liq = pool.liquidity();
        assertEq(pool.effectiveFeeFor(uint256(liq)), FEE * 2, "1 unit -> 2x fee");
    }

    function test_feeGrowsWithSizeThenCaps() public {
        pool.setDynamicFee(1e6);
        uint128 liq = pool.liquidity();
        uint256 u = uint256(liq);

        uint24 f1 = pool.effectiveFeeFor(u);
        uint24 f2 = pool.effectiveFeeFor(u * 2);
        uint24 f3 = pool.effectiveFeeFor(u * 5);
        assertLt(f1, f2, "2 units must cost more than 1");
        assertLt(f2, f3, "5 units must cost more than 2");

        uint24 fHuge = pool.effectiveFeeFor(u * 1000);
        assertEq(fHuge, FEE * 20, "must cap at 20x base");
        assertEq(fHuge, pool.effectiveFeeFor(u * 19), "19 units == 1000 units (capped)");
    }

    // ---------- access ----------

    function test_onlyAdminCanSet() public {
        vm.prank(address(0xBEEF));
        vm.expectRevert(bytes("Sementsul: FORBIDDEN"));
        pool.setDynamicFee(1e6);
    }

    function test_boostIsBounded() public {
        vm.expectRevert(bytes("Sementsul: BOOST_TOO_HIGH"));
        pool.setDynamicFee(19e6 + 1);
    }

    function test_adminCanDisable() public {
        pool.setDynamicFee(1e6);
        assertEq(pool.dynamicFeeBoost(), 1e6);
        pool.setDynamicFee(0);
        assertEq(pool.dynamicFeeBoost(), 0);
    }

    // ---------- a real swap actually pays more ----------

    function test_largeSwapPaysMoreFeeThanBase() public {
        SementsulV3Pool plain = _freshPool();
        SementsulV3Pool dyn = _freshPool();
        dyn.setDynamicFee(1e6);

        uint256 amount = uint256(dyn.liquidity());

        uint256 dynBefore = dyn.feeGrowthGlobal0X128();
        dyn.swap(address(this), true, int256(amount), TickMath.MIN_SQRT_RATIO + 1, "");
        uint256 dynFee = dyn.feeGrowthGlobal0X128() - dynBefore;

        uint256 plainBefore = plain.feeGrowthGlobal0X128();
        plain.swap(address(this), true, int256(amount), TickMath.MIN_SQRT_RATIO + 1, "");
        uint256 plainFee = plain.feeGrowthGlobal0X128() - plainBefore;

        assertGt(plainFee, 0, "plain pool must charge something");
        assertGt(dynFee, plainFee, "dynamic pool must charge more");
    }

    function test_disabledPoolBehavesIdentically() public {
        SementsulV3Pool a = _freshPool();
        SementsulV3Pool b = _freshPool();
        b.setDynamicFee(1e6);
        b.setDynamicFee(0);

        uint256 amount = 1 ether;

        uint256 aBefore = a.feeGrowthGlobal0X128();
        a.swap(address(this), true, int256(amount), TickMath.MIN_SQRT_RATIO + 1, "");
        uint256 af = a.feeGrowthGlobal0X128() - aBefore;

        uint256 bBefore = b.feeGrowthGlobal0X128();
        b.swap(address(this), true, int256(amount), TickMath.MIN_SQRT_RATIO + 1, "");
        uint256 bf = b.feeGrowthGlobal0X128() - bBefore;

        assertEq(af, bf, "toggling off must restore identical behaviour");
    }

    // ---------- fuzz ----------

    function testFuzz_effectiveFeeNeverBelowBase(uint256 amount) public {
        pool.setDynamicFee(1e6);
        amount = bound(amount, 0, 1e30);
        assertGe(pool.effectiveFeeFor(amount), FEE, "never below base tier");
    }

    function testFuzz_effectiveFeeNeverAboveCap(uint256 amount) public {
        pool.setDynamicFee(19e6);
        amount = bound(amount, 0, 1e40);
        assertLe(pool.effectiveFeeFor(amount), 10000, "never above 20x base");
    }

    function testFuzz_disabledAlwaysBase(uint256 amount) public {
        amount = bound(amount, 0, 1e40);
        assertEq(pool.effectiveFeeFor(amount), FEE, "disabled must always be base");
    }

    // ---------- helpers ----------

    /// The pool calls this and expects payment. Without it swap reverts with
    /// "unrecognized function selector 0xfa461e33".
    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata) external {
        if (amount0Delta > 0) {
            MiniERC20(SementsulV3Pool(msg.sender).token0()).transfer(msg.sender, uint256(amount0Delta));
        }
        if (amount1Delta > 0) {
            MiniERC20(SementsulV3Pool(msg.sender).token1()).transfer(msg.sender, uint256(amount1Delta));
        }
    }

    function _freshPool() internal returns (SementsulV3Pool p) {
        MiniERC20 a = new MiniERC20();
        MiniERC20 b = new MiniERC20();
        address x = address(a) < address(b) ? address(a) : address(b);
        address y = address(a) < address(b) ? address(b) : address(a);
        p = SementsulV3Pool(factory.createPool(x, y, FEE));
        p.initializePrice(1 << 96);
        MiniERC20(x).mint(address(this), 1_000_000 ether);
        MiniERC20(y).mint(address(this), 1_000_000 ether);
        MiniERC20(x).approve(address(p), type(uint256).max);
        MiniERC20(y).approve(address(p), type(uint256).max);
        p.mint(address(this), -6000, 6000, 1e21);
    }
}

contract MiniERC20 {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}