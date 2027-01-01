// Starts the two local chains (chain/hardhat.config.js) and puts the contracts on the first one.
// Both the tests and `npm run demo` use this.
const path = require('node:path');
const { ethers } = require('ethers');

// Hardhat finds its config through this variable. It lives in chain/, because Hardhat 3 only
// works in an ES module folder and the rest of this repo is CommonJS.
process.env.HARDHAT_CONFIG = path.join(__dirname, '..', 'chain', 'hardhat.config.js');
const loadHardhat = () => import('hardhat');

const MAIN = { name: 'Local Test Chain', config: 'lending' };
const OTHER = { name: 'Other Test Chain', config: 'other' };

const usd = (text) => ethers.parseUnits(text, 6);
const START_PRICE = usd('2000'); // 1 ETH = $2,000

// Compiles the contracts. Does nothing when they have not changed.
async function buildContracts() {
  const { tasks } = await loadHardhat();
  await tasks.getTask('build').run({ quiet: true });
}

async function startLocalChain() {
  const { network, artifacts } = await loadHardhat();
  const servers = [];

  async function startNetwork({ name, config }) {
    const server = await network.createServer({ network: config }, '127.0.0.1');
    servers.push(server);
    const { address, port } = await server.listen();
    const rpcUrl = `http://${address}:${port}`;
    const provider = new ethers.JsonRpcProvider(rpcUrl);
    const { chainId } = await provider.getNetwork();
    return { name, chainId: Number(chainId), rpcUrl, provider };
  }

  const main = await startNetwork(MAIN);
  const other = await startNetwork(OTHER);

  // The chain's own unlocked test accounts sign for us, so there are no private keys in this repo.
  const [deployer, alice, bob, liquidator] = await main.provider.send('eth_accounts', []);
  const signer = await main.provider.getSigner(deployer);

  async function deploy(name, ...args) {
    const { abi, bytecode } = await artifacts.readArtifact(name);
    const contract = await new ethers.ContractFactory(abi, bytecode, signer).deploy(...args);
    await contract.waitForDeployment();
    return contract;
  }

  const mockUsd = await deploy('MockUSD');
  const priceFeed = await deploy('PriceFeed', START_PRICE);
  const pool = await deploy('LendingPool', mockUsd.target, priceFeed.target);

  await (await mockUsd.mint(pool.target, usd('1000000'))).wait(); // money people can borrow
  await (await mockUsd.mint(alice, usd('100'))).wait(); // a little extra, to pay interest with

  // On the other network the accounts exist, but they have no ETH to pay for a transaction.
  for (const account of [alice, bob]) await other.provider.send('hardhat_setBalance', [account, '0x0']);

  const withoutProvider = ({ name, chainId, rpcUrl }) => ({ name, chainId, rpcUrl });
  const result = {
    network: withoutProvider(main),
    otherNetwork: withoutProvider(other),
    contracts: { pool: pool.target, usd: mockUsd.target, priceFeed: priceFeed.target },
    abis: { pool: pool.interface.formatJson(), usd: mockUsd.interface.formatJson(), priceFeed: priceFeed.interface.formatJson() },
    accounts: { alice, bob, liquidator },
    stop: () => Promise.all(servers.map((server) => server.close())),
  };
  main.provider.destroy();
  other.provider.destroy();
  return result;
}

module.exports = { buildContracts, startLocalChain };
