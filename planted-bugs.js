// The planted bugs. Each one can be switched on by name, for example:
//   npm run demo -- repay-wrong-network
// and each one must be caught by exactly the test named in `caughtBy`. `npm run test:planted` checks that.
module.exports = [
  {
    name: 'repay-wrong-network',
    title: 'Repay on the wrong network',
    whatTheUserSees: 'Repay stays clickable after the wallet switches network, and the transaction fails after you sign it.',
    caughtBy: 'network switched in the middle of a session: Repay is greyed out and the app asks to switch back',
  },
  {
    name: 'approve-wrong-decimals',
    title: 'Approval with wrong decimals',
    whatTheUserSees: 'You repay 400 mUSD, but the wallet is asked to allow a trillion times more.',
    caughtBy: 'partial repay: the debt goes down by exactly the amount, and nothing extra was allowed',
  },
  {
    name: 'health-rounded-up',
    title: 'Health factor rounded up',
    whatTheUserSees: 'A health factor of 0.996 shows as 1.00, so an unsafe loan looks safe.',
    caughtBy: 'price drop: a health factor of 0.996 shows as 0.99 with a warning, never as 1.00',
  },
  {
    name: 'stuck-after-reject',
    title: 'Stuck after a rejected signature',
    whatTheUserSees: 'After you reject a request in the wallet, the buttons stay grey until you reload the page.',
    caughtBy: 'repay rejected in the wallet: the button works again on the next try',
  },
  {
    name: 'repay-all-dust',
    title: 'Repay all leaves dust',
    whatTheUserSees: '"Repay all" says done, but a few units of interest are still owed and the loan stays open.',
    caughtBy: 'repay all while interest is growing: the debt is exactly zero',
  },
  {
    name: 'reverted-shown-done',
    title: 'Failed transaction shown as done',
    whatTheUserSees: 'The page says "done" for a transaction that failed on the chain. Nothing was borrowed.',
    caughtBy: 'mined but reverted: shown as failed, never as done',
  },
  {
    name: 'stale-account',
    title: 'Old account stays on screen',
    whatTheUserSees: 'You switch to another account in the wallet, but the page still shows the loan of the first one.',
    caughtBy: 'account switched in the wallet: the page shows the new account and its own numbers',
  },
  {
    name: 'lost-unit',
    title: 'Amount loses one unit',
    whatTheUserSees: 'You borrow 1.005 mUSD and get 1.004999. The page looks right, only the chain shows it.',
    caughtBy: 'decimals: borrowing 1.005 mUSD gives exactly 1.005000, not 1.004999',
  },
];
