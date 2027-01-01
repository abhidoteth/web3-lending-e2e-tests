// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {MockUSD} from "./MockUSD.sol";
import {PriceFeed} from "./PriceFeed.sol";

/// Demo only, not audited. Never use this with real money.
///
/// A small lending pool: put in ETH as collateral, borrow mUSD, pay it back, take the ETH out.
/// The four numbers below are the rules the tests check. They are also in the README.
contract LendingPool {
    uint256 public constant BORROW_LIMIT = 75; // you may owe up to 75% of what your ETH is worth
    uint256 public constant LIQUIDATION_LIMIT = 80; // above 80% the loan is unsafe and anyone may close it
    uint256 public constant LIQUIDATION_BONUS = 5; // whoever closes it gets 5% extra ETH
    uint256 public constant YEARLY_INTEREST = 5; // 5% a year, counted every second

    uint256 private constant ONE = 1e18; // 1 ETH in wei. Also a health factor of 1.00.

    struct Loan {
        uint256 collateral; // ETH, in wei
        uint256 debt; // mUSD, in its smallest unit, as it was at `updatedAt`
        uint256 updatedAt; // the last time interest was added to `debt`
    }

    MockUSD public immutable usd;
    PriceFeed public immutable priceFeed;
    mapping(address user => Loan) private loans;

    event Deposited(address indexed user, uint256 amount);
    event Borrowed(address indexed user, uint256 amount);
    event Repaid(address indexed user, uint256 amount);
    event Withdrawn(address indexed user, uint256 amount);
    event Liquidated(address indexed user, address indexed liquidator, uint256 debtPaid, uint256 collateralTaken);

    error ZeroAmount();
    error OverBorrowLimit();
    error NotEnoughCollateral();
    error RepayMoreThanDebt();
    error NoDebt();
    error LoanIsSafe();
    error EthTransferFailed();

    constructor(MockUSD usd_, PriceFeed priceFeed_) {
        usd = usd_;
        priceFeed = priceFeed_;
    }

    // ---- What a user can do. MockUSD reverts when a transfer fails, so its answer needs no extra check. ----

    function deposit() external payable {
        if (msg.value == 0) revert ZeroAmount();
        loans[msg.sender].collateral += msg.value;
        emit Deposited(msg.sender, msg.value);
    }

    function borrow(uint256 amount) external {
        if (amount == 0) revert ZeroAmount();
        Loan storage loan = _addInterest(msg.sender);
        loan.debt += amount;
        if (!_insideBorrowLimit(loan)) revert OverBorrowLimit();
        usd.transfer(msg.sender, amount);
        emit Borrowed(msg.sender, amount);
    }

    function repay(uint256 amount) external {
        if (amount == 0) revert ZeroAmount();
        Loan storage loan = _addInterest(msg.sender);
        if (amount > loan.debt) revert RepayMoreThanDebt();
        loan.debt -= amount;
        usd.transferFrom(msg.sender, address(this), amount);
        emit Repaid(msg.sender, amount);
    }

    /// Pays back everything, with the interest up to this very block. Nothing is left over.
    function repayAll() external {
        Loan storage loan = _addInterest(msg.sender);
        uint256 amount = loan.debt;
        if (amount == 0) revert NoDebt();
        loan.debt = 0;
        usd.transferFrom(msg.sender, address(this), amount);
        emit Repaid(msg.sender, amount);
    }

    function withdraw(uint256 amount) external {
        if (amount == 0) revert ZeroAmount();
        Loan storage loan = _addInterest(msg.sender);
        if (amount > loan.collateral) revert NotEnoughCollateral();
        loan.collateral -= amount;
        if (!_insideBorrowLimit(loan)) revert OverBorrowLimit();
        _sendEth(msg.sender, amount);
        emit Withdrawn(msg.sender, amount);
    }

    /// Closes an unsafe loan of someone else: pay the whole debt, get ETH of the same value plus the bonus.
    function liquidate(address user) external {
        if (healthFactorOf(user) >= ONE) revert LoanIsSafe();
        Loan storage loan = _addInterest(user);
        uint256 debt = loan.debt;
        uint256 taken = (debt * ONE * (100 + LIQUIDATION_BONUS)) / (priceFeed.ethPrice() * 100);
        if (taken > loan.collateral) taken = loan.collateral;
        loan.debt = 0;
        loan.collateral -= taken;
        usd.transferFrom(msg.sender, address(this), debt);
        _sendEth(msg.sender, taken);
        emit Liquidated(user, msg.sender, debt, taken);
    }

    // ---- Reading ----

    function collateralOf(address user) external view returns (uint256) {
        return loans[user].collateral;
    }

    /// The debt with interest up to now. Rounded up, so the pool never loses a fraction.
    function debtOf(address user) public view returns (uint256) {
        Loan storage loan = loans[user];
        uint256 secondsPassed = block.timestamp - loan.updatedAt;
        return loan.debt + _divideUp(loan.debt * YEARLY_INTEREST * secondsPassed, 100 * 365 days);
    }

    /// Below 1.00 the loan can be liquidated. 18 decimals. Without debt it is the biggest number there is.
    function healthFactorOf(address user) public view returns (uint256) {
        uint256 debt = debtOf(user);
        if (debt == 0) return type(uint256).max;
        return (_valueOf(loans[user].collateral) * LIQUIDATION_LIMIT * ONE) / (debt * 100);
    }

    /// How much more this user can borrow right now.
    function maxBorrowOf(address user) external view returns (uint256) {
        uint256 limit = (_valueOf(loans[user].collateral) * BORROW_LIMIT) / 100;
        uint256 debt = debtOf(user);
        uint256 inThePool = usd.balanceOf(address(this));
        if (debt >= limit) return 0;
        return limit - debt < inThePool ? limit - debt : inThePool;
    }

    /// How much ETH this user can take out right now with the debt still inside the borrow limit.
    function maxWithdrawOf(address user) external view returns (uint256) {
        uint256 valueNeeded = _divideUp(debtOf(user) * 100, BORROW_LIMIT);
        uint256 ethNeeded = _divideUp(valueNeeded * ONE, priceFeed.ethPrice());
        uint256 collateral = loans[user].collateral;
        return collateral > ethNeeded ? collateral - ethNeeded : 0;
    }

    // ---- Helpers ----

    function _addInterest(address user) private returns (Loan storage loan) {
        loan = loans[user];
        loan.debt = debtOf(user);
        loan.updatedAt = block.timestamp;
    }

    function _insideBorrowLimit(Loan storage loan) private view returns (bool) {
        return loan.debt * 100 <= _valueOf(loan.collateral) * BORROW_LIMIT;
    }

    /// What this much ETH is worth in dollars, with 6 decimals.
    function _valueOf(uint256 ethAmount) private view returns (uint256) {
        return (ethAmount * priceFeed.ethPrice()) / ONE;
    }

    function _divideUp(uint256 a, uint256 b) private pure returns (uint256) {
        return (a + b - 1) / b;
    }

    function _sendEth(address to, uint256 amount) private {
        (bool sent, ) = to.call{value: amount}("");
        if (!sent) revert EthTransferFailed();
    }
}
