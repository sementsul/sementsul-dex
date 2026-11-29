// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "forge-std/Test.sol";

/// @notice Точный замер газа на сделках в обе стороны.
///
/// В прошлом тесте вызовы шли подряд, и каждый успешный менял цену —
/// поэтому следующие падали уже по другой причине. Здесь каждый замер
/// изолирован снимком: состояние пула откатывается перед каждым опытом.
///
/// Что выясняем:
///   1. Сколько газа реально стоит ПОКУПКА WBNB (цена идёт вниз).
///   2. Сколько газа реально стоит ПРОДАЖА WBNB (цена идёт вверх).
///   3. Масштабируется ли расход от суммы.
///
/// Это важно для экономики: на BSC газ дешёвый, но 3.7M против 150k — это
/// в 25 раз дороже, и при маленькой прибыли арбитража это решает всё.
contract GasMeasureTest is Test {
    address constant POOL = 0x37c7702B589c69D1e4f4ad32E19f372ED6780278;
    address constant USDT = 0x55d398326f99059fF775485246999027B3197955;
    address constant WBNB = 0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c;

    uint160 constant MIN_SQRT_RATIO = 4295128739;
    uint160 constant MAX_SQRT_RATIO = 1461446703485210103287273052203988822378723970342;

    address seller;

    function setUp() public {
        seller = makeAddr("seller");
        vm.deal(seller, 100 ether);
        deal(WBNB, seller, 100 ether);
        deal(USDT, seller, 1_000_000 ether);
        vm.startPrank(seller);
        IERC20(WBNB).approve(POOL, type(uint256).max);
        IERC20(USDT).approve(POOL, type(uint256).max);
        vm.stopPrank();
    }

    /// Замер одной сделки в изолированном состоянии.
    function _measure(bool zeroForOne, int256 amount) internal returns (bool ok, uint256 gasUsed, bytes memory ret) {
        uint256 snap = vm.snapshot();
        uint256 gasBefore = gasleft();
        vm.prank(seller);
        (ok, ret) = POOL.call{gas: 40_000_000}(
            abi.encodeWithSelector(
                0x128acb08,
                seller,
                zeroForOne,
                amount,
                zeroForOne ? MIN_SQRT_RATIO + 1 : MAX_SQRT_RATIO - 1,
                bytes("")
            )
        );
        gasUsed = gasBefore - gasleft();
        vm.revertTo(snap);
    }

    function test_gas_buyWbnb() public {
        emit log_string("--- BUY WBNB (USDT -> WBNB, price down) ---");
        uint256[5] memory amounts = [uint256(1e15), 1e16, 1e17, 1e18, 1e19];
        for (uint256 i = 0; i < amounts.length; i++) {
            (bool ok, uint256 used,) = _measure(true, int256(amounts[i]));
            emit log_named_uint(ok ? "OK   amount(wei)" : "FAIL amount(wei)", amounts[i]);
            emit log_named_uint("     gas", used);
        }
    }

    function test_gas_sellWbnb() public {
        emit log_string("--- SELL WBNB (WBNB -> USDT, price up) ---");
        uint256[5] memory amounts = [uint256(1e12), 1e15, 1e16, 1e17, 1e18];
        for (uint256 i = 0; i < amounts.length; i++) {
            (bool ok, uint256 used,) = _measure(false, int256(amounts[i]));
            emit log_named_uint(ok ? "OK   amount(wei)" : "FAIL amount(wei)", amounts[i]);
            emit log_named_uint("     gas", used);
        }
    }

    /// Сколько токенов реально выходит: проверяем, что сделка не «пустая».
    function test_outputs() public {
        emit log_string("--- ACTUAL OUTPUTS ---");

        uint256 snap = vm.snapshot();
        uint256 usdtBefore = IERC20(USDT).balanceOf(seller);
        vm.prank(seller);
        POOL.call{gas: 40_000_000}(
            abi.encodeWithSelector(0x128acb08, seller, true, int256(1e18), MIN_SQRT_RATIO + 1, bytes(""))
        );
        emit log_named_int("BUY 1 USDT -> WBNB delta", int256(IERC20(WBNB).balanceOf(seller)) - int256(0));
        emit log_named_int("  USDT spent", int256(usdtBefore) - int256(IERC20(USDT).balanceOf(seller)));
        vm.revertTo(snap);

        snap = vm.snapshot();
        uint256 wbnbBefore = IERC20(WBNB).balanceOf(seller);
        vm.prank(seller);
        POOL.call{gas: 40_000_000}(
            abi.encodeWithSelector(0x128acb08, seller, false, int256(1e15), MAX_SQRT_RATIO - 1, bytes(""))
        );
        emit log_named_int("SELL 0.001 WBNB -> USDT delta", int256(IERC20(USDT).balanceOf(seller)));
        emit log_named_int("  WBNB spent", int256(wbnbBefore) - int256(IERC20(WBNB).balanceOf(seller)));
        vm.revertTo(snap);
    }
}

interface IERC20 {
    function balanceOf(address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
}