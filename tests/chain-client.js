// The test's own line to the chain. It uses nothing from the app or the wallet,
// so it can say independently what really happened.
const { ethers } = require('ethers');
const { eth, usd } = require('./rules');

class ChainClient {
  constructor({ network, contracts, abis, accounts }) {
    // cacheTimeout -1: always ask the chain, never answer from memory.
    this.provider = new ethers.JsonRpcProvider(network.rpcUrl, network.chainId, { staticNetwork: true, cacheTimeout: -1 });
    this.pool = new ethers.Contract(contracts.pool, abis.pool, this.provider);
    this.usd = new ethers.Contract(contracts.usd, abis.usd, this.provider);
    this.priceFeed = new ethers.Contract(contracts.priceFeed, abis.priceFeed, this.provider);
    this.alice = accounts.alice; // the user in most tests
    this.bob = accounts.bob; // the second account in the same wallet
    this.liquidator = accounts.liquidator; // somebody else
  }

  // ---- Reading ----

  // Everything about one account, all from the newest block.
  async position(account) {
    const block = await this.provider.getBlock('latest');
    const at = { blockTag: block.number };
    return {
      block: block.number,
      time: block.timestamp,
      price: await this.priceFeed.ethPrice(at),
      collateral: await this.pool.collateralOf(account, at),
      debt: await this.pool.debtOf(account, at),
      healthFactor: await this.pool.healthFactorOf(account, at),
      ethInWallet: await this.provider.getBalance(account, block.number),
      usdInWallet: await this.usd.balanceOf(account, at),
      stillAllowed: await this.usd.allowance(account, this.pool.target, at), // mUSD the pool may still take
    };
  }

  // What the sender of the newest transaction paid to the network.
  async lastFee() {
    const block = await this.provider.getBlock('latest');
    const receipt = await this.provider.getTransactionReceipt(block.transactions[0]);
    return receipt.fee;
  }

  // Calls the pool directly, with no app in between, and returns the name of the error it refuses with.
  async refusal(account, method, ...args) {
    const signer = await this.provider.getSigner(account);
    try {
      await this.pool.connect(signer)[method].staticCall(...args);
      return 'not refused';
    } catch (error) {
      return error.revert?.name ?? error.message;
    }
  }

  // ---- Changing things, straight on the chain ----

  async send(account, contract, method, ...args) {
    const signer = await this.provider.getSigner(account);
    const transaction = await contract.connect(signer)[method](...args);
    await transaction.wait();
  }

  async openLoan(account, { deposit, borrow }) {
    await this.send(account, this.pool, 'deposit', { value: eth(deposit) });
    if (borrow) await this.send(account, this.pool, 'borrow', usd(borrow));
  }

  // The high tip puts this transaction first in its block. That only matters while mining is paused.
  async setPrice(text) {
    await this.provider.send('eth_sendTransaction', [
      {
        from: this.liquidator,
        to: this.priceFeed.target,
        data: this.priceFeed.interface.encodeFunctionData('setPrice', [usd(text)]),
        maxPriorityFeePerGas: ethers.toQuantity(ethers.parseUnits('50', 'gwei')),
        maxFeePerGas: ethers.toQuantity(ethers.parseUnits('100', 'gwei')),
      },
    ]);
  }

  async liquidate(account) {
    await this.send(this.liquidator, this.usd, 'mint', this.liquidator, usd('5000'));
    await this.send(this.liquidator, this.usd, 'approve', this.pool.target, usd('5000'));
    await this.send(this.liquidator, this.pool, 'liquidate', account);
  }

  // ---- Time and blocks ----

  // Adds a block that is exactly this many seconds later than the newest one.
  async passTime(seconds) {
    const { timestamp } = await this.provider.getBlock('latest');
    await this.provider.send('evm_setNextBlockTimestamp', [timestamp + seconds]);
    await this.mineBlock();
  }

  // Normally every transaction gets its block at once. Paused, transactions wait for mineBlock().
  pauseMining() {
    return this.provider.send('evm_setAutomine', [false]);
  }

  mineBlock() {
    return this.provider.send('evm_mine', []);
  }

  snapshot() {
    return this.provider.send('evm_snapshot', []);
  }

  async restore(snapshot) {
    await this.provider.send('evm_setAutomine', [true]);
    await this.provider.send('evm_revert', [snapshot]);
  }

  close() {
    this.provider.destroy();
  }
}

module.exports = { ChainClient };
