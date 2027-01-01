// The demo app. It reads straight from the local chain. Only sending a transaction goes through the wallet.
import { ethers } from '/vendor/ethers.js';
import { bug, config } from '/config.js';
import { ETH, HEALTH, SAFE, USD, healthInHundredths, parseAmount, show } from '/money.js';

const wallet = window.ethereum;
const byId = (id) => document.getElementById(id);

// cacheTimeout -1: never answer from memory. Right after a transaction, an old number is a wrong number.
const provider = new ethers.JsonRpcProvider(config.network.rpcUrl, config.network.chainId, {
  staticNetwork: true,
  cacheTimeout: -1,
});
const contract = (name, abi) => new ethers.Contract(config.contracts[name], abi, provider);

const priceFeed = contract('priceFeed', ['function ethPrice() view returns (uint256)']);
const usd = contract('usd', [
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount)',
]);
const pool = contract('pool', [
  'function deposit() payable',
  'function borrow(uint256 amount)',
  'function repay(uint256 amount)',
  'function repayAll()',
  'function withdraw(uint256 amount)',
  'function collateralOf(address) view returns (uint256)',
  'function debtOf(address) view returns (uint256)',
  'function healthFactorOf(address) view returns (uint256)',
  'function maxBorrowOf(address) view returns (uint256)',
  'function maxWithdrawOf(address) view returns (uint256)',
  'event Liquidated(address indexed user, address indexed liquidator, uint256 debtPaid, uint256 collateralTaken)',
  'error OverBorrowLimit()',
  'error NotEnoughCollateral()',
  'error RepayMoreThanDebt()',
  'error NoDebt()',
  'error NotEnoughBalance()', // from mUSD, passed on by the pool
]);

const state = {
  account: null, // null: no wallet connected
  walletChainId: null, // the network the wallet is on
  busy: false, // true while a transaction is on its way
  sender: null, // the account that started it
  position: null, // the numbers from the chain, all from one block
};

// ---- Reading the chain ----

const FEE_RESERVE = ethers.parseEther('0.01'); // ETH to keep in the wallet for network fees
const smaller = (a, b) => (a < b ? a : b);

async function readPosition() {
  const { account } = state;
  const block = await provider.getBlockNumber();
  const at = { blockTag: block }; // everything from the same block, so the numbers belong together
  const price = await priceFeed.ethPrice(at);
  if (!account) {
    state.position = { block, price };
    return render();
  }

  const [collateral, debt, healthFactor, maxBorrow, maxWithdraw, usdBalance, ethBalance, liquidations] = await Promise.all([
    pool.collateralOf(account, at),
    pool.debtOf(account, at),
    pool.healthFactorOf(account, at),
    pool.maxBorrowOf(account, at),
    pool.maxWithdrawOf(account, at),
    usd.balanceOf(account, at),
    provider.getBalance(account, block),
    pool.queryFilter(pool.filters.Liquidated(account), 0, block),
  ]);
  if (account !== state.account) return; // the user switched accounts while we were reading

  state.position = {
    block,
    price,
    collateral,
    debt,
    healthFactor,
    lastLiquidation: liquidations.at(-1)?.args,
    // The most the user can type into each form.
    limits: {
      deposit: ethBalance > FEE_RESERVE ? ethBalance - FEE_RESERVE : 0n,
      borrow: maxBorrow,
      repay: smaller(debt, usdBalance),
      withdraw: maxWithdraw,
    },
  };
  render();
}

// One read after the other, so a slow old answer can never overwrite a newer one.
let lastRead = Promise.resolve();
function refresh() {
  lastRead = lastRead.then(readPosition).catch((error) => console.error('[app] could not read the chain:', error.message));
  return lastRead;
}

// Other people change the chain too: the price moves, a loan gets liquidated. So look for new blocks.
setInterval(async () => {
  const block = await provider.getBlockNumber().catch(() => null);
  if (block !== null && block !== state.position?.block) refresh();
}, 500);

