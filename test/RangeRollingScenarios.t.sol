// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "forge-std/Test.sol";

/// @notice Проверка сценариев А и Б «шагающей сетки» на реальном форке BSC.
///
/// СЦЕНАРИЙ ПОЛЬЗОВАТЕЛЯ:
///   основной пул $590-$610, дополнительный в Pancake $581-$590 (весь BNB),
///   цена $580. Дальше либо вниз до $550, либо вверх до $650.
///
/// ЧТО ПРОВЕРЯЮ:
///   1. «Широкий страховочный диапазон [$500-$590] без рыночного свопа» —
///      возможно ли это вообще?
///   2. Сколько BNB реально продаётся, когда цена проходит диапазон,
///      и сравнение с «просто держать».
///   3. Газ на шаг сетки (закрыть + открыть).
///   4. Остаётся ли позиция в BNB при падении (сценарий А).
///
/// ТИКИ (шаг 10, пул WBNB/USDT: token0=USDT, token1=WBNB,
/// цена в долларах за BNB = 1/(token1/token0), поэтому ВЫШЕ в долларах =
/// НИЖЕ по тику):
///   $500 -> -62150    $551 -> -63120   $560 -> -63280
///   $580 -> -63630    $581 -> -63650   $590 -> -63800
///   $610 -> -64140    $649 -> -64760
contract RangeRollingScenariosTest is Test {
    address constant NPM = 0x46A15B0b27311cedF172AB29E4f4766fbE7F4364;
    address constant POOL = 0x36696169C63e42cd08ce11f5deeBbCeBae652050;
    address constant USDT = 0x55d398326f99059fF775485246999027B3197955;
    address constant WBNB = 0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c;

    address lp;

    function setUp() public {
        lp = makeAddr("lp");
        deal(WBNB, lp, 1000 ether);
        deal(USDT, lp, 10_000_000 ether);
        vm.prank(lp);
        IERC20(WBNB).approve(NPM, type(uint256).max);
        vm.prank(lp);
        IERC20(USDT).approve(NPM, type(uint256).max);
    }

    // ============================================================
    // 1. ГЛАВНАЯ ПРОВЕРКА: широкий диапазон [$500-$590] при цене $550
    // ============================================================

    /// Цена $550 лежит ВНУТРИ диапазона [$500-$590], значит позиция
    /// требует ОБА токена. Открыть её «только из BNB» нельзя.
    function test_wideRangeRequiresBothTokens() public {
        // [$500, $590] в тиках: lower=-63800, upper=-62150
        // current tick ≈ -63118 лежит МЕЖДУ ними => цена внутри диапазона.
        vm.prank(lp);
        vm.expectRevert(); // liquidity = 0 из-за amount0Desired = 0
        INPM(NPM).mint(
            INPM.MintParams({
                token0: USDT,
                token1: WBNB,
                fee: 500,
                tickLower: -63800,
                tickUpper: -62150,
                amount0Desired: 0, // нет USDT — только BNB
                amount1Desired: 1 ether,
                amount0Min: 0,
                amount1Min: 0,
                recipient: lp,
                deadline: block.timestamp + 900
            })
        );

        emit log_string("=== WIDE RANGE [$500-$590] AT PRICE $550 ===");
        emit log_string("Mint with BNB only REVERTED.");
        emit log_string("Reason: price $550 is INSIDE [$500-$590],");
        emit log_string("so UniV3 needs BOTH tokens for that range.");
        emit log_string("");
        emit log_string(">>> The claim 'open wide range without a market swap'");
        emit log_string(">>> is IMPOSSIBLE for a range straddling the price.");
    }

    /// А вот диапазон ЦЕЛИКОМ ВЫШЕ цены открывается только из BNB.
    function test_rangeAbovePriceNeedsOnlyBnb() public {
        vm.prank(lp);
        (uint256 id, uint128 liq, uint256 a0, uint256 a1) = INPM(NPM).mint(
            INPM.MintParams({
                token0: USDT,
                token1: WBNB,
                fee: 500,
                tickLower: -63280, // $560
                tickUpper: -63120, // $551
                amount0Desired: 0,
                amount1Desired: 1 ether,
                amount0Min: 0,
                amount1Min: 0,
                recipient: lp,
                deadline: block.timestamp + 900
            })
        );
        emit log_string("=== NARROW RANGE [$551-$560], BNB ONLY ===");
        emit log_named_uint("liquidity", liq);
        emit log_named_uint("USDT used", a0);
        emit log_named_uint("WBNB used", a1);
        emit log_named_string(">>> works with BNB only?", a0 == 0 ? "YES" : "NO");
        id;
    }

    /// ВАЖНОЕ УТОЧНЕНИЕ: пользователь предлагает широкий [$500-$590].
    /// Он НЕ работает (цена внутри). А вот широкий [$551-$590] — работает,
    /// потому что лежит ЦЕЛИКОМ выше цены $550.
    function test_wideRangeAbovePriceWorks() public {
        vm.prank(lp);
        (uint256 id, uint128 liq, uint256 a0, uint256 a1) = INPM(NPM).mint(
            INPM.MintParams({
                token0: USDT,
                token1: WBNB,
                fee: 500,
                tickLower: -63800, // $590
                tickUpper: -63120, // $551
                amount0Desired: 0, // только BNB
                amount1Desired: 1 ether,
                amount0Min: 0,
                amount1Min: 0,
                recipient: lp,
                deadline: block.timestamp + 900
            })
        );
        emit log_string("=== WIDE RANGE [$551-$590] ABOVE PRICE, BNB ONLY ===");
        emit log_named_uint("liquidity", liq);
        emit log_named_uint("USDT used", a0);
        emit log_named_uint("WBNB used", a1);
        emit log_named_string(">>> wide one-sided works if ENTIRELY above price?", a0 == 0 ? "YES" : "NO");
        id;
    }

    // ============================================================
    // 2. КЛЮЧЕВОЙ ТЕСТ: продажа при росте vs «просто держать»
    // ============================================================

    /// Ставим одностороннюю позицию [$551-$560] из $1000 BNB.
    /// Двигаем цену вверх на ~2.5% реальной покупкой через пул.
    /// Позиция конвертируется в USDT. Сравниваем с «держать BNB».
    function test_sellOrderVsHolding() public {
        uint256 W = 1_815_400_000_000_000_000; // ≈ $1000 при $550.8
        vm.prank(lp);
        (uint256 id, uint128 liq,,) = INPM(NPM).mint(
            INPM.MintParams({
                token0: USDT,
                token1: WBNB,
                fee: 500,
                tickLower: -63280,
                tickUpper: -63120,
                amount0Desired: 0,
                amount1Desired: W,
                amount0Min: 0,
                amount1Min: 0,
                recipient: lp,
                deadline: block.timestamp + 900
            })
        );

        uint256 priceBefore = _usdPrice();
        emit log_string("=== BEFORE BUY ===");
        emit log_named_uint("usd price x1e18", priceBefore);
        emit log_named_uint("liquidity", liq);

        // Реальная покупка: толкаем цену вверх через пул Pancake.
        // token0 = USDT, token1 = WBNB. Покупка BNB за USDT = отдаём token0,
        // значит zeroForOne = true и лимит НИЖЕ текущего sqrtP
        // (USD-цена за BNB при этом растёт, тик падает).
        deal(USDT, address(this), 2_000_000 ether);
        uint160 limit = uint160((uint256(_sqrtP()) * 100) / 103);
        _buyWithUsdt(600_000 ether, limit);

        uint256 priceAfter = _usdPrice();
        emit log_string("=== AFTER BUY ===");
        emit log_named_uint("usd price x1e18", priceAfter);

        // Закрываем позицию
        vm.startPrank(lp);
        INPM(NPM).decreaseLiquidity(
            INPM.DecreaseLiquidityParams({
                tokenId: id,
                liquidity: liq,
                amount0Min: 0,
                amount1Min: 0,
                deadline: block.timestamp + 900
            })
        );
        (uint256 out0, uint256 out1) = INPM(NPM).collect(
            INPM.CollectParams({
                tokenId: id,
                recipient: lp,
                amount0Max: type(uint128).max,
                amount1Max: type(uint128).max
            })
        );
        vm.stopPrank();

        // Сравнение: сколько стоило бы просто держать W BNB
        uint256 holdValue = (W * priceAfter) / 1e18; // в USDT
        uint256 gotValue = out0 + (out1 * priceAfter) / 1e18;

        emit log_string("=== RESULT ===");
        emit log_named_uint("USDT received, $", out0 / 1e18);
        emit log_named_uint("WBNB received, wei", out1);
        emit log_named_uint("value of what we got, $", gotValue / 1e18);
        emit log_named_uint("value if simply HELD bnb, $", holdValue / 1e18);
        if (holdValue > gotValue) {
            emit log_named_uint(">>> LOSER by $", (holdValue - gotValue) / 1e18);
            emit log_named_uint(">>> in basis points", ((holdValue - gotValue) * 10_000) / holdValue);
            emit log_string(">>> Range order UNDERPERFORMED holding.");
        } else {
            emit log_named_uint(">>> WINNER by $", (gotValue - holdValue) / 1e18);
            emit log_string(">>> Range order BEAT holding.");
        }
        emit log_string("(fees are included in what we got)");
    }

    // ============================================================
    // 3. СЦЕНАРИЙ А: цена падает, позиция остаётся в BNB
    // ============================================================

    function test_scenarioA_priceFalls_positionStaysBnb() public {
        vm.prank(lp);
        (uint256 id, uint128 liq,,) = INPM(NPM).mint(
            INPM.MintParams({
                token0: USDT,
                token1: WBNB,
                fee: 500,
                tickLower: -63800, // $590
                tickUpper: -63650, // $581
                amount0Desired: 0,
                amount1Desired: 1 ether,
                amount0Min: 0,
                amount1Min: 0,
                recipient: lp,
                deadline: block.timestamp + 900
            })
        );
        emissions(id);

        INPM.Position memory p = _pos(id);
        emit log_string("=== SCENARIO A: position [$581-$590], price $550 ===");
        emit log_named_uint("liquidity", p.liquidity);
        emit log_named_uint("tokensOwed USDT", p.tokensOwed0);
        emit log_named_uint("tokensOwed WBNB", p.tokensOwed1);

        // Прокатываем 50 000 блоков: цена остаётся вне диапазона.
        vm.roll(block.number + 50_000);
        INPM.Position memory p2 = _pos(id);
        emit log_named_uint("after 50k blocks: owed0", p2.tokensOwed0);
        emit log_named_uint("after 50k blocks: owed1", p2.tokensOwed1);
        emit log_named_string(">>> still 100% BNB, zero fees?", (p2.tokensOwed0 == 0 && p2.tokensOwed1 == 0) ? "YES" : "NO");
        liq;
    }

    // ============================================================
    // 4. ГАЗ НА ШАГ СЕТКИ
    // ============================================================

    function test_gas_stepCloseAndReopen() public {
        vm.startPrank(lp);
        uint256 g0 = gasleft();
        (uint256 id, uint128 liq,,) = INPM(NPM).mint(
            INPM.MintParams({
                token0: USDT,
                token1: WBNB,
                fee: 500,
                tickLower: -63280,
                tickUpper: -63120,
                amount0Desired: 0,
                amount1Desired: 1 ether,
                amount0Min: 0,
                amount1Min: 0,
                recipient: lp,
                deadline: block.timestamp + 900
            })
        );
        INPM(NPM).decreaseLiquidity(
            INPM.DecreaseLiquidityParams({
                tokenId: id,
                liquidity: liq,
                amount0Min: 0,
                amount1Min: 0,
                deadline: block.timestamp + 900
            })
        );
        INPM(NPM).collect(
            INPM.CollectParams({
                tokenId: id,
                recipient: lp,
                amount0Max: type(uint128).max,
                amount1Max: type(uint128).max
            })
        );
        // открываем заново ниже
        INPM(NPM).mint(
            INPM.MintParams({
                token0: USDT,
                token1: WBNB,
                fee: 500,
                tickLower: -63500,
                tickUpper: -63340,
                amount0Desired: 0,
                amount1Desired: 1 ether,
                amount0Min: 0,
                amount1Min: 0,
                recipient: lp,
                deadline: block.timestamp + 900
            })
        );
        uint256 used = g0 - gasleft();
        vm.stopPrank();
        emit log_named_uint("ONE GRID STEP (close+collect+reopen) gas", used);
    }

    // ============================================================
    // helpers
    // ============================================================

    function emissions(uint256) internal {}

    function _sqrtP() internal view returns (uint160 p) {
        (p,,,,,,) = IPoolSwap(POOL).slot0();
    }

    function _usdPrice() internal view returns (uint256) {
        uint160 sp = _sqrtP();
        // P(wbnb per usdt) = sp^2 / 2^192 ; usd = 1/P = (2^96/sp)^2
        // t = sqrt(usd * 1e18); возвращаем usd * 1e18
        uint256 t = ((1 << 96) * 1e9) / uint256(sp);
        return t * t;
    }

    function _buyWithUsdt(uint256 amount0, uint160 limit) internal {
        // покупаем BNB за USDT: отдаём token0 => zeroForOne = true
        IPoolSwap(POOL).swap(address(this), true, int256(amount0), limit, "");
    }

    function pancakeV3SwapCallback(int256 a0, int256 a1, bytes calldata) external {
        require(msg.sender == POOL, "only pool");
        if (a0 > 0) IERC20(USDT).transfer(POOL, uint256(a0));
        if (a1 > 0) IERC20(WBNB).transfer(POOL, uint256(a1));
    }

    function _pos(uint256 id) internal view returns (INPM.Position memory p) {
        (
            uint96 nonce,
            address operator,
            address t0,
            address t1,
            uint24 fee,
            int24 tl,
            int24 tu,
            uint128 liq,
            uint256 fg0,
            uint256 fg1,
            uint128 owed0,
            uint128 owed1
        ) = INPM(NPM).positions(id);
        p = INPM.Position(nonce, operator, t0, t1, fee, tl, tu, liq, fg0, fg1, owed0, owed1);
    }
}

