import type { FailureCode } from "../errors.ts";
import type { StoredProof } from "../proof.ts";

/**
 * queued    accepted, waiting (random delay) to be sent
 * submitted transaction broadcast, waiting for confirmation
 * confirmed vote is on-chain
 * failed    rejected or gave up; a new request with the same nullifier may replace it
 */
export type JobStatus = "queued" | "submitted" | "confirmed" | "failed";

/**
 * One vote submission. Deliberately contains no IP, user agent, session or student data.
 * `proof` is kept only until the job finishes, then cleared.
 */
export interface VoteJob {
  id: string;
  nullifier: string;
  status: JobStatus;
  proof: StoredProof | null;
  txHash: string | null;
  blockNumber: number | null;
  error: FailureCode | null;
  attempts: number;
  createdAt: Date;
  updatedAt: Date;
}

export type JobPatch = Partial<Pick<VoteJob, "status" | "proof" | "txHash" | "blockNumber" | "error" | "attempts">>;

export type InsertResult = { inserted: true } | { inserted: false; existing: VoteJob };

export interface JobStore {
  /**
   * Inserts the job unless a job with the same nullifier exists. A previous *failed* job is
   * replaced so the voter can retry; any other existing job is returned instead.
   */
  insertIfAbsent(job: VoteJob): Promise<InsertResult>;
  get(id: string): Promise<VoteJob | null>;
  findByNullifier(nullifier: string): Promise<VoteJob | null>;
  findByStatus(statuses: JobStatus[]): Promise<VoteJob[]>;
  /** Newest first, optionally filtered by status. */
  list(query: { status?: JobStatus; limit: number }): Promise<VoteJob[]>;
  counts(): Promise<Record<JobStatus, number>>;
  update(id: string, patch: JobPatch): Promise<void>;
  close(): Promise<void>;
}

export const emptyCounts = (): Record<JobStatus, number> => ({ queued: 0, submitted: 0, confirmed: 0, failed: 0 });

/** What clients may see about a job. */
export function publicView(job: VoteJob) {
  return {
    id: job.id,
    status: job.status,
    txHash: job.txHash,
    blockNumber: job.blockNumber,
    error: job.error
  };
}
