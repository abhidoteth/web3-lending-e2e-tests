// ETH has 18 decimals and mUSD has 6. Amounts must arrive on the chain exactly as typed.
const { test, expect } = require('./fixtures');

test('decimals: borrowing 1.005 mUSD gives exactly 1.005000, not 1.004999', async ({ app, chain, pageMatchesChain }) => {
  await chain.openLoan(chain.alice, { deposit: '0.01' });
  const before = await chain.position(chain.alice);
  await app.open();

  await app.enter('Borrow', '1.005');
  await expect(app.status).toHaveText('Borrow: done.');

  const after = await pageMatchesChain(chain.alice);
  await expect(app.debt).toHaveText('1.01 mUSD'); // rounded up, so the page alone can't show a missing unit
  expect(after.debt, 'debt on the chain').toBe(1005000n);
  expect(after.usdInWallet - before.usdInWallet, 'mUSD received').toBe(1005000n);
});

test('smallest amounts: 1 wei of ETH and 0.000001 mUSD arrive exactly and are shown in full', async ({
  app,
  chain,
  pageMatchesChain,
}) => {
  await app.open();

  await app.enter('Deposit', '0.000000000000000001');
  await expect(app.status).toHaveText('Deposit: done.');
  const withOneWei = await pageMatchesChain(chain.alice);
  expect(withOneWei.collateral, 'collateral on the chain').toBe(1n);
  await expect(app.collateral).toHaveText('0.000000000000000001 ETH');

  // 1 wei is not enough to borrow anything, so add 1 ETH and wait until the page has seen it.
  await chain.openLoan(chain.alice, { deposit: '1' });
  await pageMatchesChain(chain.alice);
  await app.enter('Borrow', '0.000001');
  await expect(app.status).toHaveText('Borrow: done.');
  const withOneUnit = await pageMatchesChain(chain.alice);
  expect(withOneUnit.debt, 'debt on the chain').toBe(1n);
  await expect(app.debt).toHaveText('0.000001 mUSD');
});

test('too many decimals are refused: 7 for mUSD, 19 for ETH', async ({ app, chain, wallet, pageMatchesChain }) => {
  await chain.openLoan(chain.alice, { deposit: '1' });
  const before = await chain.position(chain.alice);
  await app.open();

  await app.enter('Borrow', '0.0000001');
  await expect(app.amount('Borrow')).toHaveAccessibleDescription('mUSD has 6 decimals at most.');
  await app.enter('Deposit', '0.0000000000000000001');
  await expect(app.amount('Deposit')).toHaveAccessibleDescription('ETH has 18 decimals at most.');

  expect(await wallet.requests('eth_sendTransaction'), 'transactions the wallet was asked to sign').toHaveLength(0);
  expect(await pageMatchesChain(chain.alice), 'nothing changed').toEqual(before);
});

test('zero, negative and text amounts are refused, and the wallet is never asked', async ({ app, wallet }) => {
  await app.open();
  const cases = {
    0: 'The amount must be more than 0.',
    '0.00': 'The amount must be more than 0.',
    '': 'Type an amount, like 1.5.',
    '-5': 'Type an amount, like 1.5.',
    '1,5': 'Type an amount, like 1.5.',
    '1e3': 'Type an amount, like 1.5.',
    all: 'Type an amount, like 1.5.',
  };
  for (const [text, message] of Object.entries(cases)) {
    await test.step(`"${text}"`, async () => {
      await app.enter('Deposit', text);
      await expect(app.amount('Deposit')).toHaveAccessibleDescription(message);
    });
  }
  expect(await wallet.requests('eth_sendTransaction'), 'transactions the wallet was asked to sign').toHaveLength(0);
});
