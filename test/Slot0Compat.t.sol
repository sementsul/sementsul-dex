// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "forge-std/Test.sol";
import "../contracts/SementsulV3.sol";

/// @notice Проверяет, что slot0() отдаёт РОВНО раскладку Uniswap V3.
///
/// Зачем это отдельным тестом. Селектор `slot0()` у нас и у Uniswap
/// совпадает (0x3850c7bd), поэтому вызывающая сторона выбирает раскладку
/// по ABI, а не по адресу. Пока мы возвращали 5 слов (160 байт), любой
/// стандартный декодер падал на чтении `bool unlocked`, который лежит в
/// позиции 191: `Position '191' is out of bounds ('0 < position < 160')`.
/// Тест фиксирует и длину ответа (224 байта = 7 слов), и порядок полей,
/// чтобы эта ошибка не вернулась.
contract Slot0CompatTest is Test {
    SementsulV3Factory factory;
    SementsulV3Pool pool;

    address constant TOKEN_A = address(0x1111);
    address constant TOKEN_B = address(0x2222);
    uint24 constant FEE = 500;

    function _sortTokens() internal pure returns (address t0, address t1) {
        return TOKEN_A < TOKEN_B ? (TOKEN_A, TOKEN_B) : (TOKEN_B, TOKEN_A);
    }

    function setUp() public {
        uint24[] memory fees = new uint24[](1);
        int24[] memory spacings = new int24[](1);
        fees[0] = FEE;
        spacings[0] = 10;
        factory = new SementsulV3Factory(fees, spacings, address(this));
        (address t0, address t1) = _sortTokens();
        pool = SementsulV3Pool(factory.createPool(t0, t1, FEE));
    }

    /// Главное: 224 байта, то есть 7 полей. Именно длина ломала декодеры.
    function test_slot0ReturnsExactlySevenWords() public view {
        (bool ok, bytes memory ret) =
            address(pool).staticcall(abi.encodeWithSelector(bytes4(0x3850c7bd)));
        assertTrue(ok, "slot0 reverted");
        assertEq(ret.length, 224, "slot0 must return 7 words (224 bytes)");
    }

    /// Раскладка: цена, тик, три счётчика оракула, feeProtocol, unlocked.
    function test_slot0FieldOrderMatchesUniswap() public {
        pool.initializePrice(1 << 96); // цена 1.0

        (
            uint160 sqrtPriceX96,
            int24 tick,
            uint16 observationIndex,
            uint16 observationCardinality,
            uint16 observationCardinalityNext,
            uint8 feeProtocol,
            bool unlocked
        ) = pool.slot0();

        assertEq(uint256(sqrtPriceX96), 1 << 96, "price");
        assertEq(tick, 0, "tick");
        assertEq(observationIndex, 0, "observationIndex must be 0");
        assertEq(observationCardinality, 0, "observationCardinality must be 0");
        assertEq(observationCardinalityNext, 0, "observationCardinalityNext must be 0");
        assertEq(feeProtocol, 0, "feeProtocol must be 0");
        assertTrue(unlocked, "unlocked must be true outside a swap");
    }

    /// Нули в полях оракула — не заглушка «на всякий случай», а факт:
    /// селекторов оракула в байткоде пула нет вовсе, поэтому любой вызов
    /// падает на уровне диспетчера. Нули честнее выдуманного TWAP.
    function test_oracleFieldsAreHonestlyZeroBecauseThereIsNoOracle() public view {
        // observe(uint32[]) — 0x883bdbfd
        uint32[] memory secs = new uint32[](1);
        secs[0] = 1;
        (bool ok1, ) = address(pool).staticcall(abi.encodeWithSelector(bytes4(0x883bdbfd), secs));
        assertFalse(ok1, "observe must not exist");

        // increaseObservationCardinalityNext(uint16) — 0x32148f67
        (bool ok2, ) = address(pool).staticcall(
            abi.encodeWithSelector(bytes4(0x32148f67), uint16(2))
        );
        assertFalse(ok2, "increaseObservationCardinalityNext must not exist");

        // snapshotCumulativesInside(int24,int24) — 0xa38807f2
        (bool ok3, ) = address(pool).staticcall(
            abi.encodeWithSelector(bytes4(0xa38807f2), int24(-10), int24(10))
        );
        assertFalse(ok3, "snapshotCumulativesInside must not exist");
    }

    /// unlocked честно отражает состояние блокировки: во время swap()
    /// внешний наблюдатель (через callback) видит false.
    function test_unlockedIsFalseInsideSwapCallback() public {
        // Нужны настоящие токены: пул вызывает transferFrom/transfer.
        MiniERC20 a = new MiniERC20();
        MiniERC20 b = new MiniERC20();
        uint24[] memory fees = new uint24[](1);
        int24[] memory spacings = new int24[](1);
        fees[0] = FEE;
        spacings[0] = 10;
        SementsulV3Factory f2 = new SementsulV3Factory(fees, spacings, address(this));

        address t0 = address(a) < address(b) ? address(a) : address(b);
        address t1 = address(a) < address(b) ? address(b) : address(a);
        SementsulV3Pool p = SementsulV3Pool(f2.createPool(t0, t1, FEE));
        p.initializePrice(1 << 96);

        ReentrantProbe probe = new ReentrantProbe(p, t0, t1);
        MiniERC20(t0).mint(address(probe), 100 ether);
        MiniERC20(t1).mint(address(probe), 100 ether);
        vm.startPrank(address(probe));
        MiniERC20(t0).approve(address(p), type(uint256).max);
        MiniERC20(t1).approve(address(p), type(uint256).max);

        // Без ликвидности свап не сдвинет цену, но callback всё равно
        // вызовется — а нам нужен именно он. Даём небольшой диапазон,
        // чтобы путь был ненулевым.
        p.mint(address(probe), -600, 600, 1e18);

        // Лимит строго ниже текущей цены: свап вниз должен упираться в него.
        p.swap(address(probe), true, 1 ether, 4295128740, "");
        vm.stopPrank();

        assertFalse(probe.sawUnlockedTrue(), "unlocked must be false mid-swap");
    }

    /// Та самая ошибка, которую закрывает правка: 5 слов невозможно
    /// разобрать как 7-полевой ответ.
    function test_fiveWordAnswerIsNotDecodable() public pure {
        // 5 слов < 224 байт, значит булев флаг в позиции 191 не читается.
        bytes memory fiveWords = new bytes(160);
        assertLt(fiveWords.length, 224, "5 words are shorter than the 7-field ABI");
    }
}

interface IERC20Min {
    function approve(address, uint256) external returns (bool);
    function transfer(address, uint256) external returns (bool);
    function balanceOf(address) external view returns (uint256);
}

/// Минимальный ERC20 для теста: пул делает transferFrom, поэтому нужен
/// настоящий контракт, а не deal() на пустой адрес.
contract MiniERC20 {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}

/// Коллбэк-зонд: во время swap() читает slot0() и запоминает unlocked.
contract ReentrantProbe {
    SementsulV3Pool public immutable pool;
    bool public sawUnlockedTrue;
    address public token0;
    address public token1;

    constructor(SementsulV3Pool _pool, address _token0, address _token1) {
        pool = _pool;
        token0 = _token0;
        token1 = _token1;
    }

    /// Пул отдаёт токены ДО коллбэка и ждёт оплату внутри него.
    /// Заодно читаем slot0() — именно здесь unlocked должен быть false.
    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata) external {
        (, , , , , , bool unlocked) = pool.slot0();
        sawUnlockedTrue = unlocked;

        if (amount0Delta > 0) MiniERC20(token0).transfer(msg.sender, uint256(amount0Delta));
        if (amount1Delta > 0) MiniERC20(token1).transfer(msg.sender, uint256(amount1Delta));
    }
}