// A tiny web server for the demo app. It serves a fixed list of files and nothing else.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const plantedBugs = require('../planted-bugs');

const ROOT = path.join(__dirname, '..');
const FILES = {
  '/': 'app/index.html',
  '/style.css': 'app/style.css',
  '/app.js': 'app/app.js',
  '/config.js': 'app/config.js',
  '/money.js': 'app/money.js',
  '/vendor/ethers.js': 'node_modules/ethers/dist/ethers.min.js', // one file, so the app needs no bundler
  '/wallet/test-wallet.js': 'wallet/test-wallet.js',
  '/wallet/demo-panel.js': 'wallet/demo-panel.js',
  '/wallet/demo-panel.css': 'wallet/demo-panel.css',
};
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };

// Only `npm run demo` puts the wallet into the page. In the tests, Playwright does it.
const demoWalletTags = (walletConfig) => `
    <link rel="stylesheet" href="/wallet/demo-panel.css">
    <script>window.testWalletConfig = ${JSON.stringify(walletConfig)};</script>
    <script src="/wallet/test-wallet.js"></script>
    <script src="/wallet/demo-panel.js" defer></script>`;

// bug: the name of one planted bug, or nothing for the correct app.
async function serveApp({ network, contracts, bug = '', port = 0, demoWallet = null }) {
  if (bug && !plantedBugs.some(({ name }) => name === bug)) {
    // A typo must not quietly run the correct app instead.
    throw new Error(`Unknown bug "${bug}". Choose one of: ${plantedBugs.map(({ name }) => name).join(', ')}`);
  }

  const server = http.createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    const send = (type, body) => {
      response.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' });
      response.end(body);
    };
    if (pathname === '/config.json') return send('application/json', JSON.stringify({ network, contracts, bug }));
    if (!Object.hasOwn(FILES, pathname)) return response.writeHead(404).end();
    let body = fs.readFileSync(path.join(ROOT, FILES[pathname]));
    if (pathname === '/' && demoWallet) body = String(body).replace('<!-- demo wallet -->', demoWalletTags(demoWallet));
    return send(TYPES[path.extname(FILES[pathname])], body);
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    stop: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  };
}

module.exports = { serveApp };
