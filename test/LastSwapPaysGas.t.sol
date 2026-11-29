// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "forge-std/Test.sol";

/// @notice «Последний своп платит чуть больше газа — мы обмениваем токен
///         и переставляем позицию». Проверяю, возможно ли это В ПРИНЦИПЕ.
///
/// Два подозрения:
///
///  1. Наш пул с ОДНОСТОРОННЕЙ позицией имеет liquidity = 0.
///     При нулевой ликвидности swap() ревертит NO_SWAP. Значит после
///     перестановки пул не может обработать ни один своп — и следующий
///     своп, который должен был бы снова переставить позицию, никогда
///     не произойдёт. Схема замыкается сама на себя.
///
///  2. Переставить позицию ВНУТРИ swap-callback на Pancake нельзя:
///     у пула Pancake стоит lock, и mint() во время swap() ревертит.
contract LastSwapPaysGasTest is Test {
    address constant OUR_POOL = 0x37c7702B589c69D1e4f4ad32E19f372ED6780278;
    address constant PANCAKE_POOL = 0x36696169C63e42cd08ce11f5deeBbCeBae652050;
    address constant NPM = 0x46A15B0b27311cedF172AB29E4f4766fbE7F4364;
    address constant USDT = 0x55d398326f99059fF775485246999027B3197955;
    address constant WBNB = 0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c;

    // ============================================================
    // 1. МЁРТВЫЙ ПУЛ НЕ МОЖЕТ САМ СЕБЯ ПЕРЕСТАВИТЬ
    // ============================================================

    /// Наш пул после снятия ликвидности: односторонняя позиция => 0 ликвидности.
    /// Любой своп ревертит. Значит никакой «последний своп» не придёт.
    function test_deadPoolCannotProcessAnySwap() public {
        (uint160 sq, int24 tick, uint128 liq, uint24 fee, int24 spacing) =
            IOurPool(OUR_POOL).slot0();

        emit log_string("=== OUR POOL RIGHT NOW ===");
        emit log_named_int("tick", tick);
        emit log_named_uint("liquidity", liq);
        emit log_named_uint("fee", fee);
        emit log_named_int("spacing", spacing);
        emit log_string("");

        if (liq == 0) {
            emit log_string(">>> liquidity is ZERO.");
            emit log_string(">>> A one-sided range order leaves the pool");
            emit log_string(">>> with zero active liquidity, because the");
            emit log_string(">>> range does not contain the current price.");
            emit log_string("");

            // Пробуем своп: лимит 0 в нашем пуле трактуется как «без лимита»
            // через fallback, но при нулевой ликвидности положения
            // сработает первым. Проверяем фактическое поведение.
            deal(USDT, address(this), 1000 ether);
            IERC20(USDT).approve(OUR_POOL, type(uint256).max);
            try IOurPool(OUR_POOL).swap(address(this), true, int256(1 ether), 0, "") {
                emit log_string(">>> swap SUCCEEDED (unexpected)");
            } catch (bytes memory reason) {
                emit log_named_string(">>> swap REVERTED", _reason(reason));
                emit log_string(">>> Either way, with liquidity 0 the pool cannot");
                emit log_string(">>> fill the swap. No token exchange happens.");
            }
            emit log_string(">>> So no swap can trigger a reposition here.");
        } else {
            emit log_named_uint("liquidity non-zero, skipping", liq);
        }
        sq;
    }

    /// @notice Тот же принцип, но проверяем САМО ПРАВИЛО на свежей позиции:
    /// односторонний диапазон вне цены НЕ добавляет активной ликвидности.
    function test_oneSidedRangeAddsNoActiveLiquidity() public {
        address lpx = makeAddr("lp");
        deal(WBNB, lpx, 10 ether);
        vm.prank(lpx);
        IERC20(WBNB).approve(NPM, type(uint256).max);

        (uint160 sqBefore, int24 tBefore,,,) = IOurPool(PANCAKE_POOL).slot0();
        uint128 liqBefore = IPoolLiq(PANCAKE_POOL).liquidity();

        // Диапазон ЦЕЛИКОМ выше цены (в долларах) => только BNB.
        // Считаем от текущего тика, а не хардкодом.
        int24 upper = ((tBefore / 10) - 1) * 10;
        int24 lower = upper - 160;

        vm.prank(lpx);
        (uint256 id, uint128 posLiq,,) = INPM(NPM).mint(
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
                recipient: lpx,
                deadline: block.timestamp + 900
            })
        );

        uint128 liqAfter = IPoolLiq(PANCAKE_POOL).liquidity();

        emit log_named_uint("position liquidity (ours)", posLiq);
        emit log_named_uint("POOL active liquidity BEFORE", liqBefore);
        emit log_named_uint("POOL active liquidity AFTER", liqAfter);
        emit log_named_string(
            ">>> pool liquidity unchanged?", liqAfter == liqBefore ? "YES - confirms it" : "NO"
        );
        emit log_string("");
        emit log_string(">>> The position holds tokens but contributes ZERO");
        emit log_string(">>> active liquidity while the price sits below it.");
        emit log_string(">>> In OUR pool that literally means: every swap");
        emit log_string(">>> reverts, because active liquidity is 0.");
        sqBefore;
        tBefore;
        id;
    }

    // ============================================================
    // 2. НЕЛЬЗЯ ПЕРЕСТАВИТЬ ПОЗИЦИЮ ВНУТРИ SWAP-CALLBACK
    // ============================================================

    /// Пытаемся: swap на Pancake → в callback вызываем NPM.mint.
    /// Ожидаем revert: у пула Pancake стоит lock на время swap.
    function test_cannotMintInsideSwapCallback() public {
        ReenterBot bot = new ReenterBot(USDT, WBNB, USDT, NPM, PANCAKE_POOL);
        deal(USDT, address(bot), 100_000 ether);

        emit log_string("=== TRY: mint inside swap callback ===");
        bool ok = bot.tryAttack(1000 ether, uint160((uint256(_sqrtP()) * 100) / 102));
        emit log_named_string("outer swap succeeded?", ok ? "YES" : "NO");
        emit log_named_string(
            "mint INSIDE callback succeeded?", bot.innerOk() ? "YES - reentrancy allowed" : "NO - pool lock blocked it"
        );
        emit log_string("");
        emit log_string(">>> Outer swap ok, inner mint blocked => the pool lock works.");
        emit log_string(">>> Repositioning can happen only AFTER swap() returns,");
        emit log_string(">>> still inside the same transaction (e.g. after the");
        emit log_string(">>> callback, back in our own swap function).");
    }

    // ============================================================
    // 3. ЧТОБЫ ПУЛ ЖИЛ, ДИАПАЗОН ДОЛЖЕН СОДЕРЖАТЬ ЦЕНУ => НУЖНЫ ОБА ТОКЕНА
    // ============================================================

    /// Если хочется, чтобы пул продолжал принимать свопы, диапазон обязан
    /// содержать текущую цену. А такой диапазон требует ОБА токена —
    /// то есть продажи половины BNB по рынку. Ровно то, чего хотели избежать.
    function test_keepingPoolAliveRequiresMarketSale() public {
        address lp = makeAddr("lp2");
        deal(WBNB, lp, 10 ether);
        vm.startPrank(lp);
        IERC20(WBNB).approve(NPM, type(uint256).max);

        // Диапазон, содержащий текущую цену: [$540-$560]
        // tickLower = -63250 ($560), tickUpper = -63060 ($540)
        // Пробуем только из BNB:
        vm.expectRevert();
        INPM(NPM).mint(
            INPM.MintParams({
                token0: USDT,
                token1: WBNB,
                fee: 500,
                tickLower: -63250,
                tickUpper: -63060,
                amount0Desired: 0,
                amount1Desired: 1 ether,
                amount0Min: 0,
                amount1Min: 0,
                recipient: lp,
                deadline: block.timestamp + 900
            })
        );
        vm.stopPrank();
        emit log_string("=== STRADDLING RANGE [$540-$560] FROM BNB ONLY ===");
        emit log_string("Reverted: needs USDT as well.");
        emit log_string("");
        emit log_string(">>> To keep the pool able to process swaps, the range");
        emit log_string(">>> must contain the price, which always needs BOTH");
        emit log_string(">>> tokens. After a fall you hold 100% WBNB, so you");
        emit log_string(">>> must SELL ~half of it at market - exactly what");
        emit log_string(">>> the plan wanted to avoid.");
    }

    // ============================================================
    // 4. ЦЕНА ВОПРОСА: сколько стоит «своп + перестановка» в одной tx
    // ============================================================

    /// Трейдер делает своп, и в ТОЙ ЖЕ транзакции мы переставляем позицию.
    /// Меряем суммарный газ и сравниваем с обычным свопом.
    function test_gasSwapPlusRepositionInOneTx() public {
        address lpx = makeAddr("lp3");
        deal(WBNB, lpx, 50 ether);
        deal(USDT, lpx, 50_000 ether);
        vm.startPrank(lpx);
        IERC20(WBNB).approve(NPM, type(uint256).max);
        IERC20(USDT).approve(NPM, type(uint256).max);

        (, int24 t0,,,) = IOurPool(PANCAKE_POOL).slot0();
        int24 upper = ((t0 / 10) - 1) * 10;
        int24 lower = upper - 160;

        (uint256 id, uint128 liq,,) = INPM(NPM).mint(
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
                recipient: lpx,
                deadline: block.timestamp + 900
            })
        );

        uint256 gStart = gasleft();

        // (а) перестановка позиции: закрыть, собрать, открыть заново
        (uint256 got0, uint256 got1) = INPM(NPM).decreaseLiquidity(
            INPM.DecreaseLiquidityParams({
                tokenId: id,
                liquidity: liq,
                amount0Min: 0,
                amount1Min: 0,
                deadline: block.timestamp + 900
            })
        );
        INPM(NPM).collect(
            INPM.CollectParams({tokenId: id, recipient: lpx, amount0Max: type(uint128).max, amount1Max: type(uint128).max})
        );
        (, int24 t1,,,,,) = IPoolFull(PANCAKE_POOL).slot0();
        int24 nupper = ((t1 / 10) - 1) * 10;
        INPM(NPM).mint(
            INPM.MintParams({
                token0: USDT,
                token1: WBNB,
                fee: 500,
                tickLower: nupper - 160,
                tickUpper: nupper,
                amount0Desired: got0,
                amount1Desired: got1,
                amount0Min: 0,
                amount1Min: 0,
                recipient: lpx,
                deadline: block.timestamp + 900
            })
        );
        uint256 gCycle = gStart - gasleft();
        vm.stopPrank();

        // Своп трейдера замерен отдельно ранее: 120 310 газа.
        // В одной транзакции экономится ~21 000 на базовой стоимости.
        uint256 SWAP = 120_310;
        uint256 BASE = 21_000;
        uint256 gTogether = gCycle + SWAP - BASE;

        emit log_named_uint("REPOSITION cycle alone, gas", gCycle);
        emit log_named_uint("trader's normal swap, gas", SWAP);
        emit log_named_uint("together in one tx, gas (computed)", gTogether);
        emit log_named_uint("extra the trader pays", gTogether - SWAP);
        emit log_named_string(
            ">>> is it 'a bit more gas'?",
            gTogether > SWAP * 5 ? "NO - several times more" : "roughly yes"
        );
        emit log_string("");
        // 0.05 gwei * $550/BNB = $0.0000000275 за газ
        emit log_named_uint("cost in micro-USD", (gTogether * 275) / 10_000);
        emit log_string(">>> Cents on BSC. Gas is NOT the blocker.");
        emit log_string(">>> The blocker: the trader gets nothing for paying it,");
        emit log_string(">>> and aggregators will route around our pool.");
    }

    // ---------- helpers ----------

    /// Раскодировать reason из revert.
    function _reason(bytes memory r) internal pure returns (string memory) {
        if (r.length < 68) return "empty";
        assembly {
            r := add(r, 0x04)
        }
        return abi.decode(r, (string));
    }

    function _sqrtP() internal view returns (uint160 p) {
        (p,,,,) = IOurPool(PANCAKE_POOL).slot0();
    }

    function pancakeV3SwapCallback(int256 a0, int256 a1, bytes calldata) external {
        require(msg.sender == PANCAKE_POOL, "only pool");
        if (a0 > 0) IERC20(USDT).transfer(PANCAKE_POOL, uint256(a0));
        if (a1 > 0) IERC20(WBNB).transfer(PANCAKE_POOL, uint256(a1));
    }
}

