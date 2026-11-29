// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "forge-std/Test.sol";

/// @notice ГЛАВНОЕ ПРОТИВОРЕЧИЕ В СХЕМЕ.
///
/// Заявлено: «ваш контракт использует эти ЗАСТРЯВШИЕ WBNB как залог
/// (Collateral) и занимает USDT».
///
/// Но застрявшие WBNB лежат В КОНТРАКТЕ ПУЛА PANCAKE. Один ERC-20 баланс
/// не может одновременно быть ликвидностью в Pancake и залогом в Venus.
///
/// Проверяю оба пути и показываю, что оба ведут в тупик:
///   Путь 1: WBNB в диапазоне Pancake  => залога нет, занять нельзя
///   Путь 2: WBNB в Venus как залог     => диапазон пуст, комиссий нет
///
/// ВАЖНО ПРО FORGE: нельзя вызывать _upperTick() внутри аргументов
/// под vm.prank — статический вызов съедает prank, и mint уходит
/// от адреса теста. Считаю тики ДО prank.
contract CollateralContradictionTest is Test {
    address constant NPM = 0x46A15B0b27311cedF172AB29E4f4766fbE7F4364;
    address constant PANCAKE = 0x36696169C63e42cd08ce11f5deeBbCeBae652050;
    address constant USDT = 0x55d398326f99059fF775485246999027B3197955;
    address constant WBNB = 0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c;

    address constant VWBNB = 0x6bCa74586218dB34cdB402295796b79663d816e9;
    address constant VUSDT = 0xfD5840Cd36d94D7229439859C0112a4185BC0255;
    address constant UNITROLLER = 0xfD36E2c2a6789Db23113685031d7F16329158384;

    address lp;

    function setUp() public {
        lp = makeAddr("lp");
        deal(WBNB, lp, 10 ether);
        deal(USDT, lp, 100_000 ether);
        vm.startPrank(lp);
        IERC20(WBNB).approve(NPM, type(uint256).max);
        IERC20(USDT).approve(NPM, type(uint256).max);
        IERC20(WBNB).approve(VWBNB, type(uint256).max);
        vm.stopPrank();
    }

    function _one(address a) internal pure returns (address[] memory arr) {
        arr = new address[](1);
        arr[0] = a;
    }

    function _ticks() internal view returns (int24 upTick, int24 lowTick) {
        (, int24 t,,,,,) = IPool(PANCAKE).slot0();
        upTick = ((t / 10) - 1) * 10; // диапазон выше цены (в $)
        lowTick = ((t / 10) + 1) * 10; // диапазон ниже цены (в $)
    }

    // ============================================================
    // ПУТЬ 1: WBNB В ДИАПАЗОНЕ => НЕТ ЗАЛОГА
    // ============================================================

    function test_pathOne_bnbInRangeCannotBeCollateral() public {
        (int24 upTick,) = _ticks(); // ДО prank
        deal(WBNB, lp, 1 ether); // ровно столько, сколько вложим

        uint256 before = IERC20(WBNB).balanceOf(lp);

        vm.prank(lp);
        INPM(NPM).mint(
            INPM.MintParams({
                token0: USDT,
                token1: WBNB,
                fee: 500,
                tickLower: upTick - 160,
                tickUpper: upTick,
                amount0Desired: 0,
                amount1Desired: 1 ether,
                amount0Min: 0,
                amount1Min: 0,
                recipient: lp,
                deadline: block.timestamp + 900
            })
        );

        uint256 afterRange = IERC20(WBNB).balanceOf(lp);

        emit log_string("=== PATH 1: WBNB PLACED IN PANCAKE RANGE ===");
        emit log_named_uint("WBNB before", before);
        emit log_named_uint("WBNB after range", afterRange);
        emit log_string("");
        emit log_string("The WBNB now sits inside the Pancake pool contract.");
        emit log_string("It is NOT in our wallet, so it CANNOT go to Venus.");
        emit log_named_uint(">>> WBNB available as collateral", afterRange);
        require(afterRange == 0, "expected zero");
        emit log_string(">>> ZERO. Path 1 gives liquidity but NO borrowing power.");
    }

    // ============================================================
    // ПУТЬ 2: WBNB В VENUS => ДИАПАЗОН ПУСТ, КОМИССИЙ НЕТ
    // ============================================================

    function test_pathTwo_collateralMeansNoRangeLiquidity() public {
        vm.startPrank(lp);
        uint256 err = IVToken(VWBNB).mint(1 ether);
        require(err == 0, "venus mint failed");
        vm.stopPrank();
        vm.prank(lp);
        IComptroller(UNITROLLER).enterMarkets(_one(VWBNB));

        // ВАЖНО: Venus getAccountLiquidity возвращает (ERROR, LIQUIDITY, SHORTFALL),
// а не (liquidity, shortfall). Я сначала перепутал и получил
        // «shortfall $440», хотя это была доступная ликвидность.
        (uint256 errCode, uint256 liqUsd, uint256 shortfall) = IComptroller(UNITROLLER).getAccountLiquidity(lp);

        emit log_string("=== PATH 2: WBNB SUPPLIED TO VENUS AS COLLATERAL ===");
        emit log_named_uint("vWBNB balance", IERC20(VWBNB).balanceOf(lp));
        emit log_named_uint("error code", errCode);
        emit log_named_uint("borrowing power, USD x1e18", liqUsd);
        emit log_named_uint("shortfall", shortfall);
        emit log_named_uint("WBNB left for Pancake", IERC20(WBNB).balanceOf(lp));
        emit log_string("");
        emit log_string(">>> You can borrow now. But the Pancake range is EMPTY.");
        emit log_string(">>> No range liquidity => no swap fees.");
        emit log_string(">>> Borrowing costs interest and earns nothing.");
        require(liqUsd > 0, "expected borrowing power");
    }

    // ============================================================
    // ОДИН ТОКЕН НЕЛЬЗЯ ИСПОЛЬЗОВАТЬ ДВАЖДЫ
    // ============================================================

    function test_cannotUseSameTokenTwice() public {
        (int24 upTick,) = _ticks();
        deal(WBNB, lp, 1 ether); // ровно 1 WBNB, весь уйдёт в диапазон

        vm.prank(lp);
        INPM(NPM).mint(
            INPM.MintParams({
                token0: USDT,
                token1: WBNB,
                fee: 500,
                tickLower: upTick - 160,
                tickUpper: upTick,
                amount0Desired: 0,
                amount1Desired: 1 ether,
                amount0Min: 0,
                amount1Min: 0,
                recipient: lp,
                deadline: block.timestamp + 900
            })
        );

        emit log_string("=== USE THE SAME WBNB TWICE? ===");
        emit log_named_uint("wallet WBNB now", IERC20(WBNB).balanceOf(lp));

        // Venus ревертит прямо в transferFrom (SafeERC20), без кода ошибки.
        bool venusAccepted = false;
        vm.prank(lp);
        try IVToken(VWBNB).mint(1 ether) returns (uint256 code) {
            venusAccepted = (code == 0);
        } catch {
            venusAccepted = false;
        }
        emit log_named_string("venus accepted the same WBNB?", venusAccepted ? "YES - impossible" : "NO - rejected");
        emit log_string("");
        emit log_string(">>> CONFIRMED: the same token cannot be in two places.");
        emit log_string(">>> To borrow you must WITHDRAW from Pancake first,");
        emit log_string(">>> which empties the range and stops the fees.");
        require(!venusAccepted, "should have failed");
    }

    // ============================================================
    // ЕДИНСТВЕННЫЙ РАБОЧИЙ СТРУКТУРНЫЙ ВАРИАНТ
    // ============================================================

    /// Заложить WBNB в Venus, занять USDT, поставить односторонний
    /// USDT-диапазон ниже цены. Работает структурно, но этот диапазон
    /// вне цены => активная ликвидность 0 => комиссий нет, пока цена
    /// не упадёт в него. А проценты по займу идут сразу.
    function test_borrowThenOneSidedUsdtRange() public {
        (, int24 lowTick) = _ticks();

        vm.startPrank(lp);
        require(IVToken(VWBNB).mint(1 ether) == 0, "mint failed");
        IComptroller(UNITROLLER).enterMarkets(_one(VWBNB));

        uint256 borrowErr = IVToken(VUSDT).borrow(300 ether);
        emit log_named_uint("borrow error code", borrowErr);
        uint256 got = IERC20(USDT).balanceOf(lp);
        emit log_named_uint("USDT borrowed", got);

        (uint256 id, uint128 liq,,) = INPM(NPM).mint(
            INPM.MintParams({
                token0: USDT,
                token1: WBNB,
                fee: 500,
                tickLower: lowTick,
                tickUpper: lowTick + 160,
                amount0Desired: got,
                amount1Desired: 0,
                amount0Min: 0,
                amount1Min: 0,
                recipient: lp,
                deadline: block.timestamp + 900
            })
        );
        vm.stopPrank();

        emit log_string("=== ONLY STRUCTURALLY VALID PATH ===");
        emit log_named_uint("USDT range liquidity", liq);
        emit log_string("");
        emit log_string("This range sits BELOW the price => ZERO active liquidity");
        emit log_string("(verified in LastSwapPaysGas.t.sol). It earns nothing");
        emit log_string("until price falls into it. Interest accrues meanwhile.");
        emit log_string(">>> Negative carry until the price arrives.");
        id;
    }
}

interface IPool {
    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint32, bool);
}

interface IVToken {
    function mint(uint256) external returns (uint256);
    function borrow(uint256) external returns (uint256);
    function getAccountLiquidity(address) external view returns (uint256, uint256, uint256);
}

interface IComptroller {
    function enterMarkets(address[] calldata) external returns (uint256[] memory);
    function getAccountLiquidity(address) external view returns (uint256, uint256, uint256);
}

interface INPM {
    struct MintParams {
        address token0;
        address token1;
        uint24 fee;
        int24 tickLower;
        int24 tickUpper;
        uint256 amount0Desired;
        uint256 amount1Desired;
        uint256 amount0Min;
        uint256 amount1Min;
        address recipient;
        uint256 deadline;
    }

    function mint(MintParams calldata) external returns (uint256, uint128, uint256, uint256);
}

interface IERC20 {
    function balanceOf(address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
    function transfer(address, uint256) external returns (bool);
}