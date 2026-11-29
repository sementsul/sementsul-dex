// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "forge-std/Test.sol";

/// @notice Газ для рынка vWBNB (ERC-20), а не vBNB (нативный).
///
/// Разница принципиальна: vWBNB принимает токен напрямую, без
/// WBNB.withdraw + BNB + WBNB.deposit. Это на 4 операции меньше.
/// Прошлый замер (423 218 газа) был для vBNB и завышен для нашего случая.
///
/// Проверяю также, что ввод и вывод работают и не теряют деньги.
contract VenusWbnbGasTest is Test {
    address constant WBNB = 0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c;
    address constant VWBNB = 0x6bCa74586218dB34cdB402295796b79663d816e9;

    address lp;

    function setUp() public {
        lp = makeAddr("lp");
        deal(WBNB, lp, 100 ether);
    }

    function test_gas_vWbnbMint() public {
        vm.startPrank(lp);
        IERC20(WBNB).approve(VWBNB, type(uint256).max);
        uint256 g0 = gasleft();
        uint256 err = IVToken(VWBNB).mint(1 ether);
        uint256 used = g0 - gasleft();
        uint256 vBal = IERC20(VWBNB).balanceOf(lp);
        vm.stopPrank();
        emit log_named_uint("vWBNB.mint(1 WBNB) gas", used);
        emit log_named_uint("error code (0 = ok)", err);
        emit log_named_uint("vWBNB received", vBal);
        assertEq(err, 0, "mint failed");
    }

    function test_gas_vWbnbRedeem() public {
        vm.startPrank(lp);
        IERC20(WBNB).approve(VWBNB, type(uint256).max);
        IVToken(VWBNB).mint(1 ether);
        uint256 vBal = IERC20(VWBNB).balanceOf(lp);
        uint256 g0 = gasleft();
        uint256 err = IVToken(VWBNB).redeem(vBal);
        uint256 used = g0 - gasleft();
        uint256 back = IERC20(WBNB).balanceOf(lp);
        vm.stopPrank();
        emit log_named_uint("vWBNB.redeem(all) gas", used);
        emit log_named_uint("error code (0 = ok)", err);
        emit log_named_uint("WBNB back", back);
        assertEq(err, 0, "redeem failed");
    }

    /// Полный цикл: сколько стоит положить и забрать ОДИН раз.
    /// Это и есть цена «неактивная ликвидность лежит в Venus».
    function test_gas_fullCycle_vWbnb() public {
        vm.startPrank(lp);
        IERC20(WBNB).approve(VWBNB, type(uint256).max);
        uint256 g0 = gasleft();
        IVToken(VWBNB).mint(1 ether);
        uint256 vBal = IERC20(VWBNB).balanceOf(lp);
        IVToken(VWBNB).redeem(vBal);
        uint256 used = g0 - gasleft();
        uint256 back = IERC20(WBNB).balanceOf(lp);
        vm.stopPrank();
        emit log_named_uint("FULL CYCLE vWBNB (ERC20, no wrap) gas", used);
        emit log_named_uint("WBNB after (should be 100e18)", back);
        assertApproxEqAbs(back, 100 ether, 1e10, "lost tokens in cycle");
    }

    /// Потеря на округлении при вводе-выводе малой суммы.
    /// Важно: если капитал мал, округление vToken (8 decimals) съедает больше,
    /// чем даёт доход.
    function test_roundingLossOnSmallAmounts() public {
        vm.startPrank(lp);
        IERC20(WBNB).approve(VWBNB, type(uint256).max);
        uint256[4] memory amounts = [uint256(0.001 ether), 0.01 ether, 0.1 ether, 1 ether];
        for (uint256 i = 0; i < 4; i++) {
            uint256 before = IERC20(WBNB).balanceOf(lp);
            IVToken(VWBNB).mint(amounts[i]);
            uint256 vBal = IERC20(VWBNB).balanceOf(lp);
            IVToken(VWBNB).redeem(vBal);
            uint256 afterBal = IERC20(WBNB).balanceOf(lp);
            emit log_named_uint("input wei", amounts[i]);
            emit log_named_int("LOST wei", int256(before) - int256(afterBal));
        }
        vm.stopPrank();
    }
}

interface IVToken {
    function mint(uint256) external returns (uint256);
    function redeem(uint256) external returns (uint256);
}

interface IERC20 {
    function balanceOf(address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
}