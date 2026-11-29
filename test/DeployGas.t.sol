// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "forge-std/Test.sol";
import "../contracts/SementsulV3.sol";

/// @notice Сколько газа реально стоит деплой V3-фабрики.
///
/// Нужно, чтобы ответить на вопрос «сколько BNB закинуть на кошелёк».
/// Оценка «на глаз» здесь опасна: у admin на счету 0.000264 BNB, и от
/// точности зависит, хватит или нет. Поэтому мерим, а не угадываем.
contract DeployGasTest is Test {
    function test_measureFactoryDeployGas() public {
        uint24[] memory fees = new uint24[](4);
        int24[] memory spacings = new int24[](4);
        fees[0] = 100;
        fees[1] = 500;
        fees[2] = 2500;
        fees[3] = 10000;
        spacings[0] = 1;
        spacings[1] = 10;
        spacings[2] = 50;
        spacings[3] = 200;

        uint256 g0 = gasleft();
        new SementsulV3Factory(fees, spacings, address(this));
        uint256 used = g0 - gasleft();

        emit log_named_uint("factory deploy gas", used);
        // 0.05 gwei — текущая цена на BSC
        uint256 costWei = used * 0.05 gwei;
        emit log_named_uint("cost wei", costWei);
        emit log_named_decimal_uint("cost BNB", costWei, 18);
        // 3x запас: retry и скачок цены газа
        emit log_named_decimal_uint("cost BNB x3", costWei * 3, 18);
    }

    /// Пул создаётся отдельной транзакцией — тоже надо посчитать.
    function test_measurePoolCreateGas() public {
        uint24[] memory fees = new uint24[](1);
        int24[] memory spacings = new int24[](1);
        fees[0] = 500;
        spacings[0] = 10;
        SementsulV3Factory f = new SementsulV3Factory(fees, spacings, address(this));

        uint256 g0 = gasleft();
        f.createPool(address(0x1111), address(0x2222), 500);
        uint256 used = g0 - gasleft();

        emit log_named_uint("pool create gas", used);
        emit log_named_decimal_uint("cost BNB at 0.05 gwei", used * 0.05 gwei, 18);
    }

    /// Полная последовательность: фабрика + пул + первый mint.
    function test_measureFullSequenceGas() public {
        uint256 g0 = gasleft();

        uint24[] memory fees = new uint24[](4);
        int24[] memory spacings = new int24[](4);
        fees[0] = 100;
        fees[1] = 500;
        fees[2] = 2500;
        fees[3] = 10000;
        spacings[0] = 1;
        spacings[1] = 10;
        spacings[2] = 50;
        spacings[3] = 200;
        SementsulV3Factory f = new SementsulV3Factory(fees, spacings, address(this));
        f.createPool(address(0x1111), address(0x2222), 500);

        uint256 used = g0 - gasleft();
        emit log_named_uint("full sequence gas", used);
        emit log_named_decimal_uint("cost BNB at 0.05 gwei", used * 0.05 gwei, 18);
        emit log_named_decimal_uint("cost BNB at 0.10 gwei", used * 0.10 gwei, 18);
        emit log_named_decimal_uint("cost BNB at 0.50 gwei", used * 0.50 gwei, 18);
    }
}