// ---- Sending transactions ----

const REASONS = {
  OverBorrowLimit: 'The loan would be over the borrow limit.',
  NotEnoughCollateral: 'You do not have that much ETH in the pool.',
  RepayMoreThanDebt: 'That is more than you owe.',
  NoDebt: 'You have no debt.',
  NotEnoughBalance: 'You do not have enough mUSD in your wallet.',
};

function reasonFor(error) {
  const data = typeof error.data === 'string' ? error.data : null;
  const contractError = data && pool.interface.parseError(data);
  if (contractError) return REASONS[contractError.name];
  if (/enough funds/.test(error.message)) return 'Your account does not have enough ETH for the network fee.';
  return error.shortMessage ?? error.message;
}

function setStatus(text, isProblem = false) {
  console.info(`[app] ${text}`);
  byId('status').textContent = text;
  byId('status').classList.toggle('problem', isProblem);
}

// Asks for the receipt until the transaction is in a block.
// Not provider.waitForTransaction(): that one can miss the block and then wait for the next one,
// and on a quiet local chain there may be no next one.
async function waitForReceipt(hash) {
  const giveUpAt = Date.now() + 60_000;
  while (Date.now() < giveUpAt) {
    const receipt = await provider.getTransactionReceipt(hash);
    if (receipt) return receipt;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('The transaction was not in a block after one minute.');
}

async function send(name, to, method, args = [], value = 0n) {
  const transaction = {
    from: state.sender,
    to: to.target,
    data: to.interface.encodeFunctionData(method, args),
    value: ethers.toQuantity(value),
  };
  // Ask the chain first. It is free, and a transaction that would fail never gets to the wallet.
  const gas = await provider.estimateGas(transaction);

  // Repay is two transactions. In between, the user can switch the network or the account in the wallet.
  if (!onRightNetwork() || state.account !== state.sender) {
    throw new Error('Your wallet changed to another network or account. Nothing more was sent.');
  }
  setStatus(`${name}: check your wallet.`);
  const hash = await wallet.request({
    method: 'eth_sendTransaction',
    params: [{ ...transaction, gas: ethers.toQuantity((gas * 12n) / 10n) }], // 20% spare
  });

  setStatus(`${name}: sent, waiting for the block.`);
  const receipt = await waitForReceipt(hash);

  // A transaction can be in a block and still have failed (status 0): then nothing has changed on the chain.
  // PLANTED BUG: forgets to look at the status.
  if (receipt.status === 0 && !bug('reverted-shown-done')) {
    await provider.call({ ...transaction, blockTag: receipt.blockNumber }); // run it again to learn the reason
    throw new Error('The transaction was refused on the chain.');
  }
}

// Runs one action from start to end and keeps the buttons off in between.
async function run(name, work) {
  state.busy = true;
  state.sender = state.account;
  render();
  try {
    await work();
    await refresh(); // first the new numbers, then "done"
    clearForms();
    setStatus(`${name}: done.`);
  } catch (error) {
    if (error.code === 4001) {
      setStatus(`${name}: you rejected it in your wallet. Your position has not changed.`, true);
      if (bug('stuck-after-reject')) return; // PLANTED BUG: the buttons are never switched on again
    } else {
      setStatus(`${name}: failed. ${reasonFor(error)}`, true);
    }
  }
  state.busy = false;
  render();
}

// Before the pool can take mUSD from the wallet, the user has to allow it.
// Repay allows exactly what it pays. Repay all allows 0.1% more, and what is not used stays allowed.
async function allow(amount, units = amount) {
  const allowed = await usd.allowance(state.account, pool.target);
  if (allowed >= amount) return;
  await send(`Allow ${show(amount, USD, 'ceil')} mUSD`, usd, 'approve', [pool.target, units]);
}

const ACTIONS = {
  deposit: {
    name: 'Deposit',
    token: ETH,
    start: (amount) => send('Deposit', pool, 'deposit', [], amount),
  },
  borrow: {
    name: 'Borrow',
    token: USD,
    start: (amount) => send('Borrow', pool, 'borrow', [amount]),
  },
  repay: {
    name: 'Repay',
    token: USD,
    async start(amount) {
      // PLANTED BUG: counts mUSD with 18 decimals, like ETH, so the wallet is asked for a trillion times too much.
      await allow(amount, bug('approve-wrong-decimals') ? amount * 10n ** 12n : amount);
      await send('Repay', pool, 'repay', [amount]);
    },
  },
  withdraw: {
    name: 'Withdraw',
    token: ETH,
    start: (amount) => send('Withdraw', pool, 'withdraw', [amount]),
  },
};

async function repayAll() {
  const debt = await pool.debtOf(state.account);
  const balance = await usd.balanceOf(state.account);
  if (debt > balance) {
    throw new Error(`You owe ${show(debt, USD, 'ceil')} mUSD and have ${show(balance, USD)} mUSD in your wallet.`);
  }
  // The debt grows every second, so allow 0.1% more. The pool only takes what is really owed.
  await allow(debt + debt / 1000n + 1n);
  // PLANTED BUG: pays the debt from a moment ago. The interest since then stays behind.
  if (bug('repay-all-dust')) return send('Repay all', pool, 'repay', [debt]);
  return send('Repay all', pool, 'repayAll');
}

// ---- The wallet ----

const onRightNetwork = () => state.walletChainId === config.network.chainId;

async function readWalletNetwork() {
  state.walletChainId = Number(await wallet.request({ method: 'eth_chainId' }));
}

function useAccount(account) {
  state.account = account ?? null;
  state.position = null;
  render();
  return refresh();
}

async function connect() {
  try {
    const [account] = await wallet.request({ method: 'eth_requestAccounts' });
    await readWalletNetwork();
    await useAccount(account);
    setStatus('Wallet connected.');
  } catch (error) {
    const reason = error.code === 4001 ? 'you rejected it in your wallet.' : `failed. ${error.message}`;
    setStatus(`Connect: ${reason}`, true);
  }
}

async function switchNetwork() {
  const chainId = ethers.toQuantity(config.network.chainId);
  try {
    try {
      await wallet.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] });
    } catch (error) {
      if (error.code !== 4902) throw error;
      // 4902: the wallet does not know this network yet, so offer to add it.
      await wallet.request({
        method: 'wallet_addEthereumChain',
        params: [
          {
            chainId,
            chainName: config.network.name,
            rpcUrls: [config.network.rpcUrl],
            nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
          },
        ],
      });
    }
    await readWalletNetwork();
    render();
    setStatus(`Your wallet is on ${config.network.name}.`);
  } catch (error) {
    const reason = error.code === 4001 ? 'you rejected it in your wallet.' : `failed. ${error.message}`;
    setStatus(`Switch network: ${reason}`, true);
  }
}

