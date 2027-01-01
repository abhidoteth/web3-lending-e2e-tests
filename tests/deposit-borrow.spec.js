const { test, expect } = require('./fixtures');
const { eth, healthFactor, usd } = require('./rules');

test('deposit: the collateral goes up by exactly the amount', async ({ app, chain, pageMatchesChain }) => {
  const before = await chain.position(chain.alice);
  await app.open();

  await app.enter('Deposit', '1.5');
  await expect(app.status).toHaveText('Deposit: done.');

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

  await chain.mineBlock();
  await expect(app.status).toHaveText('Deposit: done.');
  expect((await pageMatchesChain(chain.alice)).collateral, 'collateral after the block').toBe(eth('1'));
});

test('borrow inside the limit: debt, wallet and health factor are right', async ({ app, chain, pageMatchesChain }) => {
  await chain.openLoan(chain.alice, { deposit: '2' });
  const before = await chain.position(chain.alice);
  await app.open();

  await app.enter('Borrow', '1600');
  await expect(app.status).toHaveText('Borrow: done.');

  const after = await pageMatchesChain(chain.alice);
  expect(after.debt, 'debt on the chain').toBe(usd('1600'));
  expect(after.usdInWallet, 'mUSD in the wallet').toBe(before.usdInWallet + usd('1600'));
  expect(after.healthFactor, 'health factor on the chain').toBe(healthFactor(eth('2'), usd('2000'), usd('1600')));
  await expect(app.health).toHaveText('2.00'); // $4,000 x 80% / $1,600
});

test('borrow over the limit: the app refuses, and so does the contract', async ({ app, chain, wallet, pageMatchesChain }) => {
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
});
