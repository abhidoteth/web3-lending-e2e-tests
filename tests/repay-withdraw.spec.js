const { test, expect } = require('./fixtures');
const { HOUR, eth, usd, withInterest } = require('./rules');

test('partial repay: the debt goes down by exactly the amount, and nothing extra was allowed', async ({
  app,
  chain,
  pageMatchesChain,
}) => {
  // Open the loan straight on the chain. It is faster than clicking, and other tests click through that part.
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
  expect(after.usdInWallet, 'mUSD left in the wallet').toBe(before.usdInWallet - usd('400'));
  // The user said yes to 400 mUSD. If the pool may still take more, the app asked for too much.
  expect(after.stillAllowed, 'mUSD the pool may still take').toBe(0n);
});

test('repay all while interest is growing: the debt is exactly zero', async ({ app, chain, wallet, pageMatchesChain }) => {
  await chain.openLoan(chain.alice, { deposit: '2', borrow: '1500' });
  const before = await chain.position(chain.alice);
  await app.open();

  // The user opens the wallet, and only says yes an hour later. By then the debt is higher than the page said.
  await wallet.holdNext();
  await app.button('Repay all').click();
  await expect(app.status).toContainText('check your wallet.');
  await chain.passTime(HOUR);
  await wallet.approve();
  await expect(app.status).toHaveText('Repay all: done.');

  const after = await pageMatchesChain(chain.alice);
  expect(after.debt, 'debt on the chain').toBe(0n);
  const owed = withInterest(before.debt, after.time - before.time);
  expect(after.usdInWallet, 'mUSD left in the wallet').toBe(before.usdInWallet - owed);
});

test('approval rejected in the wallet: nothing is repaid', async ({ app, chain, wallet, pageMatchesChain }) => {
  await chain.openLoan(chain.alice, { deposit: '2', borrow: '1500' });
  const before = await chain.position(chain.alice);
  await app.open();

  await wallet.rejectNext(); // the first question is: may the pool take 400 mUSD?
  await app.enter('Repay', '400');

  await expect(app.status).toHaveText('Repay: you rejected it in your wallet. Your position has not changed.');
  // Every number is the same, and so is the block: no transaction was sent at all.
  expect(await pageMatchesChain(chain.alice), 'nothing changed').toEqual(before);
});

test('repay rejected in the wallet: the button works again on the next try', async ({ app, chain, wallet, pageMatchesChain }) => {
  await chain.openLoan(chain.alice, { deposit: '2', borrow: '1900' });
  await chain.send(chain.alice, chain.usd, 'approve', chain.pool.target, usd('400')); // allowed earlier, so Repay is the only question
  const before = await chain.position(chain.alice);
  await app.open();

  await wallet.rejectNext();
  await app.enter('Repay', '400');
  await expect(app.status).toHaveText('Repay: you rejected it in your wallet. Your position has not changed.');
  expect(await pageMatchesChain(chain.alice), 'nothing changed').toEqual(before);

  await expect(app.button('Repay')).toBeEnabled();
  await app.button('Repay').click(); // the amount is still there
  await expect(app.status).toHaveText('Repay: done.');
  const after = await pageMatchesChain(chain.alice);
  expect(after.usdInWallet, 'mUSD left in the wallet').toBe(before.usdInWallet - usd('400'));
});

test('withdraw inside the limit: the ETH is back in the wallet', async ({ app, chain, pageMatchesChain }) => {
  await chain.openLoan(chain.alice, { deposit: '2', borrow: '1400' });
  const before = await chain.position(chain.alice);
  await app.open();

  await app.enter('Withdraw', '0.5');
  await expect(app.status).toHaveText('Withdraw: done.');

  const after = await pageMatchesChain(chain.alice);
  expect(after.collateral, 'collateral on the chain').toBe(eth('1.5'));
  expect(after.ethInWallet, 'ETH in the wallet').toBe(before.ethInWallet + eth('0.5') - (await chain.lastFee()));
});

test('withdraw that would make the loan unsafe: the app refuses, and so does the contract', async ({
  app,
  chain,
  wallet,
  pageMatchesChain,
}) => {
  // With 1 ETH left, the limit would be 75% of $2,000. That is 1,500 mUSD, and the debt is 1,600.
  await chain.openLoan(chain.alice, { deposit: '2', borrow: '1600' });
  const before = await chain.position(chain.alice);
  await app.open();

  await app.enter('Withdraw', '1');
  await expect(app.amount('Withdraw')).toHaveAccessibleDescription('Too much. You can withdraw up to 0.9333 ETH.');
  expect(await wallet.requests('eth_sendTransaction'), 'transactions the wallet was asked to sign').toHaveLength(0);

  expect(await chain.refusal(chain.alice, 'withdraw', eth('1'))).toBe('OverBorrowLimit');
  expect(await pageMatchesChain(chain.alice), 'nothing changed').toEqual(before);
});
