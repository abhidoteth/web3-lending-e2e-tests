// The wallet on the right side of the page in `npm run demo`. It stands in for a real browser wallet:
// it shows every request of the app and waits for Approve or Reject.
// The tests do not use this file. They drive test-wallet.js directly.
(() => {
  const wallet = window.testWallet;

  // What a transaction does, read from its raw data: the first 4 bytes say which function, 32 more bytes per value.
  const valueAt = (data, index) => BigInt(`0x${data.slice(10 + index * 64, 74 + index * 64)}`);
  const inFull = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 18 });
  const text = (units, decimals, symbol) => `${inFull.format(`${units}e-${decimals}`)} ${symbol}`; // '400000000e-6' -> 400.00
  const TRANSACTIONS = {
    '0xd0e30db0': ({ value }) => ['Deposit', text(BigInt(value), 18, 'ETH')],
    '0xc5ebeaec': ({ data }) => ['Borrow', text(valueAt(data, 0), 6, 'mUSD')],
    '0x095ea7b3': ({ data }) => ['Allow the pool to take', text(valueAt(data, 1), 6, 'mUSD')],
    '0x371fd8e6': ({ data }) => ['Repay', text(valueAt(data, 0), 6, 'mUSD')],
    '0xfa3ae6dc': () => ['Repay all', 'the whole debt'],
    '0x2e1a7d4d': ({ data }) => ['Withdraw', text(valueAt(data, 0), 18, 'ETH')],
  };

  function describe({ method, params }) {
    if (method === 'eth_requestAccounts') return ['Connect', 'Show your account to this app'];
    if (method === 'wallet_switchEthereumChain' || method === 'wallet_addEthereumChain') {
      const network = wallet.networks.find(({ chainId }) => chainId === Number(params[0].chainId));
      return ['Switch network', `To ${network.name}`];
    }
    return TRANSACTIONS[params[0].data.slice(0, 10)](params[0]);
  }

  const radio = (name, value, label) =>
    `<label><input type="radio" name="${name}" value="${value}"><span>${label}</span></label>`;

  const panel = document.createElement('aside');
  panel.className = 'demo-wallet';
  panel.setAttribute('aria-label', 'Demo wallet');
  panel.innerHTML = `
    <h2>Demo wallet</h2>
    <p class="demo-note">Stands in for a real wallet.</p>
    <fieldset>
      <legend>Account</legend>
      ${wallet.accounts.map((account, i) => radio('wallet-account', account, `Account ${i + 1}`)).join('')}
    </fieldset>
    <fieldset>
      <legend>Network</legend>
      ${wallet.networks.map(({ chainId, name }) => radio('wallet-network', chainId, name)).join('')}
    </fieldset>
    <section class="demo-request" aria-label="Wallet request" aria-live="polite"></section>`;

  function update() {
    const { state } = wallet;
    const pending = wallet.pending();
    for (const input of panel.querySelectorAll('input')) {
      input.checked = input.value === (input.name === 'wallet-account' ? state.account : String(state.chainId));
      input.disabled = Boolean(pending); // answer the open request first
    }

    const request = panel.querySelector('.demo-request');
    request.classList.toggle('open', Boolean(pending));
    if (!pending) {
      request.innerHTML = '<p class="demo-note">No open request.</p>';
      return;
    }
    const [title, detail] = describe(pending);
    const network = wallet.networks.find(({ chainId }) => chainId === state.chainId);
    request.innerHTML = `
      <p class="demo-note">The app asks you to sign</p>
      <p class="demo-title">${title}</p>
      <p>${detail}</p>
      <p class="demo-note">On ${network.name}</p>
      <div>
        <button type="button" data-answer="reject">Reject</button>
        <button type="button" data-answer="approve" class="primary">Approve</button>
      </div>`;
    request.scrollIntoView({ block: 'nearest' }); // on a phone the wallet is far below the button that was pressed
  }

  panel.addEventListener('change', ({ target }) => {
    if (target.name === 'wallet-account') wallet.switchAccount(target.value);
    if (target.name === 'wallet-network') wallet.switchNetwork(Number(target.value));
  });
  panel.addEventListener('click', ({ target }) => {
    if (target.dataset.answer) wallet[target.dataset.answer]();
  });

  wallet.onUpdate(update);
  update();
  document.body.classList.add('with-demo-wallet');
  document.body.append(panel);
})();
