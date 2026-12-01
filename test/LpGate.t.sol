// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";

interface IV3Factory {
    function createPool(address, address, uint24) external returns (address);
    function admin() external view returns (address);
    function jitDelayBlocks(uint24) external view returns (uint64);
}

interface IV3PoolGate {
    function initializePrice(uint160) external;
    function mint(address, int24, int24, uint128) external returns (uint256, uint256);
    function burn(int24, int24, uint128) external returns (uint256, uint256);
    function lpGate() external view returns (address);
    function setLpGate(address) external;
    function sqrtPriceX96() external view returns (uint160);
}

contract MockERC20 {
    string public name;
    string public symbol;
    uint8 public constant decimals = 18;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    constructor(string memory n, string memory s) {
        name = n;
        symbol = s;
    }

    function mint(address to, uint256 a) external {
        balanceOf[to] += a;
    }

    function approve(address sp, uint256 a) external returns (bool) {
        allowance[msg.sender][sp] = a;
        return true;
    }

    function transfer(address to, uint256 a) external returns (bool) {
        require(balanceOf[msg.sender] >= a, "BAL");
        balanceOf[msg.sender] -= a;
        balanceOf[to] += a;
        return true;
    }

    function transferFrom(address f, address to, uint256 a) external returns (bool) {
        require(balanceOf[f] >= a, "BAL");
        require(allowance[f][msg.sender] >= a, "ALLOW");
        allowance[f][msg.sender] -= a;
        balanceOf[f] -= a;
        balanceOf[to] += a;
        return true;
    }
}

/// @notice Проверяет главное свойство закрытого пула: если lpGate задан,
/// никто кроме владельца не может стать поставщиком ликвидности, то есть
/// JIT-боту физически некуда встать.
contract LpGateTest is Test {
    IV3Factory factory;
    IV3PoolGate pool;
    MockERC20 tokenA;
    MockERC20 tokenB;

    address admin = address(0xAD);
    address owner = address(0xBEEF);
    address attacker = address(0xBAD);
    address honest = address(0x600D);

    uint24 constant FEE = 500;
    int24 constant SPACING = 10;

    // цена 1:1 в формате Q64.96
    uint160 constant SQRT_1 = 79228162514264337593543950336;

    function setUp() public {
        tokenA = new MockERC20("A", "A");
        tokenB = new MockERC20("B", "B");
        // гарантируем порядок адресов
        if (address(tokenA) > address(tokenB)) {
            (tokenA, tokenB) = (tokenB, tokenA);
        }

        uint24[] memory fees = new uint24[](1);
        fees[0] = FEE;
        int24[] memory sp = new int24[](1);
        sp[0] = SPACING;

        factory = IV3Factory(_deployFactory(fees, sp, admin));
        pool = IV3PoolGate(factory.createPool(address(tokenA), address(tokenB), FEE));
        // initializePrice is admin-only now: a stranger must not be able to pick
        // the opening price of an empty pool.
        vm.prank(admin);
        pool.initializePrice(SQRT_1);
    }

    function _deployFactory(uint24[] memory fees, int24[] memory sp, address a)
        internal
        returns (address addr)
    {
        bytes memory code = vm.getCode("SementsulV3.sol:SementsulV3Factory");
        bytes memory args = abi.encode(fees, sp, a);
        bytes memory full = abi.encodePacked(code, args);
        assembly {
            addr := create(0, add(full, 0x20), mload(full))
        }
        require(addr != address(0), "deploy failed");
    }

    function _fund(address who) internal {
        tokenA.mint(who, 1e24);
        tokenB.mint(who, 1e24);
        vm.startPrank(who);
        tokenA.approve(address(pool), type(uint256).max);
        tokenB.approve(address(pool), type(uint256).max);
        vm.stopPrank();
    }

    function test_openPoolAnybodyCanMint() public {
        // по умолчанию gate не задан
        assertEq(pool.lpGate(), address(0), "gate should start open");

        _fund(honest);
        vm.prank(honest);
        (uint256 a0, uint256 a1) = pool.mint(honest, -600, 600, 1e18);
        assertGt(a0, 0, "should mint token0");
        assertGt(a1, 0, "should mint token1");
    }

    function test_setGateOnlyAdmin() public {
        vm.prank(attacker);
        vm.expectRevert();
        pool.setLpGate(attacker);
    }

    function test_gateBlocksOutsiders() public {
        vm.prank(admin);
        pool.setLpGate(owner);

        assertEq(pool.lpGate(), owner, "gate set");
        _fund(honest);

        // честный LP больше не может войти
        vm.prank(honest);
        vm.expectRevert(bytes("Sementsul: LP_CLOSED"));
        pool.mint(honest, -600, 600, 1e18);

        // и атакующий тоже
        _fund(attacker);
        vm.prank(attacker);
        vm.expectRevert(bytes("Sementsul: LP_CLOSED"));
        pool.mint(attacker, -600, 600, 1e18);
    }

    function test_ownerCanStillMintAndBurn() public {
        vm.prank(admin);
        pool.setLpGate(owner);
        _fund(owner);

        vm.prank(owner);
        (uint256 a0, uint256 a1) = pool.mint(owner, -600, 600, 1e18);
        assertGt(a0 + a1, 0, "owner can mint");

        vm.prank(owner);
        (uint256 b0, uint256 b1) = pool.burn(-600, 600, 1e18);
        assertGt(b0 + b1, 0, "owner can burn");
    }

    function test_jitBotCannotEnterTheOnlyPool() public {
        // Это и есть суть: до закрытия бот мог встать перед свопом.
        // После закрытия — не может, даже с бесконечным капиталом.
        vm.prank(admin);
        pool.setLpGate(owner);

        _fund(attacker);
        vm.prank(attacker);
        vm.expectRevert(bytes("Sementsul: LP_CLOSED"));
        pool.mint(attacker, -100, 100, 1e20);
    }

    function test_adminCanReopen() public {
        vm.prank(admin);
        pool.setLpGate(owner);
        vm.prank(admin);
        pool.setLpGate(address(0));

        _fund(honest);
        vm.prank(honest);
        (uint256 a0,) = pool.mint(honest, -600, 600, 1e18);
        assertGt(a0, 0, "open again");
    }

    /// @notice Фаззинг: что бы ни подавали, при заданном gate минтить
    /// может только owner, и никакое значение не открывает пул обходным путём.
    function testFuzz_onlyOwnerCanMintWhenGated(address caller, uint128 amount) public {
        vm.assume(caller != address(0));
        vm.assume(caller != owner);
        vm.assume(amount > 0);

        vm.prank(admin);
        pool.setLpGate(owner);
        _fund(caller);

        vm.prank(caller);
        vm.expectRevert(bytes("Sementsul: LP_CLOSED"));
        pool.mint(caller, -600, 600, amount);
    }

    /// @notice Инвариант: при gate != 0 ликвидность может появиться только
    /// от gate-адреса. Проверяем на случайных значениях gate.
    function testFuzz_gateIsStrict(address gateOwner, address caller) public {
        vm.assume(gateOwner != address(0));
        vm.assume(caller != address(0));
        vm.assume(caller != gateOwner);

        vm.prank(admin);
        pool.setLpGate(gateOwner);
        _fund(caller);

        vm.prank(caller);
        vm.expectRevert(bytes("Sementsul: LP_CLOSED"));
        pool.mint(caller, -600, 600, 1e18);
    }
}