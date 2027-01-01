// npm run demo                          the app with a demo wallet, no MetaMask needed
// npm run demo -- repay-wrong-network    the same app with one planted bug switched on
const { ethers } = require('ethers');
const plantedBugs = require('../planted-bugs');
const { buildContracts, startLocalChain } = require('./local-chain');
const { serveApp } = require('./serve-app');

const PORT = Number(process.env.PORT || 3200);
const BLOCK_EVERY_MS = 1000;

async function main() {
  const bug = process.argv[2] || process.env.BUG || '';
  await buildContracts();
  const chain = await startLocalChain();
  const app = await serveApp({
    network: chain.network,
    contracts: chain.contracts,
    bug,
    port: PORT,
    demoWallet: {
      networks: [chain.network, chain.otherNetwork],
      accounts: [chain.accounts.alice, chain.accounts.bob],
      chainId: chain.network.chainId,
      askPerson: true, // you answer every request yourself, with Approve and Reject
    },
  });

  // In the tests a transaction is mined at once. Here it takes up to a second, so you can see the page wait for it.
  const provider = new ethers.JsonRpcProvider(chain.network.rpcUrl);
  await provider.send('evm_setAutomine', [false]);
  const miner = setInterval(async () => {
    const waiting = await provider.send('eth_pendingTransactions', []);
    if (waiting.length > 0) await provider.send('evm_mine', []);
  }, BLOCK_EVERY_MS);

  const planted = plantedBugs.find(({ name }) => name === bug);
  console.log(`Lending demo:  ${app.url}`);
  console.log(`Planted bug:   ${planted ? `${planted.title}. ${planted.whatTheUserSees}` : 'none (to switch one on: npm run demo -- repay-wrong-network)'}`);
  console.log('Stop it with Ctrl+C.');

  process.once('SIGINT', async () => {
    clearInterval(miner);
    provider.destroy();
    await Promise.all([app.stop(), chain.stop()]);
    process.exit(0);
  });
}

main().catch((error) => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${PORT} is in use. Set another one with the PORT variable.` : error.message);
  process.exit(1);
});
