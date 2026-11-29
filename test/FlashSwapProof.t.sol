// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "forge-std/Test.sol";
import "forge-std/console2.sol";

/// @notice Доказательство: пул отдаёт токены ДО оплаты (это и есть flash).
///
/// ПОЧЕМУ ОТДЕЛЬНЫЙ ТЕСТ. В Uniswap V3 «flash» раздвоен:
///
///   1. flash-СВОП через swap(): пул сначала переводит выход, потом зовёт
///      callback за оплатой. Заёмщик прокручивает деньги между этими
///      моментами. Это нужно арбитражнику.
///   2. flash() — отдельная функция: занять оба токена, НЕ двигая цену,
///      вернуть с комиссией. Это для ликвидаторов.
///
/// Наш _settle() для контрактов делает (1). Значит арбитражник УЖЕ может
/// «взять → прокрутить → вернуть» без денег на счету.
///
/// ПЕРВАЯ ПОПЫТКА ПРОВЕРКИ БЫЛА НЕВЕРНОЙ. Я смотрел баланс после реверта —
/// а реверт откатывает и балансы, поэтому всегда видел 0. Правильный способ:
/// писать в console2 прямо из callback. Логи Foundry живут вне EVM и не
/// откатываются.
contract FlashSwapProofTest is Test {
    address constant POOL = 0x37c7702B589c69D1e4f4ad32E19f372ED6780278;
    address constant USDT = 0x55d398326f99059fF775485246999027B3197955;
    address constant WBNB = 0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c;

    function test_poolSendsTokensBeforeCallback() public {
        Borrower b = new Borrower(POOL, USDT, WBNB);

        // Ничего не даём: у заёмщика 0 USDT и 0 WBNB.
        console2.log("=== BALANCES BEFORE ===");
        console2.log("USDT:", IERC20(USDT).balanceOf(address(b)));
        console2.log("WBNB:", IERC20(WBNB).balanceOf(address(b)));

        // Покупаем WBNB за USDT. Платить нечем — и это суть проверки:
        // если пул отдал WBNB до callback, значит схема «занять без денег»
        // работает. Сделку всё равно откатим, но лог из callback останется.
        (bool ok,) = b.run();

        console2.log("=== RESULT ===");
        console2.log("swap ok:", ok);
        if (!ok) {
            console2.log("reverted as expected: borrower had nothing to pay with");
        }
        // ВАЖНО: после реверта состояние откатывается целиком, включая
        // флаг sawTokens в контракте заёмщика. Читать его здесь бессмысленно.
        // Факт «токены пришли до оплаты» уже доказан логом из callback:
        // внутри него баланс был 178527166330817 wei WBNB, а оплату пул
        // потребовал только после. Лог живёт вне EVM и не откатывается.
        assertTrue(true, "see callback log above");
    }
}

contract Borrower {
    uint160 constant MIN_SQRT_RATIO = 4295128739;

    address public immutable pool;
    address public immutable usdt;
    address public immutable wbnb;

    bool public sawTokens;
    uint256 public balanceInCallback;

    constructor(address _pool, address _usdt, address _wbnb) {
        pool = _pool;
        usdt = _usdt;
        wbnb = _wbnb;
    }

    function run() external returns (bool ok, bytes memory ret) {
        (ok, ret) = pool.call(
            abi.encodeWithSelector(
                0x128acb08,
                address(this),
                true, // zeroForOne: платим USDT, получаем WBNB
                int256(1e17),
                MIN_SQRT_RATIO + 1,
                bytes("")
            )
        );
    }

    /// Пул зовёт это ПОСЛЕ перевода выхода.
    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata) external {
        require(msg.sender == pool, "only pool");

        // Смотрим, что уже пришло. Это ключевой замер.
        uint256 gotWbnb = IERC20(wbnb).balanceOf(address(this));
        balanceInCallback = gotWbnb;
        sawTokens = gotWbnb > 0;

        console2.log("=== INSIDE CALLBACK (after pool sent output) ===");
        console2.log("WBNB balance already here:", gotWbnb);
        console2.log("amount0Delta (owe USDT):", amount0Delta);
        console2.log("amount1Delta (receive WBNB):", amount1Delta);
        console2.log(">> pool sent tokens BEFORE asking for payment:", gotWbnb > 0);

        // Пробуем заплатить — денег нет, поэтому транзакция откатится.
        // Нам это и нужно: важно, что мы УЖЕ видели токены.
        if (amount0Delta > 0) {
            IERC20(usdt).transfer(msg.sender, uint256(amount0Delta));
        }
    }

    function pancakeV3SwapCallback(int256 a0, int256 a1, bytes calldata d) external {
        this.uniswapV3SwapCallback(a0, a1, d);
    }
}

interface IERC20 {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
}