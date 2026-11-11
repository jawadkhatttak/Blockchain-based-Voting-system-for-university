import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp, type HealthState } from "../../src/app.ts";
import type { ChainClient, ReceiptResult, Simulation } from "../../src/chain.ts";
import type { RejectCode } from "../../src/errors.ts";
import { createLogger } from "../../src/logger.ts";
import type { ProofArgs } from "../../src/proof.ts";
import { MemoryJobStore } from "../../src/store/memory.ts";
import type { JobStore, VoteJob } from "../../src/store/types.ts";
import { Submitter, type SubmitterOptions } from "../../src/submitter.ts";

/** In-memory stand-in for the contract: remembers nullifiers like Semaphore does. */
export class FakeChain implements ChainClient {
  readonly relayerAddress = "0x00000000000000000000000000000000000000aa";
  readonly usedNullifiers = new Set<bigint>();
  readonly sent: { nullifier: bigint; gasLimit: bigint }[] = [];
  /** Force every simulation to be rejected with this code. */
  rejectWith: RejectCode | null = null;
  /** Make simulation throw (RPC down). */
  simulationDown = false;
  /** Number of upcoming sendVote calls that throw. */
  sendFailures = 0;
  receipt: ReceiptResult["status"] = "confirmed";

  async simulateVote(proof: ProofArgs): Promise<Simulation> {
    if (this.simulationDown) throw new Error("connect ECONNREFUSED");
    if (this.rejectWith) return { ok: false, code: this.rejectWith };
    if (this.usedNullifiers.has(proof.nullifier)) return { ok: false, code: "ALREADY_VOTED" };
    return { ok: true, gas: 300_000n };
  }

  async sendVote(proof: ProofArgs, gasLimit: bigint): Promise<string> {
    if (this.sendFailures > 0) {
      this.sendFailures--;
      throw new Error("network hiccup");
    }
    this.usedNullifiers.add(proof.nullifier);
    this.sent.push({ nullifier: proof.nullifier, gasLimit });
    return "0x" + this.sent.length.toString(16).padStart(64, "0");
  }

  async waitForReceipt(): Promise<ReceiptResult> {
    if (this.receipt === "pending") return { status: "pending" };
    return { status: this.receipt, blockNumber: 42 };
  }

  async getBalance() { return 10n ** 18n; }
  async getMaxFeePerGas() { return 1_000_000_000n; }
  async getChainId() { return 31337n; }
  /** Unix seconds; 0 = voting not open yet. */
  votingEndsAt = 0n;
  async getVotingEndsAt() { return this.votingEndsAt; }
}

export const TEST_SUBMITTER_OPTS: SubmitterOptions = {
  minDelayMs: 0,
  maxDelayMs: 0,
  confirmations: 1,
  receiptTimeoutMs: 50,
  maxTrackAttempts: 3,
  maxAttempts: 3,
  retryBaseMs: 5,
  maxGasLimit: 1_000_000n,
  maxFeePerGasWei: null
};

export function proofBody(nullifier = "123456789", message = "0") {
  return {
    proof: {
      merkleTreeDepth: "2",
      merkleTreeRoot: "111",
      nullifier,
      message,
      scope: "999",
      points: ["1", "2", "3", "4", "5", "6", "7", "8"]
    }
  };
}

export const MONITOR_TOKEN = "m".repeat(40);

export async function startRelayer(overrides: { postsPerMinute?: number; submitter?: Partial<SubmitterOptions>; store?: JobStore; monitorToken?: string | null } = {}) {
  const chain = new FakeChain();
  const store = overrides.store ?? new MemoryJobStore();
  const log = createLogger("silent");
  const submitter = new Submitter(chain, store, log, { ...TEST_SUBMITTER_OPTS, ...overrides.submitter });
  const health: HealthState = { acceptingVotes: true, rpcReachable: true, fundsLow: false, chainId: "31337", lastCheckedAt: null };

  const app = createApp({
    chain,
    store,
    submitter,
    health: () => health,
    log,
    corsOrigins: ["http://localhost:5173"],
    trustProxy: false,
    postsPerMinute: overrides.postsPerMinute ?? 1000,
    readsPerMinute: 1000,
    monitorToken: overrides.monitorToken === undefined ? MONITOR_TOKEN : overrides.monitorToken
  });
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const post = async (body: unknown, raw = false) => {
    const res = await fetch(`${base}/api/votes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: raw ? (body as string) : JSON.stringify(body)
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  const get = async (path: string, token?: string) => {
    const res = await fetch(base + path, token ? { headers: { authorization: `Bearer ${token}` } } : undefined);
    return { status: res.status, body: (await res.json()) as any };
  };

  /** Polls the store until the job reaches one of the given statuses. */
  const waitFor = async (id: string, statuses: VoteJob["status"][], timeoutMs = 3000) => {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const job = await store.get(id);
      if (job && statuses.includes(job.status)) return job;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`job ${id} did not reach ${statuses.join("/")}`);
  };

  const close = async () => {
    submitter.stop();
    await new Promise((r) => server.close(r));
  };

  return { chain, store, submitter, health, post, get, waitFor, close };
}
