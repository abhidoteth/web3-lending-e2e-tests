// Shared test helpers. Specs import { test, expect } from here instead of from '@playwright/test'.
const fs = require('node:fs');
const path = require('node:path');
const base = require('@playwright/test');
const { startLocalChain } = require('../scripts/local-chain');
const { serveApp } = require('../scripts/serve-app');
const { ChainClient } = require('./chain-client');
const { showCollateral, showDebt, showHealth, showPrice } = require('./rules');

const { expect } = base;
const WALLET_SCRIPT = fs.readFileSync(path.join(__dirname, '..', 'wallet', 'test-wallet.js'), 'utf8');

const test = base.test.extend({
  // Once per worker: two local chains and a copy of the app. BUG=<name> switches on one planted bug.
  world: [
    async ({}, use) => {
      const localChain = await startLocalChain();
      const app = await serveApp({ network: localChain.network, contracts: localChain.contracts, bug: process.env.BUG });
      await use({ ...localChain, url: app.url });
      await app.stop();
      await localChain.stop();
    },
    { scope: 'worker' },
  ],

  // The test's own line to the chain. After each test the chain goes back to how it was before.
  chain: async ({ world }, use) => {
    const chain = new ChainClient(world);
    const snapshot = await chain.snapshot();
    await use(chain);
    await chain.restore(snapshot);
    chain.close();
  },

  // The page. app.open() loads it with the fake wallet inside, already connected unless the test says otherwise.
  app: async ({ chain, world, page }, use) => {
    const crashes = [];
    page.on('pageerror', (error) => crashes.push(error.message));

    const button = (name) => page.getByRole('button', { name, exact: true });
    const amount = (action) => page.getByLabel(`${action} amount`);
    await use({
      async open({ network = world.network, knownChains, connected = true } = {}) {
        const config = {
          networks: [world.network, world.otherNetwork],
          accounts: [chain.alice, chain.bob],
          chainId: network.chainId,
          knownChains,
          connected,
        };
        await page.addInitScript({ content: `window.testWalletConfig = ${JSON.stringify(config)};\n${WALLET_SCRIPT}` });
        await page.goto(world.url);
      },
      // Types an amount and presses the button of the same form: enter('Repay', '400')
      async enter(action, text) {
        await amount(action).fill(text);
        await button(action).click();
      },
      button,
      amount,
      actionButtons: ['Deposit', 'Borrow', 'Repay', 'Repay all', 'Withdraw'].map(button),
      status: page.getByRole('status'),
      account: page.getByText(/^0x\w{4}\.\.\.\w{4}$/), // the short address, like 0x7099...79C8
      collateral: page.getByLabel('Collateral', { exact: true }),
      debt: page.getByLabel('Debt', { exact: true }),
      health: page.getByLabel('Health factor', { exact: true }),
      price: page.getByLabel('ETH price', { exact: true }),
      warning: (text) => page.getByRole('alert').filter({ hasText: text }),
    });

    expect(crashes, 'JavaScript errors on the page').toEqual([]);
  },

  // The fake wallet in the page. By default it says yes to everything, like a user who presses Confirm.
  wallet: async ({ page }, use) => {
    const call = (method, ...args) => page.evaluate(([name, params]) => void window.testWallet[name](...params), [method, args]);
    await use({
      rejectNext: () => call('rejectNext'),
      // The next request stays open until the test calls approve().
      holdNext: () => call('holdNext'),
      approve: async () => {
        await page.waitForFunction(() => window.testWallet.pending());
        await call('approve');
      },
      switchNetwork: ({ chainId }) => call('switchNetwork', chainId),
      switchAccount: (account) => call('switchAccount', account),
      disconnect: () => call('disconnect'),
      // Everything the app asked the wallet for with this method.
      requests: (method) =>
        page.evaluate((name) => window.testWallet.state.requests.filter((request) => request.method === name), method),
    });
  },

  // The double check: reads the account from the chain with the test's own client,
  // then expects the page to show the same numbers from the same block. Returns what the chain said.
  pageMatchesChain: async ({ app, chain, page }, use) => {
    await use(async (account) => {
      const onChain = await chain.position(account);
      const collateral = showCollateral(onChain.collateral);
      const debt = showDebt(onChain.debt);
      const health = showHealth(onChain.healthFactor, onChain.debt);

      await test.step(`page = chain at block ${onChain.block}: ${collateral}, ${debt}, health factor ${health}`, async () => {
        await expect(page.getByText(`Numbers from block ${onChain.block}`, { exact: true })).toBeVisible();
        await expect(app.collateral).toHaveText(collateral);
        await expect(app.debt).toHaveText(debt);
        await expect(app.health).toHaveText(health);
        await expect(app.price).toHaveText(showPrice(onChain.price));
      });
      return onChain;
    });
  },
});

module.exports = { test, expect };
