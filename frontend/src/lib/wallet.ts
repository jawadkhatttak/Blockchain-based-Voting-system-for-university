import { BrowserProvider, Contract, isError, toBeHex, type ContractTransactionResponse, type JsonRpcSigner } from "ethers";
import { config } from "../config.ts";

/**
 * Administrator wallet (MetaMask). Students never need a wallet: only the election owner signs
 * addCandidate / addVoters / openVoting / closeVoting here.
 */
export const ADMIN_ABI = [
  "function owner() view returns (address)",
  "function status() view returns (uint8)",
  "function addCandidate(string name)",
  "function addVoters(uint256[] identityCommitments)",
  "function openVoting(uint256 durationSeconds)",
  "function votingEndsAt() view returns (uint256)",
  "function closeVoting()",
  "error OwnableUnauthorizedAccount(address account)",
  "error InvalidStatus(uint8 current)",
  "error EmptyName()",
  "error NoVoters()",
  "error NeedAtLeastTwoCandidates()",
  "error InvalidDuration(uint256 min, uint256 max)",
  "error VotingEnded()",
  "error LeafAlreadyExists()",
  "error LeafCannotBeZero()",
  "error LeafGreaterThanSnarkScalarField()",
  "error Semaphore__CallerIsNotTheGroupAdmin()"
];

const REVERT_MESSAGES: Record<string, string> = {
  OwnableUnauthorizedAccount: "The connected wallet is not the election owner.",
  InvalidStatus: "That action isn't allowed in the election's current phase.",
  EmptyName: "The candidate name can't be empty.",
  NoVoters: "Add at least one voter first.",
  NeedAtLeastTwoCandidates: "Add at least two candidates before opening voting.",
  InvalidDuration: "The voting duration must be between 1 minute and 30 days.",
  VotingEnded: "Voting has already ended.",
  LeafAlreadyExists: "One of these commitments is already in the voter group. Run a sync and create a new batch.",
  LeafCannotBeZero: "A commitment in this batch is invalid (zero).",
  LeafGreaterThanSnarkScalarField: "A commitment in this batch is out of range.",
  Semaphore__CallerIsNotTheGroupAdmin: "The voting contract is not the admin of its Semaphore group."
};

export function hasWallet(): boolean {
  return typeof window !== "undefined" && !!window.ethereum;
}

export async function connectWallet(): Promise<{ signer: JsonRpcSigner; address: string; chainId: number }> {
  if (!window.ethereum) throw new Error("MetaMask was not found. Install it to manage the election on-chain.");
  const provider = new BrowserProvider(window.ethereum);
  await provider.send("eth_requestAccounts", []);
  await ensureChain();
  const fresh = new BrowserProvider(window.ethereum);
  const signer = await fresh.getSigner();
  const { chainId } = await fresh.getNetwork();
  return { signer, address: await signer.getAddress(), chainId: Number(chainId) };
}

/** Asks MetaMask to switch to the configured chain (adding it first for a local node). */
export async function ensureChain(): Promise<void> {
  const eth = window.ethereum!;
  const wanted = toBeHex(config.chainId);
  const current = (await eth.request({ method: "eth_chainId" })) as string;
  if (BigInt(current) === BigInt(config.chainId)) return;
  try {
    await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: wanted }] });
  } catch (err) {
    const code = (err as { code?: number }).code;
    if (code === 4902 && config.walletRpcUrl) {
      await eth.request({
        method: "wallet_addEthereumChain",
        params: [{ chainId: wanted, chainName: config.chainName, rpcUrls: [config.walletRpcUrl], nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 } }]
      });
    } else {
      throw new Error(`Please switch MetaMask to ${config.chainName} (chain ${config.chainId}).`);
    }
  }
}

export function votingContract(address: string, signer: JsonRpcSigner): Contract {
  return new Contract(address, ADMIN_ABI, signer);
}

/** Sends a transaction and waits for one confirmation. */
export async function sendAndWait(send: () => Promise<ContractTransactionResponse>): Promise<string> {
  const tx = await send();
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) throw new Error("The transaction was reverted.");
  return receipt.hash;
}

export function describeTxError(err: unknown): string {
  if (isError(err, "ACTION_REJECTED")) return "The transaction was rejected in MetaMask.";
  if (isError(err, "CALL_EXCEPTION")) {
    const name = err.revert?.name;
    if (name && REVERT_MESSAGES[name]) return REVERT_MESSAGES[name];
    return err.shortMessage || "The contract rejected this transaction.";
  }
  if (isError(err, "INSUFFICIENT_FUNDS")) return "The admin wallet doesn't have enough ETH for gas.";
  if (err instanceof Error) return (err as { shortMessage?: string }).shortMessage || err.message;
  return "The transaction failed.";
}
