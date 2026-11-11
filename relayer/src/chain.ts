import { Contract, JsonRpcProvider, NonceManager, Wallet, isError } from "ethers";
import { codeForRevert, type RejectCode } from "./errors.ts";
import type { ProofArgs } from "./proof.ts";

/**
 * The slice of the AnonymousVoting ABI the relayer needs, including Semaphore's errors,
 * which bubble up through castVote and must be decodable here.
 */
export const VOTING_ABI = [
  "function castVote((uint256 merkleTreeDepth, uint256 merkleTreeRoot, uint256 nullifier, uint256 message, uint256 scope, uint256[8] points) proof)",
  "function scope() view returns (uint256)",
  "function status() view returns (uint8)",
  "function votingEndsAt() view returns (uint256)",
  "function candidateCount() view returns (uint256)",
  "event VoteCast(uint256 indexed candidateId, uint256 nullifier)",
  "error InvalidStatus(uint8 current)",
  "error VotingEnded()",
  "error WrongScope()",
  "error InvalidCandidate()",
  "error Semaphore__InvalidProof()",
  "error Semaphore__MerkleTreeDepthIsNotSupported()",
  "error Semaphore__MerkleTreeRootIsNotPartOfTheGroup()",
  "error Semaphore__MerkleTreeRootIsExpired()",
  "error Semaphore__GroupHasNoMembers()",
  "error Semaphore__YouAreUsingTheSameNullifierTwice()"
] as const;

export type Simulation = { ok: true; gas: bigint } | { ok: false; code: RejectCode };

export type ReceiptResult =
  | { status: "confirmed"; blockNumber: number }
  | { status: "reverted"; blockNumber: number }
  | { status: "pending" };

/**
 * Everything the relayer does on-chain. An interface so the HTTP layer and submitter can be
 * unit-tested without a node.
 *
 * Contract-level rejections (reverts) are returned as values; anything thrown is treated as a
 * transient infrastructure problem (RPC down, timeout...) and may be retried.
 */
export interface ChainClient {
  readonly relayerAddress: string;
  simulateVote(proof: ProofArgs): Promise<Simulation>;
  sendVote(proof: ProofArgs, gasLimit: bigint): Promise<string>;
  waitForReceipt(txHash: string, confirmations: number, timeoutMs: number): Promise<ReceiptResult>;
  getBalance(): Promise<bigint>;
  getMaxFeePerGas(): Promise<bigint | null>;
  getChainId(): Promise<bigint>;
  /** Unix seconds when voting ends (0 before voting opens). */
  getVotingEndsAt(): Promise<bigint>;
}

export class EthersChainClient implements ChainClient {
  readonly relayerAddress: string;
  /** How often to poll for receipts (Sepolia blocks are ~12 s apart). */
  pollIntervalMs = 2_000;
  readonly #provider: JsonRpcProvider;
  readonly #signer: NonceManager;
  readonly #contract: Contract;

  constructor(rpcUrl: string, privateKey: string, contractAddress: string) {
    // Disable ethers' JSON-RPC batching delay; the relayer makes few, latency-sensitive calls.
    this.#provider = new JsonRpcProvider(rpcUrl, undefined, { batchMaxCount: 1 });
    const wallet = new Wallet(privateKey, this.#provider);
    this.relayerAddress = wallet.address;
    // NonceManager keeps nonces in memory so back-to-back sends don't collide.
    this.#signer = new NonceManager(wallet);
    this.#contract = new Contract(contractAddress, VOTING_ABI, this.#signer);
  }

  async simulateVote(proof: ProofArgs): Promise<Simulation> {
    try {
      const gas: bigint = await this.#contract.castVote.estimateGas(proof);
      return { ok: true, gas };
    } catch (err) {
      const name = this.#revertName(err);
      if (name === undefined) throw err; // not a revert: transient
      return { ok: false, code: codeForRevert(name) };
    }
  }

  async sendVote(proof: ProofArgs, gasLimit: bigint): Promise<string> {
    try {
      const tx = await this.#contract.castVote(proof, { gasLimit });
      return tx.hash as string;
    } catch (err) {
      // The nonce may or may not have been consumed; re-sync from the node.
      this.#signer.reset();
      throw err;
    }
  }

  /**
   * Polls the node directly instead of using provider.waitForTransaction, which depends on new-block
   * events and a cached block number and can stall when no further blocks arrive (e.g. automine).
   */
  async waitForReceipt(txHash: string, confirmations: number, timeoutMs: number): Promise<ReceiptResult> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const receipt = await this.#provider.getTransactionReceipt(txHash);
      if (receipt) {
        if (receipt.status !== 1) return { status: "reverted", blockNumber: receipt.blockNumber };
        const head = Number(await this.#provider.send("eth_blockNumber", []));
        if (head - receipt.blockNumber + 1 >= Math.max(1, confirmations)) {
          return { status: "confirmed", blockNumber: receipt.blockNumber };
        }
      }
      if (Date.now() >= deadline) return { status: "pending" };
      await new Promise((r) => setTimeout(r, Math.min(this.pollIntervalMs, Math.max(0, deadline - Date.now()))));
    }
  }

  getBalance(): Promise<bigint> {
    return this.#provider.getBalance(this.relayerAddress);
  }

  async getMaxFeePerGas(): Promise<bigint | null> {
    const fee = await this.#provider.getFeeData();
    return fee.maxFeePerGas ?? fee.gasPrice;
  }

  getVotingEndsAt(): Promise<bigint> {
    return this.#contract.votingEndsAt();
  }

  async getChainId(): Promise<bigint> {
    return (await this.#provider.getNetwork()).chainId;
  }

  async readScope(): Promise<bigint> {
    return this.#contract.scope();
  }

  destroy(): void {
    this.#provider.destroy();
  }

  /** Custom error name for a revert, null for an unrecognised revert, undefined if not a revert. */
  #revertName(err: unknown): string | null | undefined {
    if (!isError(err, "CALL_EXCEPTION")) return undefined;
    if (err.revert?.name) return err.revert.name;
    if (err.data) {
      try {
        return this.#contract.interface.parseError(err.data)?.name ?? null;
      } catch {
        return null;
      }
    }
    return null;
  }
}
