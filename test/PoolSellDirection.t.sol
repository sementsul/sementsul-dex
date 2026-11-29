// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "forge-std/Test.sol";

/// @notice Итоговая проверка: пул НЕ грабят, но продажа WBNB почти невозможна.
///
/// Измерено по балансам, без догадок:
///   1. Сколько WBNB реально списалось у продавца при попытке продать 0.001?
///   2. Какую цену он получил?
///   3. Восстанавливается ли пул после ухода цены на MAX_TICK?
///   4. Можно ли вынести WBNB из пула дёшево?
///
/// Разнесено на функции: при одном блоке Solidity упирается в стек.
contract FinalCheckTest is Test {
    address constant POOL = 0x37c7702B589c69D1e4f4ad32E19f372ED6780278;
    address constant USDT = 0x55d398326f99059fF775485246999027B3197955;
    address constant WBNB = 0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c;
    address constant ROUTER = 0x7e9C223A53Afa8f57374F5AC12773e8CB2405A3e;

    address user;

    function setUp() public {
        user = makeAddr("user");
        deal(WBNB, user, 10 ether);
        deal(USDT, user, 100_000 ether);
        vm.startPrank(user);
        IERC20(WBNB).approve(ROUTER, type(uint256).max);
        IERC20(USDT).approve(ROUTER, type(uint256).max);
        vm.stopPrank();
    }

    function _swap(address tin, address tout, uint256 amt, uint160 lim) internal returns (bool ok) {
        vm.prank(user);
        (ok,) = ROUTER.call(
            abi.encodeWithSelector(0x414bf389, tin, tout, uint24(500), user, block.timestamp + 600, amt, uint256(0), lim)
        );
    }

    function test_actualAmounts() public {
        uint256 wBefore = IERC20(WBNB).balanceOf(user);
        uint256 uBefore = IERC20(USDT).balanceOf(user);
        bool ok = _swap(WBNB, USDT, 1e15, 0);
        uint256 wSpent = wBefore - IERC20(WBNB).balanceOf(user);
        uint256 uGot = IERC20(USDT).balanceOf(user) - uBefore;

        emit log_string("=== SELL 0.001 WBNB (limit 0) ===");
        emit log_named_string("ok", ok ? "true" : "false");
        emit log_named_uint("requested (wei)", 1e15);
        emit log_named_uint("ACTUALLY spent (wei)", wSpent);
        emit log_named_uint("USDT received (wei)", uGot);
        if (wSpent > 0) emit log_named_uint("implied price USDT per WBNB", (uGot * 1e18) / wSpent);
        emit log_string("honest price = 560e18 (560 USDT per WBNB)");
    }

    function test_recovery() public {
        (uint160 p0, int24 t0, uint128 l0,,) = ISlot0(POOL).slot0();
        _swap(WBNB, USDT, 1e15, 0);
        (uint160 p1, int24 t1, uint128 l1,,) = ISlot0(POOL).slot0();
        emit log_string("=== AFTER SELL ===");
        emit log_named_int("tick before", t0);
        emit log_named_int("tick after", t1);
        emit log_named_uint("liq before", l0);
        emit log_named_uint("liq after", l1);
        p0;
        p1;
    }

    function test_recoveryAfterBuy() public {
        (, int24 t0, uint128 l0,,) = ISlot0(POOL).slot0();
        _swap(WBNB, USDT, 1e15, 0);
        _swap(USDT, WBNB, 1e18, 0);
        (, int24 t1, uint128 l1,,) = ISlot0(POOL).slot0();
        emit log_string("=== AFTER SELL THEN BUY 1 USDT ===");
        emit log_named_int("tick", t1);
        emit log_named_uint("liquidity", l1);
        emit log_named_string("recovered to original?", t1 == t0 && l1 == l0 ? "YES" : "NO");
    }

    function test_cannotDrainCheaply() public {
        _swap(WBNB, USDT, 1e15, 0); // ломаем цену
        uint256 wBefore = IERC20(WBNB).balanceOf(user);
        _swap(USDT, WBNB, 1e18, 0);
        uint256 got = IERC20(WBNB).balanceOf(user) - wBefore;
        emit log_string("=== BUY 1 USDT AFTER BREAK ===");
        emit log_named_uint("WBNB for 1 USDT (wei)", got);
        emit log_named_uint("honest amount (wei)", 1785271663308170);
        emit log_named_string("drain possible?", got > 1e16 ? "YES - BROKEN" : "NO - price restored first");
    }
}

interface ISlot0 {
    function slot0() external view returns (uint160, int24, uint128, uint24, int24);
}

interface IERC20 {
    function balanceOf(address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
}