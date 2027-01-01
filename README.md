# web3-lending-e2e-tests

[![Tests](https://github.com/abhidoteth/web3-lending-e2e-tests/actions/workflows/tests.yml/badge.svg)](https://github.com/abhidoteth/web3-lending-e2e-tests/actions/workflows/tests.yml)

Playwright tests for a small DeFi lending app. Every money result is checked twice: on the page, and on the chain.

![The demo app with an open loan. On the right, the demo wallet asks to sign a repayment of 400 mUSD.](docs/demo.png)

**What it shows**

- 25 browser tests: connect, deposit, borrow, repay, withdraw, interest, a price drop, liquidation, wrong network, rejected signatures
- In 21 of them, the test reads the loan from the chain with its own client, and the page must show the same numbers. The other 4 have no money result
- 8 planted bugs, switched on one at a time. Each one makes exactly one test fail, the one that is meant to catch it, and `npm run test:planted` checks that
- Cases you don't meet in a normal web app: a transaction that is in a block but failed, 6 and 18 decimals, interest that grows while the wallet is open
- No MetaMask, no testnet and no private keys: a local chain and a small fake wallet, all on your computer
- GitHub Actions on every push to main, every pull request and once a day, with the HTML report uploaded

**Stack:** JavaScript, Node 22.13+, Playwright Test, Hardhat (local chain), ethers, Solidity, GitHub Actions

## Quick start

```bash
npm ci
npx playwright install chromium   # the test browser, needed once
npm test                          # the first run also downloads the Solidity compiler
npm run report                    # HTML report with the steps of each test
npm run test:planted              # do the tests still catch all 8 planted bugs? About 3 minutes
```

Sample output, shortened:

```text
Running 25 tests using 2 workers

  ✓  12 tests/repay-withdraw.spec.js › partial repay: the debt goes down by exactly the amount, and nothing extra was allowed (1.5s)
  ✓  13 tests/repay-withdraw.spec.js › repay all while interest is growing: the debt is exactly zero (1.8s)
  ✓  19 tests/risk.spec.js › price drop: a health factor of 0.996 shows as 0.99 with a warning, never as 1.00 (1.4s)
  ✓  21 tests/risk.spec.js › mined but reverted: shown as failed, never as done (1.4s)
  ...
  25 passed (23.4s)
```

Or click through the app yourself, with a demo wallet on the page:

```bash
npm run demo                          # then open http://127.0.0.1:3200
npm run demo -- repay-wrong-network   # the same app with one planted bug
```

`npm ci` reports 5 high severity warnings (January 2027). They come from `ws` and `zod`, two packages inside ethers and Hardhat, and both are about crashing or overloading a server. Here the chain and the app only listen on your own computer.

## Folder map

```text
app/                 the lending page: plain HTML, CSS and JavaScript, no build step
chain/               Hardhat project with 3 small contracts: LendingPool, MockUSD, PriceFeed
wallet/              the fake wallet, and the panel with Approve and Reject for the demo
tests/               the specs, plus
                     fixtures.js      page, wallet, chain, and the page = chain check
                     chain-client.js  the test's own line to the chain
                     rules.js         the rules below, written for the tests
scripts/             local-chain.js, serve-app.js, demo.js
                     test-planted.js  do the tests still catch every planted bug?
planted-bugs.js      the 8 bugs, and the test that must catch each one
.github/workflows/   tests.yml: full suite + planted-bug check
```

All data is fake: play money, a local chain, no outside services.

## How a result is checked

```text
              Playwright test
               |           |
 clicks, reads |           | asks the chain itself
               v           |
     app/  the page        |
               |           |
 asks to sign  v           |
     wallet/  fake wallet  |
               |           |
               v           v
     local chain: LendingPool, MockUSD, PriceFeed
```

One of the tests, from `tests/repay-withdraw.spec.js`:

```js
  await chain.openLoan(chain.alice, { deposit: '2', borrow: '1900' });
  const before = await chain.position(chain.alice);
  await app.open();

  // Repay through the page, like a user.
  await app.enter('Repay', '400');
  await expect(app.status).toHaveText('Repay: done.');

  // First check: the page shows what the chain says. Second check: the chain says what the rules say.
  const after = await pageMatchesChain(chain.alice);
  const owed = withInterest(before.debt, after.time - before.time); // a few seconds of interest
  expect(after.debt, 'debt on the chain').toBe(owed - usd('400'));
```

In the HTML report, each comparison is one line with the real numbers:

```text
page = chain at block 9: 2.00 ETH, 1,500.01 mUSD, health factor 2.13
```

## The rules

The expected results in the tests come from this table, not from the app or the contract. The formulas are in `tests/rules.js`. The 75% borrow limit is worked out in comments in the tests.

| Rule | What it says |
|---|---|
| Borrow limit | You can owe up to 75% of what your ETH is worth |
| Health factor | 80% of what your ETH is worth, divided by your debt. Below 1.00 the loan is not safe |
| Liquidation | Anyone can close a loan that is not safe. They pay the whole debt and get ETH of the same value plus 5% |
| Interest | 5% a year, counted every second, rounded up |
| Decimals | ETH has 18, mUSD has 6. An amount arrives on the chain exactly as typed, or it is refused |
| Numbers on the page | What you have is rounded down, what you owe is rounded up. So the page never looks better than the chain |

## Tests

| Spec | Tests | What it covers |
|---|---|---|
| wallet.spec.js | 4 | connect, connect rejected, account switched (also halfway through a repayment), disconnect, page reload |
| network.spec.js | 3 | wrong network on load, network switched in the middle of a session (also halfway through a repayment), a network the wallet doesn't know (error 4902) |
| deposit-borrow.spec.js | 4 | deposit, the steps of a transaction, borrow inside the limit, borrow over the limit |
| repay-withdraw.spec.js | 6 | partial repay, repay all, approval rejected, repay rejected, withdraw, a withdraw that would make the loan unsafe |
| risk.spec.js | 4 | a year of interest, price drop, liquidation, a transaction that is in a block but failed |
| decimals.spec.js | 4 | 1.005 arrives exactly, the smallest amounts, too many decimals, zero, negative and text |

Over a limit, the test checks two refusals: the app's, and the contract's when it is called directly without the app.

Each worker has its own local chain. Each test starts with a snapshot of it and puts it back afterwards, so the tests can run in parallel and in any order.

## Planted bugs

| Bug | What the user sees | Caught by |
|---|---|---|
| **Repay on the wrong network**<br>`repay-wrong-network` | Repay stays clickable after the wallet switches network, and the transaction fails after you sign it. | network switched in the middle of a session: Repay is greyed out and the app asks to switch back |
| **Approval with wrong decimals**<br>`approve-wrong-decimals` | You repay 400 mUSD, but the wallet is asked to allow a trillion times more. | partial repay: the debt goes down by exactly the amount, and nothing extra was allowed |
| **Health factor rounded up**<br>`health-rounded-up` | A health factor of 0.996 shows as 1.00, so an unsafe loan looks safe. | price drop: a health factor of 0.996 shows as 0.99 with a warning, never as 1.00 |
| **Stuck after a rejected signature**<br>`stuck-after-reject` | After you reject a request in the wallet, the buttons stay grey until you reload the page. | repay rejected in the wallet: the button works again on the next try |
| **Repay all leaves dust**<br>`repay-all-dust` | "Repay all" says done, but a few units of interest are still owed and the loan stays open. | repay all while interest is growing: the debt is exactly zero |
| **Failed transaction shown as done**<br>`reverted-shown-done` | The page says "done" for a transaction that failed on the chain. Nothing was borrowed. | mined but reverted: shown as failed, never as done |
| **Old account stays on screen**<br>`stale-account` | You switch to another account in the wallet, but the page still shows the loan of the first one. | account switched in the wallet: the page shows the new account and its own numbers |
| **Amount loses one unit**<br>`lost-unit` | You borrow 1.005 mUSD and get 1.004999. The page looks right, only the chain shows it. | decimals: borrowing 1.005 mUSD gives exactly 1.005000, not 1.004999 |

Each bug is a small change in `app/`, marked with `PLANTED BUG`. `npm run test:planted` runs the whole suite once per bug:

```text
caught      health-rounded-up
            by "price drop: a health factor of 0.996 shows as 0.99 with a warning, never as 1.00"
            Expected: "0.99"   Received: "1.00"
            all 24 other tests passed

caught      lost-unit
            by "decimals: borrowing 1.005 mUSD gives exactly 1.005000, not 1.004999"
            Expected: 1005000n   Received: 1004999n
            all 24 other tests passed
...
8 of 8 planted bugs caught by the right test.
```

It exits with code 1 if a bug slips through, if any other test fails, or if the app doesn't start.

To see the failing test and its trace yourself:

```bash
BUG=health-rounded-up npm test                                     # macOS, Linux, Git Bash
$env:BUG='health-rounded-up'; npm test; Remove-Item Env:BUG        # Windows PowerShell
```

## Why it is built this way

- **Two lines to the chain.** If the test asked the app for the numbers, it would only prove that the app agrees with itself.
- **A fake wallet.** It follows the same standard as real browser wallets (EIP-1193), and a test can tell it exactly what to do: reject the next request, wait, switch the network.
- **A local chain.** Blocks, time and the ETH price are under control, so "one year later" takes no time and gives the same result on every run.
- **Exact amounts.** Money is always a whole number of the smallest unit. In JavaScript `1.005 * 1000000` is 1004999.9999999999, and the planted bug `lost-unit` shows what that does to a loan.
- **Planted bugs.** A green suite only says that nothing failed. The planted bugs show that something fails when it should.

## How good are the tests?

The 8 planted bugs were written together with the tests, so catching them is not enough. On 1 January 2027 a second AI agent, which had never seen this repo, reviewed it and injected 53 bugs of its own into the app and the contracts.

- The first version of the tests caught 23 of them. The tests now catch 49.
- Of the 4 that still get through, 3 are timing problems on a slow connection. The other one does no harm, because the contract refuses it anyway.
- The review also found a real bug in the app. Repay is two transactions, and the app did not look at the wallet again before the second one. If you switched to another account at that moment, that account could pay, and the page still said "done". It is fixed, and two tests check it.

## What it does not cover

- No real wallet extension. MetaMask's own windows and bugs are not tested.
- No public testnet: no slow nodes, no changing network fees, no blocks that disappear again (reorgs).
- Not a contract audit. The contracts are small demos, and the tests only check what the app needs from them.
- Little about slow connections: only one test slows the chain down.
- One browser (Chromium) and one screen size.

## How it was built

An AI coding agent wrote the code, the tests, the scripts and this README. The expected results come from the rules above, not from what the app does, and every planted bug is checked to fail the right test. I decide what gets published here.

I'm Abhi Mishra, a QA automation engineer open to remote roles. More of my work: [abhii.pages.dev](https://abhii.pages.dev)
