// The wallet can be on another network than the app. Then nothing may be signed.
const { test, expect } = require('./fixtures');

const WRONG_NETWORK = 'Wrong network. Your wallet is on another network. Switch back to Local Test Chain.';

test('wrong network on load: every action is greyed out, and the Switch button fixes it', async ({
  app,
  chain,
  wallet,
  world,
  pageMatchesChain,
}) => {
  await chain.openLoan(chain.alice, { deposit: '2', borrow: '1500' });
  await app.open({ network: world.otherNetwork });

  await expect(app.warning('Wrong network')).toContainText(WRONG_NETWORK);
  for (const button of app.actionButtons) await expect(button).toBeDisabled();
  await pageMatchesChain(chain.alice); // the loan is still there, and still readable

  await wallet.rejectNext();
  await app.button('Switch network').click();
  await expect(app.status).toHaveText('Switch network: you rejected it in your wallet.');
  await app.button('Switch network').click();

  await expect(app.warning('Wrong network')).toBeHidden();
  for (const button of app.actionButtons) await expect(button).toBeEnabled();
});

test('network switched in the middle of a session: Repay is greyed out and the app asks to switch back', async ({
  app,
  chain,
  wallet,
  world,
}) => {
  await chain.openLoan(chain.alice, { deposit: '2', borrow: '1500' });
  await app.open();
  await expect(app.button('Repay')).toBeEnabled();

  await wallet.switchNetwork(world.otherNetwork);

  await expect(app.button('Repay')).toBeDisabled();
  await expect(app.warning('Wrong network')).toContainText(WRONG_NETWORK);
  await expect(app.button('Switch network')).toBeEnabled();
  expect(await wallet.requests('eth_sendTransaction'), 'transactions the wallet was asked to sign').toHaveLength(0);

  await wallet.switchNetwork(world.network); // back again, in the wallet itself
  await expect(app.button('Repay')).toBeEnabled();

  // Repay is two requests. A switch after the first one must stop the second one.
  await chain.pauseMining();
  await app.enter('Repay', '400');
  await expect(app.status).toHaveText('Allow 400.00 mUSD: sent, waiting for the block.');
  await wallet.switchNetwork(world.otherNetwork);
  await chain.mineBlock();
  await expect(app.status).toHaveText('Repay: failed. Your wallet changed to another network or account. Nothing more was sent.');
  expect(await wallet.requests('eth_sendTransaction'), 'only the first request').toHaveLength(1);
});

test('the wallet does not know the network (4902): the app offers to add it', async ({ app, wallet, world }) => {
  await app.open({ network: world.otherNetwork, knownChains: [world.otherNetwork.chainId] });

  await app.button('Switch network').click();

  await expect(app.warning('Wrong network')).toBeHidden();
  const [added] = await wallet.requests('wallet_addEthereumChain');
  expect(added.params[0]).toMatchObject({
    chainId: '0x7a69', // 31337, and it must be hex
    chainName: 'Local Test Chain',
    rpcUrls: [world.network.rpcUrl],
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  });
});
