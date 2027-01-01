// A small fake wallet for the tests and for `npm run demo`. It is not MetaMask.
//
// It talks to the app the way real browser wallets do (EIP-1193), so the app uses it like any other wallet:
//   window.ethereum.request({ method, params }), and the events accountsChanged and chainChanged
//   error 4001: the user said no        error 4902: the wallet does not know that network
//
// Who answers a request?
//   tests: the wallet says yes by itself, unless the test calls rejectNext() or holdNext() first
//   demo:  a person, with the Approve and Reject buttons in demo-panel.js
//
// There are no private keys here. The local chain keeps its own test accounts unlocked and signs for them.
(() => {
  if (!location.protocol.startsWith('http')) return; // not on about:blank

  const config = window.testWalletConfig; // { networks, accounts, chainId, knownChains, connected, askPerson }

  // Kept per browser tab, so the wallet remembers the app after a reload, like a real one.
  const KEY = 'test-wallet';
  const state = JSON.parse(sessionStorage.getItem(KEY)) ?? {
    chainId: config.chainId,
    account: config.accounts[0],
    connected: config.connected ?? false,
    knownChains: config.knownChains ?? config.networks.map((network) => network.chainId),
    requests: [], // everything the app asked for
  };
  const save = () => sessionStorage.setItem(KEY, JSON.stringify(state));

  const toHex = (number) => `0x${number.toString(16)}`;
  const currentNetwork = () => config.networks.find((network) => network.chainId === state.chainId);
  const walletError = (code, message, data) => Object.assign(new Error(message), { code, data });
  const log = (text) => console.info(`[wallet] ${text}`);

  // ---- Events ----

  const listeners = { accountsChanged: new Set(), chainChanged: new Set(), walletUpdated: new Set() };
  const emit = (event, value) => listeners[event].forEach((listener) => listener(value));

  function switchNetwork(chainId) {
    state.chainId = chainId;
    save();
    log(`network is now ${currentNetwork().name} (${chainId})`);
    emit('chainChanged', toHex(chainId));
    emit('walletUpdated');
  }

  function switchAccount(account) {
    state.account = account;
    save();
    if (state.connected) emit('accountsChanged', [account]);
    emit('walletUpdated');
  }

  function disconnect() {
    state.connected = false;
    save();
    emit('accountsChanged', []); // an empty list means: this app may not see an account any more
    emit('walletUpdated');
  }

  // ---- Asking the user ----

  let nextAnswer = null; // 'reject' or 'hold', for one request
  let pending = null; // the request that waits for an answer

  async function askUser(method, params) {
    const answer = nextAnswer ?? (config.askPerson ? 'hold' : 'approve');
    nextAnswer = null;
    log(`${method} on ${currentNetwork().name}: asking the user`);
    try {
      if (answer === 'reject') throw walletError(4001, 'The user rejected the request.');
      if (answer === 'hold') {
        await new Promise((approve, reject) => {
          pending = { method, params, approve, reject: () => reject(walletError(4001, 'The user rejected the request.')) };
          emit('walletUpdated');
        });
      }
      log(`${method}: approved`);
    } catch (error) {
      log(`${method}: rejected`);
      throw error;
    } finally {
      pending = null;
      emit('walletUpdated');
    }
  }

  // ---- Requests from the app ----

  // Everything the wallet does not handle itself goes to the network it is on, like in a real wallet.
  async function sendToNetwork(method, params) {
    const response = await fetch(currentNetwork().rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    const { result, error } = await response.json();
    if (error) {
      log(`${method} on ${currentNetwork().name}: the network answered with an error: ${error.message}`);
      throw walletError(error.code, error.message, error.data);
    }
    return result;
  }

  async function request({ method, params = [] }) {
    state.requests.push({ method, params, chainId: state.chainId });
    save();

    if (method === 'eth_chainId') return toHex(state.chainId);
    if (method === 'eth_accounts') return state.connected ? [state.account] : [];

    if (method === 'eth_requestAccounts') {
      if (!state.connected) {
        await askUser(method, params);
        state.connected = true;
        save();
      }
      return [state.account];
    }

    if (method === 'wallet_switchEthereumChain') {
      const chainId = Number(params[0].chainId);
      if (!state.knownChains.includes(chainId)) throw walletError(4902, `This wallet does not know chain ${chainId}.`);
      if (chainId === state.chainId) return null;
      await askUser(method, params);
      switchNetwork(chainId);
      return null;
    }

    if (method === 'wallet_addEthereumChain') {
      await askUser(method, params);
      const chainId = Number(params[0].chainId);
      state.knownChains.push(chainId);
      switchNetwork(chainId); // wallets usually switch to the network they just added
      return null;
    }

    if (method === 'eth_sendTransaction') {
      if (!state.connected) throw walletError(4100, 'This account is not connected.');
      await askUser(method, params);
    }
    return sendToNetwork(method, params);
  }

  // What the app sees.
  window.ethereum = {
    request,
    on: (event, listener) => listeners[event]?.add(listener),
    removeListener: (event, listener) => listeners[event]?.delete(listener),
  };

  // What the tests and the demo panel use.
  window.testWallet = {
    networks: config.networks,
    accounts: config.accounts,
    state,
    rejectNext: () => (nextAnswer = 'reject'),
    holdNext: () => (nextAnswer = 'hold'),
    pending: () => pending,
    approve: () => pending.approve(),
    reject: () => pending.reject(),
    switchNetwork,
    switchAccount,
    disconnect,
    onUpdate: (listener) => listeners.walletUpdated.add(listener),
  };
})();
