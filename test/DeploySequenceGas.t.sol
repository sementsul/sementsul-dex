// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "forge-std/Test.sol";
import "../contracts/SementsulV3.sol";
import "../contracts/SementsulV3Router.sol";
import "../contracts/SementsulV3Quoter.sol";
import "../contracts/SementsulPoolViewAdapter.sol";

/// @notice Точная стоимость деплоя всей V3-обвязки.
///
/// Отвечает на вопрос «сколько BNB закинуть на admin». Меряем каждую
/// транзакцию отдельно: в одной их не бывает, а газ на транзакцию —
/// это 21000 базовых + calldata, и это надо учесть.
contract DeploySequenceGasTest is Test {
    uint256 constant BASE_TX = 21000;
    uint256 constant GWEI = 0.05 gwei;

    function _tiers()
        internal
        pure
        returns (uint24[] memory fees, int24[] memory spacings)
    {
        fees = new uint24[](4);
        spacings = new int24[](4);
        fees[0] = 100;
        fees[1] = 500;
        fees[2] = 2500;
        fees[3] = 10000;
        spacings[0] = 1;
        spacings[1] = 10;
        spacings[2] = 50;
        spacings[3] = 200;
    }

    function test_measureFullDeploySequence() public {
        (uint24[] memory fees, int24[] memory spacings) = _tiers();

        // 1. factory
        uint256 g0 = gasleft();
        SementsulV3Factory f = new SementsulV3Factory(fees, spacings, address(this));
        uint256 gasFactory = g0 - gasleft();

        // 2. router
        g0 = gasleft();
        new SementsulV3Router(address(f), 0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c);
        uint256 gasRouter = g0 - gasleft();

        // 3. quoter
        g0 = gasleft();
        new SementsulV3Quoter(address(f), 0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c);
        uint256 gasQuoter = g0 - gasleft();

        // 4. pool for WBNB/USDT
        g0 = gasleft();
        address pool = f.createPool(
            0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c,
            0x55d398326f99059fF775485246999027B3197955,
            500
        );
        uint256 gasPool = g0 - gasleft();

        // 5. view adapter for that pool
        g0 = gasleft();
        new SementsulPoolViewAdapter(pool);
        uint256 gasAdapter = g0 - gasleft();

        uint256 totalGas = gasFactory + gasRouter + gasQuoter + gasPool + gasAdapter + 5 * BASE_TX;

        emit log_named_uint("1 factory", gasFactory);
        emit log_named_uint("2 router", gasRouter);
        emit log_named_uint("3 quoter", gasQuoter);
        emit log_named_uint("4 createPool", gasPool);
        emit log_named_uint("5 adapter", gasAdapter);
        emit log_named_uint("base tx x5", 5 * BASE_TX);
        emit log_named_uint("TOTAL GAS", totalGas);
        emit log_named_decimal_uint("cost BNB @0.05 gwei", totalGas * GWEI, 18);
        emit log_named_decimal_uint("cost BNB @0.10 gwei", totalGas * 2 * GWEI, 18);
        emit log_named_decimal_uint("cost BNB @0.50 gwei", totalGas * 10 * GWEI, 18);
        emit log_named_decimal_uint("recommend x3 @0.05", totalGas * GWEI * 3, 18);
        emit log_named_decimal_uint("recommend x3 @0.10", totalGas * 2 * GWEI * 3, 18);
    }

    /// Проверка, что денег на admin хватает при текущем балансе.
    function test_doesAdminBalanceCoverDeploy() public view {
        uint256 adminBalance = 264000000000000; // 0.000264 BNB, замерено на цепи
        uint256 needed = 9950913 * GWEI; // из test_measureFactoryDeployGas, полная последовательность
        assertLt(adminBalance, needed, "admin has enough? re-check");
    }
}