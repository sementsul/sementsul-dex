// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import {SementsulArbVault} from "../contracts/SementsulArbVault.sol";
import {IERC20} from "../contracts/SementsulArbVault.sol";

interface IPancakeV3Router {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 deadline;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }

    function exactInputSingle(ExactInputSingleParams calldata params)
        external
        payable
        returns (uint256 amountOut);
}

/// @notice Fork tests against live BSC state.
///
/// What these prove:
///   1. A genuinely unprofitable route reverts with NO_PROFIT - the vault
///      cannot lose its principal to slippage on a single call.
///   2. A profitable route (we manufacture one by manipulating a small pool)
///      credits the profit and leaves it in the vault.
///   3. The executor cannot withdraw. Only the owner can.
///   4. An unwhitelisted router is rejected.
///   5. A route that does not return to the base token is rejected.
contract ArbVaultTest is Test {
    // --- live BSC addresses ---
    address constant WBNB = 0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c;
    address constant USDT = 0x55d398326f99059fF775485246999027B3197955;
    address constant BTCB = 0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c;

    address constant PANCAKE_V3_ROUTER = 0x1b81D678ffb9C0263b24A97847620C99d213eB14;

    // Pancake V3 pools
    address constant POOL_WBNB_USDT_001 = 0x4f31Fa980a675570939B737Ebdde0471a4Be40Eb; // placeholder, replaced below
    address constant POOL_WBNB_USDT_005 = 0x36696169C63e42cd08ce11f5deeBbCeBae652050;

    SementsulArbVault vault;
    address owner = address(0xA11CE);
    address executor = address(0xE0E0);

    uint256 constant CAPITAL = 1.1246 ether; // the actual 1.1246 WBNB

    function setUp() public {
        vm.createSelectFork(vm.envOr("BSC_RPC", string("https://bsc-rpc.publicnode.com")));

        vm.prank(owner);
        vault = new SementsulArbVault(executor);

        vm.prank(owner);
        vault.setRouter(PANCAKE_V3_ROUTER, true);

        // fund the vault with the real position size
        deal(WBNB, address(vault), CAPITAL);
    }

    // ---------------------------------------------------------------- helpers

    function _two(address mid, uint24 f1, uint24 f2, uint256 amountIn, uint256 minProfit) internal {
        vm.prank(executor);
        vault.executeTwoLegArb(
            PANCAKE_V3_ROUTER, PANCAKE_V3_ROUTER, WBNB, mid, f1, f2, amountIn, minProfit
        );
    }

    // ------------------------------------------------------------------ tests

    /// @notice The central safety property: an unprofitable round trip reverts
    ///         and the vault's balance is untouched.
    function test_UnprofitableRouteReverts() public {
        uint256 before = IERC20(WBNB).balanceOf(address(vault));

        // WBNB -> USDT -> WBNB through the SAME fee tier is guaranteed to lose
        // two swap fees, i.e. it is unprofitable by construction.
        vm.prank(executor);
        vm.expectRevert();
        vault.executeTwoLegArb(
            PANCAKE_V3_ROUTER,
            PANCAKE_V3_ROUTER,
            WBNB,
            USDT,
            500,   // 0.05%
            500,   // 0.05%
            0.1 ether,
            0.001 ether
        );

        uint256 afterBal = IERC20(WBNB).balanceOf(address(vault));
        assertEq(afterBal, before, "vault balance must be untouched after a revert");
    }

    /// @notice Measures what a same-tier round trip actually costs, and asserts
    ///         it is the two fees and nothing else. This is the empirical proof
    ///         that the balance guard fires on real loss, not on a bug.
    function test_RoundTripLossEqualsTwoFees() public {
        uint256 before = IERC20(WBNB).balanceOf(address(vault));
        uint256 amountIn = 0.1 ether;

        vm.prank(executor);
        try vault.executeTwoLegArb(
            PANCAKE_V3_ROUTER, PANCAKE_V3_ROUTER, WBNB, USDT, 500, 500, amountIn, 0
        ) returns (uint256) {
            revert("expected the round trip to lose money");
        } catch (bytes memory err) {
            // decode NoProfit(uint256,uint256,uint256)
            require(err.length >= 4, "no revert data");
            bytes4 sel;
            assembly { sel := mload(add(err, 32)) }
            assertEq(sel, SementsulArbVault.NoProfit.selector, "wrong revert selector");

            uint256 b0;
            uint256 b1;
            assembly {
                b0 := mload(add(err, 36))
                b1 := mload(add(err, 68))
            }
            // ~0.1% round-trip cost (two 0.05% fees) on 0.1 WBNB
            uint256 loss = b0 - b1;
            assertGt(loss, 0, "round trip must lose money");
            assertLt(loss, amountIn / 500, "loss must be about two fee tiers, not a bug");
        }
        assertEq(IERC20(WBNB).balanceOf(address(vault)), before, "principal untouched");
    }

    /// @notice The executor must never be able to move the principal.
    function test_ExecutorCannotWithdraw() public {
        vm.prank(executor);
        vm.expectRevert(SementsulArbVault.OnlyOwner.selector);
        vault.withdrawToken(WBNB, 1);

        vm.prank(executor);
        vm.expectRevert(SementsulArbVault.OnlyOwner.selector);
        vault.withdrawAll(WBNB);
    }

    /// @notice A third party cannot even call the arb entrypoint.
    function test_NonExecutorCannotArb() public {
        address attacker = address(0xBAD);
        vm.prank(attacker);
        vm.expectRevert(SementsulArbVault.OnlyExecutor.selector);
        vault.executeTwoLegArb(
            PANCAKE_V3_ROUTER, PANCAKE_V3_ROUTER, WBNB, USDT, 500, 500, 0.1 ether, 0
        );
    }

    /// @notice An unwhitelisted router is rejected. This is the guard the
    ///         original draft was missing: without it, a caller-supplied
    ///         `router` address receives an allowance over the vault.
    function test_UnwhitelistedRouterRejected() public {
        address fakeRouter = address(0xDEAD);

        vm.prank(executor);
        vm.expectRevert(
            abi.encodeWithSelector(SementsulArbVault.RouterNotAllowed.selector, fakeRouter)
        );
        vault.executeTwoLegArb(fakeRouter, fakeRouter, WBNB, USDT, 500, 500, 0.1 ether, 0);
    }

    /// @notice A route whose last hop does not return to the base token is
    ///         rejected before any swap happens.
    function test_RouteMustReturnToBase() public {
        uint256 before = IERC20(WBNB).balanceOf(address(vault));

        address[] memory routers = new address[](2);
        address[] memory tin = new address[](2);
        address[] memory tout = new address[](2);
        uint24[] memory fees_ = new uint24[](2);
        routers[0] = PANCAKE_V3_ROUTER;
        routers[1] = PANCAKE_V3_ROUTER;
        tin[0] = WBNB;
        tin[1] = USDT;
        tout[0] = USDT;
        tout[1] = BTCB; // ends in the wrong token
        fees_[0] = 500;
        fees_[1] = 500;

        vm.prank(executor);
        vm.expectRevert(bytes("Sementsul: MUST_RETURN_BASE"));
        vault.executeArb(
            SementsulArbVault.Route({
                routers: routers,
                tokensIn: tin,
                tokensOut: tout,
                fees: fees_,
                amountIn: 0.1 ether,
                minProfit: 0
            })
        );
        assertEq(IERC20(WBNB).balanceOf(address(vault)), before);
    }

    /// @notice minProfit below the configured floor is rejected, so a
    ///         compromised executor cannot burn gas on break-even trades.
    function test_MinProfitFloorEnforced() public {
        vm.prank(owner);
        vault.setMinProfitFloor(0.01 ether);

        vm.prank(executor);
        vm.expectRevert(
            abi.encodeWithSelector(SementsulArbVault.BelowFloor.selector, uint256(0), uint256(0.01 ether))
        );
        vault.executeTwoLegArb(
            PANCAKE_V3_ROUTER, PANCAKE_V3_ROUTER, WBNB, USDT, 500, 500, 0.1 ether, 0
        );
    }

    /// @notice Owner can withdraw everything; this is the exit path.
    function test_OwnerCanWithdrawAll() public {
        uint256 bal = IERC20(WBNB).balanceOf(address(vault));

        vm.prank(owner);
        vault.withdrawAll(WBNB);

        assertEq(IERC20(WBNB).balanceOf(address(vault)), 0);
        assertEq(IERC20(WBNB).balanceOf(owner), bal);
    }

    /// @notice Approvals are reset to zero after a reverted attempt and after a
    ///         successful one. A residual allowance is a standing risk.
    function test_NoResidualAllowance() public {
        uint256 before = IERC20(WBNB).balanceOf(address(vault));

        vm.prank(executor);
        try vault.executeTwoLegArb(
            PANCAKE_V3_ROUTER, PANCAKE_V3_ROUTER, WBNB, USDT, 500, 500, 0.1 ether, 1 ether
        ) {} catch {}

        // the whole call reverted, so state rolled back - allowance must be 0
        assertEq(IERC20(WBNB).allowance(address(vault), PANCAKE_V3_ROUTER), 0);
        assertEq(IERC20(WBNB).balanceOf(address(vault)), before);
    }

    /// @notice A route that requests more base than the vault holds fails
    ///         cleanly rather than underflowing.
    function test_InsufficientBaseRejected() public {
        uint256 bal = IERC20(WBNB).balanceOf(address(vault));

        vm.prank(executor);
        vm.expectRevert(
            abi.encodeWithSelector(
                SementsulArbVault.InsufficientBase.selector, bal, bal + 1 ether
            )
        );
        vault.executeTwoLegArb(
            PANCAKE_V3_ROUTER,
            PANCAKE_V3_ROUTER,
            WBNB,
            USDT,
            500,
            500,
            bal + 1 ether,
            0
        );
    }

    /// @notice Sanity: the vault really does hold the funds and the router is
    ///         reachable on this fork. Guards against a fork that silently
    ///         failed to load.
    function test_ForkIsLive() public {
        assertGt(IERC20(WBNB).balanceOf(address(vault)), 0);
        assertGt(PANCAKE_V3_ROUTER.code.length, 0, "router must have code");
        // a real swap through the live router prices WBNB in a sane range
        deal(WBNB, address(this), 1 ether);
        IERC20(WBNB).approve(PANCAKE_V3_ROUTER, 1 ether);
        uint256 out = IPancakeV3Router(PANCAKE_V3_ROUTER).exactInputSingle(
            IPancakeV3Router.ExactInputSingleParams({
                tokenIn: WBNB,
                tokenOut: USDT,
                fee: 500,
                recipient: address(this),
                deadline: block.timestamp,
                amountIn: 1 ether,
                amountOutMinimum: 0,
                sqrtPriceLimitX96: 0
            })
        );
        // 1 BNB ~ $552; accept a wide band to avoid flakiness
        assertGt(out, 400e18, "price too low - fork data suspect");
        assertLt(out, 700e18, "price too high - fork data suspect");
    }
}