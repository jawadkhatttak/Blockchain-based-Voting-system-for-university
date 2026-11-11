const env = import.meta.env;

const trimSlash = (s: string) => s.replace(/\/+$/, "");

export const config = {
  backendUrl: trimSlash(env.VITE_BACKEND_URL || "http://localhost:4000"),
  relayerUrl: trimSlash(env.VITE_RELAYER_URL || "http://localhost:4001"),
  chainId: Number(env.VITE_CHAIN_ID || 31337),
  chainName: env.VITE_CHAIN_NAME || "Hardhat Local",
  walletRpcUrl: env.VITE_WALLET_RPC_URL || "",
  explorerUrl: trimSlash(env.VITE_EXPLORER_URL || "")
};

export const explorerTx = (hash: string) => (config.explorerUrl ? `${config.explorerUrl}/tx/${hash}` : null);
export const explorerAddress = (address: string) => (config.explorerUrl ? `${config.explorerUrl}/address/${address}` : null);
