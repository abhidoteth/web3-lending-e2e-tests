// Compiles the contracts once, before the first test worker starts.
const { buildContracts } = require('../scripts/local-chain');

module.exports = buildContracts;
