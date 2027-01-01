const { test, expect } = require('./fixtures');
const { YEAR, eth, healthFactor, usd, withInterest } = require('./rules');

test('deposit: the collateral goes up by exactly the amount', async ({ app, chain, page, pageMatchesChain }) => {
  const before = await chain.position(chain.alice);
  // The page looks for new blocks every 500 ms. Switched off here: the app itself must read the new numbers after "done".
  await page.addInitScript(() => (window.setInterval = () => 0));
  await app.open();
  await expect(app.amount('Deposit')).toHaveAccessibleDescription('You can deposit up to 9,999.99 ETH.'); // 0.01 stays for network fees

  await app.enter('Deposit', '1.5');
  await expect(app.status).toHaveText('Deposit: done.');
  await expect(app.amount('Deposit')).toHaveValue(''); // empty again, so a second click can't send it twice
  await expect(app.button('Repay all')).toBeDisabled(); // no debt

  const after = await pageMatchesChain(chain.alice);
  expect(after.collateral, 'collateral on the chain').toBe(eth('1.5'));
  expect(after.ethInWallet, 'ETH left in the wallet').toBe(before.ethInWallet - eth('1.5') - (await chain.lastFee()));
});

test('deposit, step by step: check your wallet, then sent, then done', async ({ app, chain, wallet, pageMatchesChain }) => {
  await app.open();
  await chain.pauseMining();

  await wallet.holdNext();
  await app.enter('Deposit', '1');
  await expect(app.status).toHaveText('Deposit: check your wallet.');
  for (const button of app.actionButtons) await expect(button).toBeDisabled(); // a second click must not send it twice

  await wallet.approve();
  await expect(app.status).toHaveText('Deposit: sent, waiting for the block.');
  expect((await pageMatchesChain(chain.alice)).collateral, 'collateral before the block').toBe(0n);
  await expect(app.status).toHaveText('Deposit: sent, waiting for the block.'); // still waiting, not done

  await chain.mineBlock();
  await expect(app.status).toHaveText('Deposit: done.');
  expect((await pageMatchesChain(chain.alice)).collateral, 'collateral after the block').toBe(eth('1'));
});

test('borrow inside the limit: debt, wallet and health factor are right', async ({ app, chain, pageMatchesChain }) => {
  await chain.openLoan(chain.alice, { deposit: '2', borrow: '1000' });
  const before = await chain.position(chain.alice);
  await chain.passTime(YEAR); // the 1,000 are now 1,050, and borrowing more must not lose the 50
  await app.open();

  await app.enter('Borrow', '500');
  await expect(app.status).toHaveText('Borrow: done.');

  const after = await pageMatchesChain(chain.alice);
  const debt = withInterest(before.debt, after.time - before.time) + usd('500');
  expect(after.debt, 'debt on the chain').toBe(debt);
  expect(after.usdInWallet, 'mUSD in the wallet').toBe(before.usdInWallet + usd('500'));
  expect(after.healthFactor, 'health factor on the chain').toBe(healthFactor(eth('2'), usd('2000'), debt));
  await expect(app.health).toHaveText('2.06'); // $4,000 x 80% / $1,550

  await chain.openLoan(chain.alice, { deposit: '900' }); // worth more than the whole pool, so now the pool is the limit
  await expect(app.amount('Borrow')).toHaveAccessibleDescription('You can borrow up to 998,500.00 mUSD.');
});

test('borrow over the limit: the app refuses, and so does the contract', async ({ app, chain, page, wallet, pageMatchesChain }) => {
  await page.addInitScript(() => (window.setInterval = () => 0)); // no look for new blocks, so the page can have old numbers
  // 2 ETH at $2,000 is $4,000, and 75% of that is 3,000 mUSD.
  await chain.openLoan(chain.alice, { deposit: '2' });
  const before = await chain.position(chain.alice);
  await app.open();

  await test.step('the app refuses one unit too much, and the wallet is never asked', async () => {
    await app.enter('Borrow', '3000.000001');
    await expect(app.amount('Borrow')).toHaveAccessibleDescription('Too much. You can borrow up to 3,000.00 mUSD.');
    expect(await wallet.requests('eth_sendTransaction')).toHaveLength(0);
  });

  await test.step('the contract refuses it too, without the app in between', async () => {
    expect(await chain.refusal(chain.alice, 'borrow', usd('3000.000001'))).toBe('OverBorrowLimit');
    expect(await chain.refusal(chain.alice, 'borrow', usd('3000'))).toBe('not refused');
  });

  expect(await pageMatchesChain(chain.alice), 'nothing changed').toEqual(before);
  await expect(app.status).toHaveText('No transaction yet.');

  await test.step('the price drops and the page has not seen it: the chain refuses before the wallet is asked', async () => {
    await chain.setPrice('1000');
    await app.enter('Borrow', '2900');
    await expect(app.status).toHaveText('Borrow: failed. The loan would be over the borrow limit.');
    expect(await wallet.requests('eth_sendTransaction')).toHaveLength(0);
    await chain.setPrice('2000');
  });

  await test.step('exactly the limit is fine', async () => {
    await app.enter('Borrow', '3000');
    await expect(app.status).toHaveText('Borrow: done.');
  });
});
