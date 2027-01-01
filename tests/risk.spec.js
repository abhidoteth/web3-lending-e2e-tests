// Things that go wrong without the user doing anything: interest, a price drop, a liquidation, a failed transaction.
const { test, expect } = require('./fixtures');
const { YEAR, eth, ethForLiquidator, healthFactor, usd, withInterest } = require('./rules');

test('interest: after one year the debt is 5% higher', async ({ app, chain, pageMatchesChain }) => {
  await chain.openLoan(chain.alice, { deposit: '1', borrow: '1000' });
  await chain.passTime(YEAR);
  await app.open();

  const { debt } = await pageMatchesChain(chain.alice);
  expect(debt, 'debt on the chain').toBe(usd('1050'));
  await expect(app.debt).toHaveText('1,050.00 mUSD');
});

test('price drop: a health factor of 0.996 shows as 0.99 with a warning, never as 1.00', async ({ app, chain, pageMatchesChain }) => {
  await chain.openLoan(chain.alice, { deposit: '1', borrow: '1000' });
  await app.open();
  await expect(app.health).toHaveText('1.60'); // $2,000 x 80% / $1,000
  await expect(app.warning('Your loan is not safe')).toBeHidden();

  await chain.setPrice('1251'); // 1.0008: just safe, so no warning yet
  await pageMatchesChain(chain.alice);
  await expect(app.health).toHaveText('1.00');
  await expect(app.warning('Your loan is not safe')).toBeHidden();

  await chain.setPrice('1245'); // $1,245 x 80% / $1,000 = 0.996

  const { healthFactor: onChain, debt } = await pageMatchesChain(chain.alice);
  expect(onChain, 'health factor on the chain').toBe(healthFactor(eth('1'), usd('1245'), debt));
  await expect(app.health).toHaveText('0.99');
  await expect(app.warning('Your loan is not safe')).toBeVisible();
});

test('liquidation by another account: the page shows what was taken, same as the chain', async ({ app, chain, pageMatchesChain }) => {
  await chain.openLoan(chain.bob, { deposit: '1', borrow: '1500' });
  await chain.openLoan(chain.alice, { deposit: '1', borrow: '1000' });
  const before = await chain.position(chain.alice);
  await app.open();
  await chain.setPrice('1301'); // health factor 1.04
  expect(await chain.refusal(chain.liquidator, 'liquidate', chain.alice), 'while the loan is safe').toBe('LoanIsSafe');

  await chain.setPrice('1200'); // health factor 0.96
  await chain.liquidate(chain.alice);

  const after = await pageMatchesChain(chain.alice);
  const debtPaid = withInterest(before.debt, after.time - before.time);
  expect(after.debt, 'debt on the chain').toBe(0n);
  expect(after.collateral, 'collateral left on the chain').toBe(eth('1') - ethForLiquidator(debtPaid, usd('1200')));
  const notice = app.warning('Your loan was liquidated');
  const whatSheLost = 'Someone paid your debt of 1,000.01 mUSD and took 0.8751 ETH of your collateral.'; // $1,000 / $1,200 + 5%, rounded up
  await expect(notice).toContainText(whatSheLost);

  await test.step("the liquidation of Bob's loan changes nothing for her", async () => {
    await chain.liquidate(chain.bob); // he owes more than his ETH is worth
    expect((await chain.position(chain.bob)).collateral, 'all of it, but not more').toBe(0n);
    await pageMatchesChain(chain.alice);
    await expect(notice).toContainText(whatSheLost);
  });

  await test.step('with a new loan, the notice is gone', async () => {
    await chain.openLoan(chain.alice, { deposit: '1', borrow: '100' });
    await expect(notice).toBeHidden();
  });
});

test('mined but reverted: shown as failed, never as done', async ({ app, chain, pageMatchesChain }) => {
  await chain.openLoan(chain.alice, { deposit: '2' });
  await app.open();

  // The loan is fine when the user signs it. Then the price drops in the same block, just before it.
  await chain.pauseMining();
  await app.enter('Borrow', '2900');
  await expect(app.status).toHaveText('Borrow: sent, waiting for the block.');
  await chain.setPrice('1000');
  await chain.mineBlock();

  await expect(app.status).toHaveText('Borrow: failed. The loan would be over the borrow limit.');
  const { debt } = await pageMatchesChain(chain.alice);
  expect(debt, 'debt on the chain').toBe(0n);
  await expect(app.button('Borrow')).toBeEnabled(); // the user can try again
});
