// Connecting, switching accounts and coming back to the page.
const { test, expect } = require('./fixtures');
const { DAY, showAddress } = require('./rules');

test('connect: the page shows the account and its loan, same as the chain', async ({ app, chain, pageMatchesChain }) => {
  await chain.openLoan(chain.alice, { deposit: '2', borrow: '1500' });
  await app.open({ connected: false });
  await expect(app.debt).toHaveText('-'); // no account, no numbers
  for (const button of app.actionButtons) await expect(button).toBeDisabled();

  await app.button('Connect wallet').click();

  await expect(app.status).toHaveText('Wallet connected.');
  await expect(app.account).toHaveText(showAddress(chain.alice));
  await pageMatchesChain(chain.alice);
});

test('connect rejected in the wallet: the page says so, and Connect works on the next try', async ({ app, wallet }) => {
  await app.open({ connected: false });

  await wallet.rejectNext();
  await app.button('Connect wallet').click();
  await expect(app.status).toHaveText('Connect: you rejected it in your wallet.');

  await app.button('Connect wallet').click();
  await expect(app.status).toHaveText('Wallet connected.');
});

test('account switched in the wallet: the page shows the new account and its own numbers', async ({
  app,
  chain,
  wallet,
  pageMatchesChain,
}) => {
  await chain.openLoan(chain.alice, { deposit: '2', borrow: '1500' });
  await chain.openLoan(chain.bob, { deposit: '1', borrow: '750' });
  await app.open();
  await pageMatchesChain(chain.alice);

  await wallet.switchAccount(chain.bob);

  await expect(app.account).toHaveText(showAddress(chain.bob));
  await pageMatchesChain(chain.bob);
});

test('reload: the wallet stays connected and every number still matches the chain', async ({
  app,
  chain,
  wallet,
  page,
  pageMatchesChain,
}) => {
  await chain.openLoan(chain.alice, { deposit: '2', borrow: '1500' });
  await chain.passTime(30 * DAY); // so the debt is not a round number
  await app.open();
  await pageMatchesChain(chain.alice);

  await page.reload();

  await pageMatchesChain(chain.alice);
  expect(await wallet.requests('eth_requestAccounts'), 'times the user was asked to connect').toHaveLength(0);
});