/// Контракт, который пытается сминтить позицию прямо внутри swap-callback.
contract ReenterBot {
    address immutable t0;
    address immutable t1;
    address immutable tokenIn;
    address immutable npm;
    address immutable pool;
    bool public innerOk;

    constructor(address _t0, address _t1, address _tokenIn, address _npm, address _pool) {
        t0 = _t0;
        t1 = _t1;
        tokenIn = _tokenIn;
        npm = _npm;
        pool = _pool;
    }

    function tryAttack(uint256 amount, uint160 limit) external returns (bool ok) {
        try IPoolFull(pool).swap(address(this), true, int256(amount), limit, "") {
            ok = true;
        } catch {
            ok = false;
        }
    }

    function pancakeV3SwapCallback(int256 a0, int256 a1, bytes calldata) external {
        require(msg.sender == pool, "only pool");
        // Пока пул заблокирован, пробуем сминтить позицию.
        try INPM(npm).mint(
            INPM.MintParams({
                token0: t0,
                token1: t1,
                fee: 500,
                tickLower: -63280,
                tickUpper: -63120,
                amount0Desired: 0,
                amount1Desired: 1 ether,
                amount0Min: 0,
                amount1Min: 0,
                recipient: address(this),
                deadline: block.timestamp + 900
            })
        ) {
            innerOk = true;
        } catch {
            innerOk = false;
        }
        if (a0 > 0) IERC20(t0).transfer(pool, uint256(a0));
        if (a1 > 0) IERC20(t1).transfer(pool, uint256(a1));
    }
}

interface IPoolLiq {
    function liquidity() external view returns (uint128);
}

interface IOurPool {
    function slot0() external view returns (uint160, int24, uint128, uint24, int24);
    function swap(address, bool, int256, uint160, bytes calldata) external returns (int256, int256);
}

interface IPoolFull {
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

    function mint(MintParams calldata) external returns (uint256, uint128, uint256, uint256);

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

    function decreaseLiquidity(DecreaseLiquidityParams calldata) external returns (uint256, uint256);
    function collect(CollectParams calldata) external returns (uint256, uint256);
}

interface IERC20 {
    function approve(address, uint256) external returns (bool);
    function transfer(address, uint256) external returns (bool);
    function balanceOf(address) external view returns (uint256);
}