// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "forge-std/Test.sol";
import {SementsulV3Factory} from "../contracts/SementsulV3.sol";

interface IPool {
    function mint(address, int24, int24, uint128) external returns (uint256, uint256);
    function mintInitial(uint160, int24, int24, uint128) external returns (uint256, uint256);
    function initializePrice(uint160) external;
    function setLpGate(address) external;
    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint8, bool);
    function liquidity() external view returns (uint128);
    function tickSpacing() external view returns (int24);
}

interface IFactory {
    function createPool(address, address, uint24) external returns (address);
    function admin() external view returns (address);
    function getPool(address, address, uint24) external view returns (address);
}

contract MockERC20 {
    string public name;
    string public symbol;
    uint8 public decimals = 18;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    constructor(string memory n, string memory s) {
        name = n;
        symbol = s;
    }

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

/// @notice The opening price of a fresh pool must not be settable by a stranger.
///
/// A pool is created with no price, and the first LP deposits at whatever rate
/// exists at that moment. If anyone could choose that rate, they could pick one
/// that misprices the first LP's deposit against the real market. These tests
/// pin down the protection and the atomic bootstrap that replaces it.
contract FrontRunPriceTest is Test {
    SementsulV3Factory factory;
    address pool;
    MockERC20 tokenA;
    MockERC20 tokenB;

    address admin = makeAddr("admin");
    address attacker = makeAddr("attacker");
    address lp = makeAddr("lp");

    uint160 constant SQRT_1 = 1 << 96;
    int24 constant LOWER = -600;
    int24 constant UPPER = 600;
    uint128 constant AMOUNT = 1e18;

    function setUp() public {
        tokenA = new MockERC20("A", "A");
        tokenB = new MockERC20("B", "B");

        uint24[] memory fees = new uint24[](2);
        fees[0] = 500;
        fees[1] = 2500;
        int24[] memory spacings = new int24[](2);
        spacings[0] = 10;
        spacings[1] = 50;

        factory = new SementsulV3Factory(fees, spacings, admin);

        vm.prank(admin);
        pool = factory.createPool(address(tokenA), address(tokenB), 2500);

        tokenA.mint(lp, 1_000 ether);
        tokenB.mint(lp, 1_000 ether);
    }

    function _approveAll() internal {
        vm.startPrank(lp);
        tokenA.approve(pool, type(uint256).max);
        tokenB.approve(pool, type(uint256).max);
        vm.stopPrank();
    }

    /// The pool must start with no price, so mint is impossible until one exists.
    function test_freshPoolHasNoPrice() public view {
        (uint160 p,,,,,,) = IPool(pool).slot0();
        assertEq(p, 0, "fresh pool must have no price");
        assertEq(IPool(pool).liquidity(), 0, "fresh pool must have no liquidity");
    }

    /// The core protection: a stranger cannot set the opening price.
    function test_strangerCannotSetPrice() public {
        vm.prank(attacker);
        vm.expectRevert(bytes("Sementsul: FORBIDDEN"));
        IPool(pool).initializePrice(SQRT_1);

        (uint160 p,,,,,,) = IPool(pool).slot0();
        assertEq(p, 0, "attacker must not have set a price");
    }

    /// Even the non-cheating path (initializePrice) is admin-only, so the
    /// only way for an ordinary LP to open a pool is the atomic bootstrap.
    function test_lpCannotSetBarePrice() public {
        vm.prank(lp);
        vm.expectRevert(bytes("Sementsul: FORBIDDEN"));
        IPool(pool).initializePrice(SQRT_1);
    }

    /// The admin may still set a bare price when they deliberately choose to.
    function test_adminCanSetPrice() public {
        vm.prank(admin);
        IPool(pool).initializePrice(SQRT_1);

        (uint160 p,,,,,,) = IPool(pool).slot0();
        assertEq(p, SQRT_1, "admin must be able to open the pool");
    }

    /// Price can only ever be written once, by anyone.
    function test_priceCannotBeOverwritten() public {
        vm.prank(admin);
        IPool(pool).initializePrice(SQRT_1);

        vm.prank(admin);
        vm.expectRevert(bytes("SEM: P_SET"));
        IPool(pool).initializePrice(SQRT_1 * 2);
    }

    /// The whole point: price and first liquidity land in one transaction, so
    /// there is no interval in which a price exists without liquidity.
    function test_mintInitialIsAtomic() public {
        _approveAll();

        vm.prank(lp);
        IPool(pool).mintInitial(SQRT_1, LOWER, UPPER, AMOUNT);

        (uint160 p,,,,,,) = IPool(pool).slot0();
        assertEq(p, SQRT_1, "price must be set");
        assertEq(IPool(pool).liquidity(), AMOUNT, "liquidity must be live");
    }

    /// The position belongs to the caller, not to the pool. Guards against the
    /// self-call variant that would credit liquidity to the pool address.
    function test_mintInitialCreditsCaller() public {
        _approveAll();

        vm.prank(lp);
        IPool(pool).mintInitial(SQRT_1, LOWER, UPPER, AMOUNT);

        assertEq(IPool(pool).liquidity(), AMOUNT, "liquidity must be live");
        assertEq(tokenA.balanceOf(lp) < 1_000 ether, true, "caller must pay tokenA");
        assertEq(tokenB.balanceOf(lp) < 1_000 ether, true, "caller must pay tokenB");
        assertEq(tokenA.balanceOf(pool) > 0, true, "pool must hold tokenA");
        assertEq(tokenB.balanceOf(pool) > 0, true, "pool must hold tokenB");
    }

    /// A closed pool can only be bootstrapped by its gate address, so a
    /// stranger cannot pick the price even through the atomic path.
    function test_strangerCannotBootstrapClosedPool() public {
        vm.prank(admin);
        IPool(pool).setLpGate(lp);

        _approveAll();
        vm.prank(attacker);
        vm.expectRevert(bytes("Sementsul: LP_CLOSED"));
        IPool(pool).mintInitial(SQRT_1, LOWER, UPPER, AMOUNT);

        // The whole call reverted, so the price write rolled back with it.
        // That is the point of doing both steps atomically: a failed bootstrap
        // leaves the pool exactly as it was, with no orphan price to squat on.
        (uint160 p,,,,,,) = IPool(pool).slot0();
        assertEq(p, 0, "reverted bootstrap must not leave a price behind");
        assertEq(IPool(pool).liquidity(), 0, "no liquidity for a stranger");
    }

    /// After bootstrap the price is taken, so a second bootstrap must fail.
    function test_mintInitialOnlyOnce() public {
        _approveAll();

        vm.startPrank(lp);
        IPool(pool).mintInitial(SQRT_1, LOWER, UPPER, AMOUNT);

        vm.expectRevert(bytes("SEM: P_SET"));
        IPool(pool).mintInitial(SQRT_1, LOWER, UPPER, AMOUNT);
        vm.stopPrank();
    }

    /// A plain mint() still cannot run on a pool with no price.
    function test_mintBeforePriceReverts() public {
        _approveAll();

        vm.prank(lp);
        vm.expectRevert(bytes("SEM: NO_INT"));
        IPool(pool).mint(lp, LOWER, UPPER, AMOUNT);
    }
}
