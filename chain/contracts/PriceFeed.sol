// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// Demo only, not audited. Never use this with real money.
///
/// The price of 1 ETH in dollars, with 6 decimals: 2000000000 means $2,000.00.
/// Anyone can change it, so a test can make the price drop.
contract PriceFeed {
    uint256 public ethPrice;

    event PriceChanged(uint256 price);

    error ZeroPrice();

    constructor(uint256 price) {
        setPrice(price);
    }

    function setPrice(uint256 price) public {
        if (price == 0) revert ZeroPrice();
        ethPrice = price;
        emit PriceChanged(price);
    }
}
