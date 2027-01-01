// Turns what the user typed into exact amounts, and exact amounts into text.
// An amount is always a BigInt in the token's smallest unit. JavaScript numbers are not exact enough for money.
import { ethers } from '/vendor/ethers.js';
import { bug } from '/config.js';

export const ETH = { symbol: 'ETH', decimals: 18, shownDecimals: 4 };
export const USD = { symbol: 'mUSD', decimals: 6, shownDecimals: 2 };
export const HEALTH = { decimals: 2, shownDecimals: 2 };
export const SAFE = 100n; // a health factor of 1.00, in hundredths. Below it, the loan can be liquidated.

// '1.5' -> 1500000n for mUSD. Throws an error with a text for the user when the input is not a good amount.
export function parseAmount(text, token) {
  const clean = text.trim();
  if (!/^\d+(\.\d+)?$/.test(clean)) throw new Error('Type an amount, like 1.5.');
  const decimals = clean.split('.')[1]?.length ?? 0;
  if (decimals > token.decimals) throw new Error(`${token.symbol} has ${token.decimals} decimals at most.`);

  // PLANTED BUG: 1.005 * 1000000 is 1004999.9999999999 in JavaScript, so one unit gets lost.
  const amount = bug('lost-unit')
    ? BigInt(Math.floor(Number(clean) * 10 ** token.decimals))
    : ethers.parseUnits(clean, token.decimals);
  if (amount === 0n) throw new Error('The amount must be more than 0.');
  return amount;
}

// 1600000000n -> '1,600.00'. What you have is rounded down ('floor') and what you owe is rounded up ('ceil'),
// so the page never looks better than the chain. Very small amounts are shown in full, never as 0.00.
export function show(amount, token, rounding = 'floor') {
  const smallestShown = 10n ** BigInt(token.decimals - token.shownDecimals);
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: amount > 0n && amount < smallestShown ? token.decimals : token.shownDecimals,
    roundingMode: rounding,
  }).format(ethers.formatUnits(amount, token.decimals));
}

// The health factor has 18 decimals on the chain and 2 on the page. Always rounded down:
// 0.996 becomes 0.99, because 1.00 would look safe.
export function healthInHundredths(healthFactor) {
  const oneHundredth = 10n ** 16n;
  // PLANTED BUG: normal rounding, so 0.996 becomes 1.00.
  if (bug('health-rounded-up')) return (healthFactor + oneHundredth / 2n) / oneHundredth;
  return healthFactor / oneHundredth;
}
