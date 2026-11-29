// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * SementsulArbVault — atomic multi-leg arbitrage vault.
 *
 * Design constraints that shaped this contract:
 *   1. The principal MUST be unstealable even if the executor key leaks.
 *      Enforced by the per-call balance check: the vault can only ever end a
 *      call with MORE baseToken than it started with (or revert).
 *   2. Routers are whitelisted by the owner. Without this, `approve(router1,..)`
 *      hands an arbitrary caller-supplied contract an allowance over the vault.
 *      The balance check protects the *net* result but a malicious router can
 *      still grief the residual allowance and burn gas.
 *   3. Allowance is reset to zero after every leg, so no residual approval
 *      survives the call.
 *   4. Reentrancy guard, because swap callbacks are attacker-controlled.
 *
 * NOT protected against, by design or by physics:
 *   - Unfavourable execution. The balance check makes an unprofitable call
 *     revert, so the vault cannot lose principal *in one call*, but a
 *     sandwich can compress a large expected profit down to exactly minProfit.
 *     That is why minProfitFloor exists.
 *   - Gas. A reverted call still costs the executor gas.
 */
interface IERC20 {
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
    function approve(address spender, uint256 amount) external returns (bool);
    function allowance(address owner, address spender) external view returns (uint256);
}

interface IV3SwapRouter {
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

contract SementsulArbVault {
    address public immutable owner;
    address public executor;

    /// @notice Routers the executor may call. Owner-controlled.
    mapping(address => bool) public routerAllowed;

    /// @notice Hard floor on minProfit, so a compromised executor cannot burn
    ///         gas on break-even trades. Owner-settable.
    uint256 public minProfitFloor;

    uint256 private _locked = 1;

    event ExecutorSet(address indexed executor);
    event RouterSet(address indexed router, bool allowed);
    event MinProfitFloorSet(uint256 floor);
    event ArbLeg(address indexed router, address tokenIn, address tokenOut, uint256 amountIn);
    event ProfitRealised(address indexed baseToken, uint256 profit);
    event Withdrawn(address indexed token, address indexed to, uint256 amount);

    error OnlyOwner();
    error OnlyExecutor();
    error RouterNotAllowed(address router);
    error InsufficientBase(uint256 have, uint256 need);
    error NoProfit(uint256 before, uint256 after_, uint256 minProfit);
    error BelowFloor(uint256 given, uint256 floor);
    error Reentrancy();
    error TransferFailed();
    error EmptyRoute();

    modifier onlyOwner() {
        if (msg.sender != owner) revert OnlyOwner();
        _;
    }

    modifier onlyExecutor() {
        if (msg.sender != executor && msg.sender != owner) revert OnlyExecutor();
        _;
    }

    modifier nonReentrant() {
        if (_locked != 1) revert Reentrancy();
        _locked = 2;
        _;
        _locked = 1;
    }

    constructor(address _executor) {
        owner = msg.sender;
        executor = _executor;
    }

    // ---------------------------------------------------------------- admin

    function setExecutor(address _executor) external onlyOwner {
        executor = _executor;
        emit ExecutorSet(_executor);
    }

    function setRouter(address router, bool allowed) external onlyOwner {
        routerAllowed[router] = allowed;
        emit RouterSet(router, allowed);
    }

    function setMinProfitFloor(uint256 floor) external onlyOwner {
        minProfitFloor = floor;
        emit MinProfitFloorSet(floor);
    }

    // ------------------------------------------------------------- arb core

    /**
     * @notice Arbitrage along an arbitrary hop path, all in one transaction.
     * @param routers   one router per hop
     * @param tokensIn  token entering each hop (tokensIn[0] == baseToken)
     * @param tokensOut token leaving each hop (last one must be baseToken)
     * @param fees      fee tier per hop
     * @param amountIn  base token to deploy on hop 0
     * @param minProfit minimum net base-token gain, else revert
     */
    struct Route {
        address[] routers;
        address[] tokensIn;
        address[] tokensOut;
        uint24[] fees;
        uint256 amountIn;
        uint256 minProfit;
    }

    function executeArb(Route calldata r) external onlyExecutor nonReentrant returns (uint256 profit) {
        profit = _executeArb(r);
    }

    /// @dev Shared body. Takes `memory` so the convenience wrapper can call it
    ///      internally: calling `this.executeArb(...)` would make msg.sender the
    ///      vault itself and trip onlyExecutor.
    function _executeArb(Route memory r) internal returns (uint256 profit) {
        uint256 n = r.routers.length;
        if (n == 0) revert EmptyRoute();
        require(
            n == r.tokensIn.length && n == r.tokensOut.length && n == r.fees.length,
            "Sementsul: LENGTH_MISMATCH"
        );

        address baseToken = r.tokensIn[0];
        // A multi-hop route must come back to the base token, otherwise the
        // balance check below would be comparing different assets.
        require(r.tokensOut[n - 1] == baseToken, "Sementsul: MUST_RETURN_BASE");

        if (r.minProfit < minProfitFloor) revert BelowFloor(r.minProfit, minProfitFloor);

        uint256 balanceBefore = IERC20(baseToken).balanceOf(address(this));
        if (balanceBefore < r.amountIn) revert InsufficientBase(balanceBefore, r.amountIn);

        profit = _runRoute(r, balanceBefore);
    }

    function _runRoute(Route memory r, uint256 balanceBefore) internal returns (uint256 profitOut) {
        address baseToken = r.tokensIn[0];
        uint256 amount = r.amountIn;
        for (uint256 i = 0; i < r.routers.length; ++i) {
            address router = r.routers[i];
            if (!routerAllowed[router]) revert RouterNotAllowed(router);

            uint256 out = _swap(router, r.tokensIn[i], r.tokensOut[i], r.fees[i], amount);

            // Reset the allowance immediately: no residual approval survives.
            _approve(r.tokensIn[i], router, 0);

            emit ArbLeg(router, r.tokensIn[i], r.tokensOut[i], amount);
            amount = out;
            if (amount == 0) revert NoProfit(balanceBefore, 0, r.minProfit);
        }

        uint256 balanceAfter = IERC20(baseToken).balanceOf(address(this));
        if (balanceAfter < balanceBefore + r.minProfit) {
            revert NoProfit(balanceBefore, balanceAfter, r.minProfit);
        }

        profitOut = balanceAfter - balanceBefore;
        emit ProfitRealised(baseToken, profitOut);
    }

    /// @notice Convenience wrapper for the common 2-hop case.
    function executeTwoLegArb(
        address router1,
        address router2,
        address baseToken,
        address midToken,
        uint24 fee1,
        uint24 fee2,
        uint256 amountIn,
        uint256 minProfit
    ) external onlyExecutor returns (uint256) {
        Route memory r;
        r.routers = new address[](2);
        r.tokensIn = new address[](2);
        r.tokensOut = new address[](2);
        r.fees = new uint24[](2);

        r.routers[0] = router1;
        r.routers[1] = router2;
        r.tokensIn[0] = baseToken;
        r.tokensIn[1] = midToken;
        r.tokensOut[0] = midToken;
        r.tokensOut[1] = baseToken;
        r.fees[0] = fee1;
        r.fees[1] = fee2;
        r.amountIn = amountIn;
        r.minProfit = minProfit;

        return _executeArb(r);
    }

    function _swap(
        address router,
        address tokenIn,
        address tokenOut,
        uint24 fee,
        uint256 amountIn
    ) internal returns (uint256 out) {
        _approve(tokenIn, router, amountIn);
        out = IV3SwapRouter(router).exactInputSingle(
            IV3SwapRouter.ExactInputSingleParams({
                tokenIn: tokenIn,
                tokenOut: tokenOut,
                fee: fee,
                recipient: address(this),
                deadline: block.timestamp,
                amountIn: amountIn,
                amountOutMinimum: 1, // final balance check is the real guard
                sqrtPriceLimitX96: 0
            })
        );
    }

    function _approve(address token, address spender, uint256 amount) internal {
        (bool ok, bytes memory data) = token.call(
            abi.encodeWithSelector(IERC20.approve.selector, spender, amount)
        );
        // Some tokens (USDT-style) return nothing; accept empty returndata.
        require(ok && (data.length == 0 || abi.decode(data, (bool))), "Sementsul: APPROVE_FAIL");
    }

    // ------------------------------------------------------------- withdraw

    /// @notice Principal can only ever leave to the owner.
    function withdrawToken(address token, uint256 amount) external onlyOwner {
        _safeTransfer(token, owner, amount);
        emit Withdrawn(token, owner, amount);
    }

    function withdrawAll(address token) external onlyOwner {
        uint256 bal = IERC20(token).balanceOf(address(this));
        if (bal > 0) _safeTransfer(token, owner, bal);
        emit Withdrawn(token, owner, bal);
    }

    function _safeTransfer(address token, address to, uint256 amount) internal {
        (bool ok, bytes memory data) = token.call(
            abi.encodeWithSelector(IERC20.transfer.selector, to, amount)
        );
        require(ok && (data.length == 0 || abi.decode(data, (bool))), "Sementsul: TRANSFER_FAIL");
    }

    // ---------------------------------------------------------------- views

    function baseBalance(address token) external view returns (uint256) {
        return IERC20(token).balanceOf(address(this));
    }
}