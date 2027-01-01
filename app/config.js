// Network, contract addresses and the planted bug, if one is switched on. Comes from scripts/serve-app.js.
export const config = await (await fetch('/config.json')).json();

// bug('repay-all-dust') is true when the app was started with that bug (README "Planted bugs").
// Search this folder for "PLANTED BUG" to find all of them.
export const bug = (name) => config.bug === name;
