// The rules from the README, written down a second time for the tests.
// Nothing here comes from the app or the contract, and that is on purpose: a test that takes its
// expected result from the app only proves that the app agrees with itself.
const { ethers } = require('ethers');

// Typed text to exact amounts. ETH has 18 decimals, mUSD has 6.
const eth = (text) => ethers.parseUnits(text, 18); // '2' -> 2000000000000000000n
const usd = (text) => ethers.parseUnits(text, 6); // '2' -> 2000000n

const HOUR = 60 * 60;
const DAY = 24 * HOUR;
const YEAR = 365 * DAY;

const divideUp = (a, b) => (a % b === 0n ? a / b : a / b + 1n);

// Interest: 5% a year, counted every second, rounded up.
const withInterest = (debt, seconds) => debt + divideUp(debt * 5n * BigInt(seconds), 100n * BigInt(YEAR));

// Health factor: 80% of what the ETH is worth, divided by the debt. 18 decimals.
const healthFactor = (collateral, price, debt) => (((collateral * price) / eth('1')) * 80n * eth('1')) / (debt * 100n);

// Liquidation: the liquidator gets ETH worth the debt, plus 5%.
const ethForLiquidator = (debt, price) => (debt * 105n * eth('1')) / (price * 100n);

// How the page must show an amount. What you have is rounded down and what you owe is rounded up.
// Amounts too small for that are shown in full.
function shown(units, decimals, places, { roundUp = false } = {}) {
  const step = 10n ** BigInt(decimals - places);
  if (units > 0n && units < step) return ethers.formatUnits(units, decimals);
  const digits = String(roundUp ? divideUp(units, step) : units / step).padStart(places + 1, '0');
  const whole = digits.slice(0, -places).replace(/\B(?=(\d{3})+$)/g, ','); // 1234567 -> 1,234,567
  const fraction = digits.slice(-places).replace(/0+$/, '').padEnd(2, '0');
  return `${whole}.${fraction}`;
}
const showCollateral = (wei) => `${shown(wei, 18, 4)} ETH`;
const showDebt = (units) => `${shown(units, 6, 2, { roundUp: true })} mUSD`;
const showPrice = (units) => `$${shown(units, 6, 2)}`;
const showHealth = (factor, debt) => (debt === 0n ? 'No debt' : shown(factor, 18, 2));
const showAddress = (address) => ethers.getAddress(address).replace(/^(.{6}).*(.{4})$/, '$1...$2');

module.exports = {
  eth,
  usd,
  HOUR,
  DAY,
  YEAR,
  withInterest,
  healthFactor,
  ethForLiquidator,
  showCollateral,
  showDebt,
  showPrice,
  showHealth,
  showAddress,
};
