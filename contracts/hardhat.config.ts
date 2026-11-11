import { configVariable, defineConfig } from "hardhat/config";
import hardhatToolboxMochaEthers from "@nomicfoundation/hardhat-toolbox-mocha-ethers";

export default defineConfig({
  plugins: [hardhatToolboxMochaEthers],
  solidity: {
    version: "0.8.28",
    settings: { optimizer: { enabled: true, runs: 200 } },
    // Hardhat 3 only emits artifacts for npm dependencies listed here.
    npmFilesToBuild: [
      "@semaphore-protocol/contracts/Semaphore.sol",
      "@semaphore-protocol/contracts/base/SemaphoreVerifier.sol",
      "@semaphore-protocol/contracts/interfaces/ISemaphore.sol",
      "poseidon-solidity/PoseidonT3.sol"
    ]
  },
  networks: {
    // `npx hardhat node` — local chain for development and the end-to-end test
    localhost: {
      type: "http",
      chainType: "l1",
      url: "http://127.0.0.1:8545"
    },
    sepolia: {
      type: "http",
      chainType: "l1",
      // Resolved only when --network sepolia is used. Set as env vars or with
      // `npx hardhat keystore set SEPOLIA_PRIVATE_KEY` (encrypted, recommended).
      url: configVariable("SEPOLIA_RPC_URL"),
      accounts: [configVariable("SEPOLIA_PRIVATE_KEY")]
    }
  },
  verify: {
    etherscan: { apiKey: configVariable("ETHERSCAN_API_KEY") }
  }
});
