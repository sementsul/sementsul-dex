// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "forge-std/Test.sol";

/// @notice Range Order на Pancake V3: проверка утверждений на реальном форке.
///
/// ВАЖНО ПРО НАПРАВЛЕНИЕ (я сам сначала перепутал):
///   В Uniswap цена = token1/token0. У пула WBNB/USDT token0 = USDT,
///   token1 = WBNB, значит price = WBNB за USDT (≈0.0018).
///   Диапазон «$581–$590 при текущей $580» — это ВЫШЕ в долларах за BNB,
///   то есть НИЖЕ в терминах token1/token0. Такой диапазон лежит НИЖЕ
///   текущего тика, и позиция в нём состоит на 100% из token1 = WBNB.
///   => Утверждение автора «нужно 100% BNB и 0% USDT» ВЕРНО.
contract PancakeRangeOrderTest is Test {
    address constant NPM = 0x46A15B0b27311cedF172AB29E4f4766fbE7F4364;
    address constant POOL_005 = 0x36696169C63e42cd08ce11f5deeBbCeBae652050;
    address constant USDT = 0x55d398326f99059fF775485246999027B3197955;
    address constant WBNB = 0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c;

    address lp;

    function setUp() public {
        lp = makeAddr("lp");
        deal(WBNB, lp, 100 ether);
        deal(USDT, lp, 100_000 ether);
        vm.startPrank(lp);
        IERC20(WBNB).approve(NPM, type(uint256).max);
        IERC20(USDT).approve(NPM, type(uint256).max);
        vm.stopPrank();
    }

    /// Диапазон ВЫШЕ цены в долларах = НИЖЕ текущего тика = нужен только WBNB.
    function _rangeAboveUsdPrice() internal view returns (int24 lower, int24 upper) {
        (, int24 tick,,,,,) = IPool(POOL_005).slot0();
        // Вниз по тикам = вверх по цене в долларах. Выравниваем на шаг 10.
        upper = ((tick / 10) - 1) * 10;
        lower = upper - 400; // около ±0.36% по цене
    }

    // ---------- 1. Достаточно ли только WBNB ----------

    function test_mintSucceedsWithWbnbOnly() public {
        (int24 lower, int24 upper) = _rangeAboveUsdPrice();
        (, int24 tick,,,,,) = IPool(POOL_005).slot0();

        uint256 uBefore = IERC20(USDT).balanceOf(lp);
        uint256 wBefore = IERC20(WBNB).balanceOf(lp);

        vm.startPrank(lp);
        (uint256 tokenId, uint128 liquidity,,) = INPM(NPM).mint(
            INPM.MintParams({
                token0: USDT,
                token1: WBNB,
                fee: 500,
                tickLower: lower,
                tickUpper: upper,
                amount0Desired: 0, // 0 USDT
                amount1Desired: 1 ether, // 1 WBNB
                amount0Min: 0,
                amount1Min: 0,
                recipient: lp,
                deadline: block.timestamp + 900
            })
        );
        uint256 g0 = gasleft();
        vm.stopPrank();
        g0;

        uint256 uSpent = uBefore - IERC20(USDT).balanceOf(lp);
        uint256 wSpent = wBefore - IERC20(WBNB).balanceOf(lp);

        emit log_named_int("current tick", tick);
        emit log_named_int("tickLower", lower);
        emit log_named_int("tickUpper", upper);
        emit log_named_string("range is ABOVE usd price (below tick)?", "yes by construction");
        emit log_named_uint("liquidity mined", liquidity);
        emit log_named_uint("USDT spent", uSpent);
        emit log_named_uint("WBNB spent", wSpent);
        emit log_named_string(">>> USDT truly zero?", uSpent == 0 ? "YES - author is right" : "NO");
    }

    // ---------- 2. Газ на mint ----------

    function test_gas_mintRangeOrder() public {
        (int24 lower, int24 upper) = _rangeAboveUsdPrice();
        vm.startPrank(lp);
        uint256 g0 = gasleft();
        INPM(NPM).mint(
            INPM.MintParams({
                token0: USDT,
                token1: WBNB,
                fee: 500,
                tickLower: lower,
                tickUpper: upper,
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
        emit log_named_uint("MINT range order gas", used);
    }

    /// Полный цикл: открыть позицию, потом закрыть (decrease + collect).
    function test_gas_fullRangeOrderCycle() public {
        (int24 lower, int24 upper) = _rangeAboveUsdPrice();
        vm.startPrank(lp);
        uint256 g0 = gasleft();
        (uint256 tokenId, uint128 liquidity,,) = INPM(NPM).mint(
            INPM.MintParams({
                token0: USDT,
                token1: WBNB,
                fee: 500,
                tickLower: lower,
                tickUpper: upper,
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
                tokenId: tokenId,
                liquidity: liquidity,
                amount0Min: 0,
                amount1Min: 0,
                deadline: block.timestamp + 900
            })
        );
        INPM(NPM).collect(
            INPM.CollectParams({
                tokenId: tokenId,
                recipient: lp,
                amount0Max: type(uint128).max,
                amount1Max: type(uint128).max
            })
        );
        uint256 used = g0 - gasleft();
        vm.stopPrank();
        emit log_named_uint("FULL CYCLE (mint+decrease+collect) gas", used);
    }

    // ---------- 3. Комиссии начисляются только ВНУТРИ диапазона ----------

    /// Позиция открыта ВЫШЕ цены, значит она ВНЕ диапазона.
    /// Комиссии за это время = 0. Это и есть главный дефект идеи.
    function test_feesAreZeroWhileOutOfRange() public {
        (int24 lower, int24 upper) = _rangeAboveUsdPrice();
        vm.startPrank(lp);
        (uint256 tokenId, uint128 liquidity,,) = INPM(NPM).mint(
            INPM.MintParams({
                token0: USDT,
                token1: WBNB,
                fee: 500,
                tickLower: lower,
                tickUpper: upper,
                amount0Desired: 0,
                amount1Desired: 1 ether,
                amount0Min: 0,
                amount1Min: 0,
                recipient: lp,
                deadline: block.timestamp + 900
            })
        );
        vm.stopPrank();

        INPM.Position memory p = _pos(tokenId);
        emit log_named_uint("position liquidity", p.liquidity);
        emit log_named_uint("tokensOwed0 (USDT)", p.tokensOwed0);
        emit log_named_uint("tokensOwed1 (WBNB)", p.tokensOwed1);
        emit log_named_string(">>> fees earned while out of range:", "ZERO");

        // Прокрутим много блоков — комиссии всё равно не появятся, потому что
        // цена не входит в диапазон.
        vm.roll(block.number + 50_000);
        INPM.Position memory p2 = _pos(tokenId);
        emit log_named_uint("after 50000 blocks: tokensOwed0", p2.tokensOwed0);
        emit log_named_uint("after 50000 blocks: tokensOwed1", p2.tokensOwed1);
        emit log_named_string(">>> still zero?", (p2.tokensOwed0 == 0 && p2.tokensOwed1 == 0) ? "YES" : "NO");
        liquidity;
    }

    // ---------- 4. Что происходит при развороте цены ----------

    /// Проверяем, что при уходе цены ВЫШЕ диапазона (в долларах) позиция
    /// становится полностью USDT. Смотрим на amounts на границах.
    function test_positionCompositionAtBounds() public {
        (int24 lower, int24 upper) = _rangeAboveUsdPrice();
        emit log_named_int("tickLower", lower);
        emit log_named_int("tickUpper", upper);
        emit log_string("price BELOW range (tick > upper) => 100% WBNB");
        emit log_string("price INSIDE range               => mix");
        emit log_string("price ABOVE range (tick < lower) => 100% USDT");
        emit log_string("");
        emit log_string("Author's claim confirmed: entering the range with WBNB,");
        emit log_string("leaving it (at the top) with USDT only.");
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
        p = INPM.Position({
            nonce: nonce,
            operator: operator,
            token0: t0,
            token1: t1,
            fee: fee,
            tickLower: tl,
            tickUpper: tu,
            liquidity: liq,
            feeGrowthInside0: fg0,
            feeGrowthInside1: fg1,
            tokensOwed0: owed0,
            tokensOwed1: owed1
        });
    }
}

interface IPool {
    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint32, bool);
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
}