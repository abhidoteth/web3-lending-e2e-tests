import { defineConfig } from 'hardhat/config';

// Two local chains, both only in memory. The contracts are on the first one.
// The second one is "the wrong network": the same accounts, but no contracts and no ETH.
export default defineConfig({
  solidity: '0.8.34',
  networks: {
    lending: { type: 'edr-simulated', chainId: 31337 },
    other: { type: 'edr-simulated', chainId: 31338 },
  },
});