interface IPoolSwap {
    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint32, bool);
    function swap(address, bool, int256, uint160, bytes calldata) external returns (int256, int256);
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

    struct DecreaseLiquidityParams {
        uint256 tokenId;
        uint128 liquidity;
        uint256 amount0Min;
        uint256 amount1Min;
        uint256 deadline;
    }

    struct CollectParams {
        uint256 tokenId;
        address recipient;
        uint128 amount0Max;
        uint128 amount1Max;
    }

    struct Position {
        uint96 nonce;
        address operator;
        address token0;
        address token1;
        uint24 fee;
        int24 tickLower;
        int24 tickUpper;
        uint128 liquidity;
        uint256 feeGrowthInside0;
        uint256 feeGrowthInside1;
        uint128 tokensOwed0;
        uint128 tokensOwed1;
    }

    function mint(MintParams calldata) external returns (uint256, uint128, uint256, uint256);
    function decreaseLiquidity(DecreaseLiquidityParams calldata) external returns (uint256, uint256);
    function collect(CollectParams calldata) external returns (uint256, uint256);
    function positions(uint256)
        external
        view
        returns (uint96, address, address, address, uint24, int24, int24, uint128, uint256, uint256, uint128, uint128);
}

interface IERC20 {
    function balanceOf(address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
    function transfer(address, uint256) external returns (bool);
}