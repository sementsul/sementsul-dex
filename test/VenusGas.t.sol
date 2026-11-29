// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "forge-std/Test.sol";

// РЕАЛЬНЫЙ ГАЗ ОПЕРАЦИЙ VENUS НА ФОРКЕ BSC.
//
// Зачем: в прошлом анализе я оценивал цикл «внести + вынуть» как 310 000 газа
// «примерно». Теперь надо точно, потому что от этого зависит, окупается ли
// вся затея.
//
// Главное открытие перед тестом: у Venus НЕТ рынка под WBNB. Есть только
// vBNB — нативный BNB. Значит WBNB надо разворачивать:
//   WBNB.withdraw() -> BNB -> vBNB.mint() ... vBNB.redeem() -> BNB -> WBNB.deposit()
// Это 4 операции вместо 2. Замеряем каждую.
contract VenusGasTest is Test {
    address constant WBNB = 0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c;
    address constant USDT = 0x55d398326f99059fF775485246999027B3197955;
    address constant VUSDT = 0xfD5840Cd36d94D7229439859C0112a4185BC0255;
    address constant VBNB = 0xA07c5b74C9B40447a954e1466938b865b6BBea36;

    address lp;

    function setUp() public {
        lp = makeAddr("lp");
        vm.deal(lp, 100 ether);
        deal(WBNB, lp, 100 ether);
        deal(USDT, lp, 1_000_000 ether);
    }

    // ---------- WBNB -> BNB ----------
    function test_gas_wbnbWithdraw() public {
        vm.prank(lp);
        uint256 g0 = gasleft();
        IWBNB(WBNB).withdraw(1 ether);
        uint256 used = g0 - gasleft();
        emit log_named_uint("WBNB.withdraw(1 BNB) gas", used);
        emit log_named_uint("BNB balance now", lp.balance);
    }

    // ---------- BNB -> WBNB ----------
    function test_gas_wbnbDeposit() public {
        vm.prank(lp);
        uint256 g0 = gasleft();
        IWBNB(WBNB).deposit{value: 1 ether}();
        uint256 used = g0 - gasleft();
        emit log_named_uint("WBNB.deposit(1 BNB) gas", used);
    }

    // ---------- USDT -> vUSDT ----------
    function test_gas_vUsdtMint() public {
        vm.startPrank(lp);
        IERC20(USDT).approve(VUSDT, type(uint256).max);
        uint256 g0 = gasleft();
        uint256 err = IVToken(VUSDT).mint(1_000e18);
        uint256 used = g0 - gasleft();
        vm.stopPrank();
        emit log_named_uint("vUSDT.mint(1000 USDT) gas", used);
        emit log_named_uint("error code", err);
        emit log_named_uint("vUSDT balance", IERC20(VUSDT).balanceOf(lp));
    }

    // ---------- vUSDT -> USDT ----------
    function test_gas_vUsdtRedeem() public {
        vm.startPrank(lp);
        IERC20(USDT).approve(VUSDT, type(uint256).max);
        IVToken(VUSDT).mint(1_000e18);
        uint256 vBal = IERC20(VUSDT).balanceOf(lp);
        uint256 g0 = gasleft();
        uint256 err = IVToken(VUSDT).redeem(vBal);
        uint256 used = g0 - gasleft();
        vm.stopPrank();
        emit log_named_uint("vUSDT.redeem(all) gas", used);
        emit log_named_uint("error code", err);
    }

    // ---------- BNB -> vBNB ----------
    function test_gas_vBnbMint() public {
        vm.prank(lp);
        uint256 g0 = gasleft();
        IVToken(VBNB).mint{value: 1 ether}();
        uint256 used = g0 - gasleft();
        emit log_named_uint("vBNB.mint(1 BNB) gas", used);
        emit log_named_uint("vBNB balance", IERC20(VBNB).balanceOf(lp));
    }

    // ---------- vBNB -> BNB ----------
    function test_gas_vBnbRedeem() public {
        vm.startPrank(lp);
        IVToken(VBNB).mint{value: 1 ether}();
        uint256 vBal = IERC20(VBNB).balanceOf(lp);
        uint256 g0 = gasleft();
        uint256 err = IVToken(VBNB).redeem(vBal);
        uint256 used = g0 - gasleft();
        vm.stopPrank();
        emit log_named_uint("vBNB.redeem(all) gas", used);
        emit log_named_uint("error code", err);
    }

    // ---------- полный цикл WBNB -> Venus -> WBNB ----------
    function test_gas_fullCycle() public {
        vm.startPrank(lp);
        uint256 g0 = gasleft();

        // 1. развернуть WBNB в BNB
        IWBNB(WBNB).withdraw(1 ether);
        // 2. внести в Venus
        IVToken(VBNB).mint{value: 1 ether}();
        uint256 vBal = IERC20(VBNB).balanceOf(lp);
        // 3. забрать обратно
        IVToken(VBNB).redeem(vBal);
        // 4. обернуть в WBNB
        IWBNB(WBNB).deposit{value: 1 ether}();

        uint256 used = g0 - gasleft();
        vm.stopPrank();
        emit log_named_uint("FULL CYCLE WBNB->vBNB->WBNB gas", used);
        emit log_named_uint("WBNB balance after", IERC20(WBNB).balanceOf(lp));
    }

    // ---------- полный цикл USDT -> Venus -> USDT ----------
    function test_gas_fullCycleUsdt() public {
        vm.startPrank(lp);
        IERC20(USDT).approve(VUSDT, type(uint256).max);
        uint256 g0 = gasleft();
        IVToken(VUSDT).mint(1_000e18);
        uint256 vBal = IERC20(VUSDT).balanceOf(lp);
        IVToken(VUSDT).redeem(vBal);
        uint256 used = g0 - gasleft();
        vm.stopPrank();
        emit log_named_uint("FULL CYCLE USDT->vUSDT->USDT gas", used);
        emit log_named_uint("USDT balance after", IERC20(USDT).balanceOf(lp));
    }
}

interface IWBNB {
    function deposit() external payable;
    function withdraw(uint256) external;
}

interface IVToken {
    function mint(uint256) external returns (uint256);
    function mint() external payable;
    function redeem(uint256) external returns (uint256);
}

interface IERC20 {
    function balanceOf(address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
}