// ---- The page ----

// '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' -> '0x7099...79C8'
function shortAddress(account) {
  const address = ethers.getAddress(account); // the usual way to write it, with capitals as a built-in typo check
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

// Draws the whole page from `state`, every time something changes.
function render() {
  const { account, position, busy } = state;
  const wrongNetwork = Boolean(account) && !onRightNetwork();
  const canAct = Boolean(account && position) && !wrongNetwork && !busy;

  byId('connect').hidden = Boolean(account);
  byId('network').hidden = !account;
  byId('network').textContent = wrongNetwork ? 'Wrong network' : config.network.name;
  byId('network').classList.toggle('problem', wrongNetwork);
  byId('account').hidden = !account;
  byId('account').textContent = account ? shortAddress(account) : '';
  byId('wrong-network').hidden = !wrongNetwork;
  byId('network-name').textContent = config.network.name;
  document.querySelectorAll('.actions button').forEach((button) => (button.disabled = !canAct));
  if (position?.debt === 0n) byId('repay-all').disabled = true; // nothing to repay

  const hasNumbers = position?.debt !== undefined;
  const hasDebt = hasNumbers && position.debt > 0n;
  const health = hasDebt ? healthInHundredths(position.healthFactor) : null;
  const unsafe = hasDebt && health < SAFE;
  byId('block').textContent = position ? `Numbers from block ${position.block}` : '';
  byId('price').textContent = position ? `$${show(position.price, USD)}` : '-';
  byId('collateral').innerHTML = hasNumbers ? `${show(position.collateral, ETH)} <small>ETH</small>` : '-';
  byId('debt').innerHTML = hasNumbers ? `${show(position.debt, USD, 'ceil')} <small>mUSD</small>` : '-';
  byId('health').textContent = hasDebt ? show(health, HEALTH) : hasNumbers ? 'No debt' : '-';
  byId('health').classList.toggle('problem', unsafe);
  byId('unsafe').hidden = !unsafe;

  const liquidation = position?.lastLiquidation;
  byId('liquidated').hidden = !liquidation || hasDebt; // gone once there is a new loan
  if (liquidation) {
    const paid = show(liquidation.debtPaid, USD, 'ceil');
    const taken = show(liquidation.collateralTaken, ETH, 'ceil');
    byId('liquidated-text').textContent = `Someone paid your debt of ${paid} mUSD and took ${taken} ETH of your collateral.`;
  }

  for (const id of Object.keys(ACTIONS)) showHint(id);
}

// Under each amount: the most you can type, or what is wrong with what you typed.
function hintFor(id) {
  if (!state.position?.limits) return '';
  const { token } = ACTIONS[id];
  return `You can ${id} up to ${show(state.position.limits[id], token)} ${token.symbol}.`;
}

function showHint(id, problem = null) {
  const input = byId(`${id}-amount`);
  if (problem === null && input.getAttribute('aria-invalid') === 'true') return; // keep it until the user types again
  input.setAttribute('aria-invalid', String(problem !== null));
  byId(`${id}-hint`).textContent = problem ?? hintFor(id);
  byId(`${id}-hint`).classList.toggle('problem', problem !== null);
}

function clearForms() {
  document.querySelectorAll('.actions input').forEach((input) => {
    input.value = '';
    input.setAttribute('aria-invalid', 'false');
  });
}

for (const [id, action] of Object.entries(ACTIONS)) {
  const input = byId(`${id}-amount`);
  input.addEventListener('input', () => {
    input.setAttribute('aria-invalid', 'false');
    showHint(id);
  });

  byId(id).addEventListener('submit', async (event) => {
    event.preventDefault();
    let amount;
    try {
      amount = parseAmount(input.value, action.token);
      if (amount > state.position.limits[id]) throw new Error(`Too much. ${hintFor(id)}`);
    } catch (error) {
      return showHint(id, error.message); // the wallet is never asked
    }
    await run(action.name, () => action.start(amount));
  });
}

byId('repay-all').addEventListener('click', () => run('Repay all', repayAll));
byId('connect').addEventListener('click', connect);
byId('switch-network').addEventListener('click', switchNetwork);

if (!wallet) {
  byId('connect').disabled = true;
  setStatus('No wallet found in this browser. Start the app with "npm run demo" to get a demo wallet.', true);
} else {
  wallet.on('accountsChanged', ([account]) => {
    if (bug('stale-account')) return; // PLANTED BUG: the page keeps showing the old account
    useAccount(account);
  });
  wallet.on('chainChanged', (chainId) => {
    if (bug('repay-wrong-network')) return; // PLANTED BUG: the page does not notice the switch, so Repay stays clickable
    state.walletChainId = Number(chainId);
    render();
  });

  // Connected on an earlier visit? Then no question is needed.
  const [account] = await wallet.request({ method: 'eth_accounts' });
  await readWalletNetwork();
  if (account) await useAccount(account);
}
if (!state.account) await refresh();
