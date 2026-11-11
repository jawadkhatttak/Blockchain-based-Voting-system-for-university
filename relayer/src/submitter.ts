import type { ChainClient } from "./chain.ts";
import type { FailureCode } from "./errors.ts";
import { describeError, type Logger } from "./logger.ts";
import { fromStored } from "./proof.ts";
import type { JobStore } from "./store/types.ts";

export interface SubmitterOptions {
  /** Random delay before sending, so on-chain time doesn't mirror when a student clicked "vote". */
  minDelayMs: number;
  maxDelayMs: number;
  confirmations: number;
  receiptTimeoutMs: number;
  /** How many receipt waits (each receiptTimeoutMs long) before giving up on a transaction. */
  maxTrackAttempts: number;
  /** Attempts to get a transaction broadcast (RPC errors, gas price above cap...). */
  maxAttempts: number;
  retryBaseMs: number;
  maxGasLimit: bigint;
  /** Don't send while the network's max fee is above this. null = no cap. */
  maxFeePerGasWei: bigint | null;
}

class TransientError extends Error {}

/** Margin for gas estimation, sending and block time near the voting deadline. */
const NEAR_DEADLINE_MS = 60_000;

/**
 * Turns queued jobs into transactions. Sends go through a single lane so the relayer wallet's
 * nonces stay in order; confirmation waits run in parallel.
 */
export class Submitter {
  readonly #chain: ChainClient;
  readonly #store: JobStore;
  readonly #log: Logger;
  readonly #opts: SubmitterOptions;
  readonly #timers = new Set<NodeJS.Timeout>();
  readonly #deadlineMs: () => number | null;
  #sendLane: Promise<unknown> = Promise.resolve();
  #stopped = false;

  /** `deadlineMs` returns when voting ends (ms since epoch), or null if unknown. */
  constructor(chain: ChainClient, store: JobStore, log: Logger, opts: SubmitterOptions, deadlineMs: () => number | null = () => null) {
    this.#deadlineMs = deadlineMs;
    this.#chain = chain;
    this.#store = store;
    this.#log = log;
    this.#opts = opts;
  }

  /** Queue a job for sending after a random privacy delay (or an explicit one for retries). */
  schedule(jobId: string, delayMs = this.#privacyDelay()): void {
    this.#later(delayMs, () => this.#process(jobId));
  }

  /** Resume work after a restart. */
  async recover(): Promise<void> {
    const jobs = await this.#store.findByStatus(["queued", "submitted"]);
    for (const job of jobs) {
      if (job.status === "queued") this.schedule(job.id);
      else if (job.txHash) this.#later(0, () => this.#track(job.id, job.txHash!, 0));
    }
    if (jobs.length) this.#log.info("recovered unfinished jobs", { count: jobs.length });
  }

  stop(): void {
    this.#stopped = true;
    for (const t of this.#timers) clearTimeout(t);
    this.#timers.clear();
  }

  async #process(jobId: string): Promise<void> {
    const job = await this.#store.get(jobId);
    if (!job || job.status !== "queued" || !job.proof) return;
    const proof = fromStored(job.proof);

    try {
      // Re-check right before paying gas: state may have changed during the delay.
      const sim = await this.#chain.simulateVote(proof);
      if (!sim.ok) return this.#fail(jobId, sim.code);

      const gasLimit = (sim.gas * 12n) / 10n;
      if (gasLimit > this.#opts.maxGasLimit) return this.#fail(jobId, "GAS_LIMIT_EXCEEDED");

      if (this.#opts.maxFeePerGasWei !== null) {
        const fee = await this.#chain.getMaxFeePerGas();
        if (fee !== null && fee > this.#opts.maxFeePerGasWei) throw new TransientError("network fee above MAX_FEE_GWEI cap");
      }

      const txHash = await this.#exclusive(() => this.#chain.sendVote(proof, gasLimit));
      await this.#store.update(jobId, { status: "submitted", txHash, attempts: job.attempts + 1 });
      this.#log.info("vote submitted", { jobId, txHash });
      this.#later(0, () => this.#track(jobId, txHash, 0));
    } catch (err) {
      const attempts = job.attempts + 1;
      if (attempts >= this.#opts.maxAttempts) {
        this.#log.error("giving up on vote submission", { jobId, attempts, reason: describeError(err) });
        return this.#fail(jobId, "RELAY_ERROR", attempts);
      }
      await this.#store.update(jobId, { attempts });
      const backoff = this.#opts.retryBaseMs * 2 ** (attempts - 1);
      this.#log.warn("vote submission failed, will retry", { jobId, attempts, backoffMs: backoff, reason: describeError(err) });
      this.schedule(jobId, backoff);
    }
  }

  async #track(jobId: string, txHash: string, attempt: number): Promise<void> {
    let result;
    try {
      result = await this.#chain.waitForReceipt(txHash, this.#opts.confirmations, this.#opts.receiptTimeoutMs);
    } catch (err) {
      this.#log.warn("receipt check failed", { jobId, txHash, reason: describeError(err) });
      result = { status: "pending" as const };
    }

    if (result.status === "confirmed") {
      await this.#store.update(jobId, { status: "confirmed", blockNumber: result.blockNumber, proof: null });
      this.#log.info("vote confirmed", { jobId, txHash, blockNumber: result.blockNumber });
    } else if (result.status === "reverted") {
      await this.#store.update(jobId, { status: "failed", error: "TX_REVERTED", blockNumber: result.blockNumber, proof: null });
      this.#log.warn("vote transaction reverted", { jobId, txHash });
    } else if (attempt + 1 >= this.#opts.maxTrackAttempts) {
      await this.#fail(jobId, "TX_TIMEOUT");
      this.#log.error("vote transaction not confirmed in time", { jobId, txHash });
    } else {
      this.#later(this.#opts.retryBaseMs, () => this.#track(jobId, txHash, attempt + 1));
    }
  }

  async #fail(jobId: string, code: FailureCode, attempts?: number): Promise<void> {
    await this.#store.update(jobId, { status: "failed", error: code, proof: null, ...(attempts ? { attempts } : {}) });
    this.#log.info("vote job failed", { jobId, code });
  }

  /** Runs fn after every previously queued send has settled. */
  #exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.#sendLane.then(fn, fn);
    this.#sendLane = run.catch(() => undefined);
    return run;
  }

  #later(ms: number, fn: () => Promise<void>): void {
    if (this.#stopped) return;
    const timer = setTimeout(() => {
      this.#timers.delete(timer);
      fn().catch((err) => this.#log.error("submitter task crashed", { reason: describeError(err) }));
    }, ms);
    this.#timers.add(timer);
  }

  #privacyDelay(): number {
    // Near the deadline a random delay could push the vote past it: send straight away instead.
    const deadline = this.#deadlineMs();
    if (deadline !== null && deadline - Date.now() < this.#opts.maxDelayMs + NEAR_DEADLINE_MS) return 0;
    const { minDelayMs: min, maxDelayMs: max } = this.#opts;
    return max <= min ? min : min + Math.floor(Math.random() * (max - min));
  }
}
