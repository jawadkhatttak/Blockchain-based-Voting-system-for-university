import { emptyCounts, type InsertResult, type JobPatch, type JobStatus, type JobStore, type VoteJob } from "./types.ts";

/** In-process store for tests and local development. Lost on restart. */
export class MemoryJobStore implements JobStore {
  readonly #byId = new Map<string, VoteJob>();
  readonly #idByNullifier = new Map<string, string>();

  async insertIfAbsent(job: VoteJob): Promise<InsertResult> {
    const existingId = this.#idByNullifier.get(job.nullifier);
    if (existingId) {
      const existing = this.#byId.get(existingId)!;
      if (existing.status !== "failed") return { inserted: false, existing: structuredClone(existing) };
      this.#byId.delete(existingId);
    }
    this.#byId.set(job.id, structuredClone(job));
    this.#idByNullifier.set(job.nullifier, job.id);
    return { inserted: true };
  }

  async get(id: string): Promise<VoteJob | null> {
    const job = this.#byId.get(id);
    return job ? structuredClone(job) : null;
  }

  async findByNullifier(nullifier: string): Promise<VoteJob | null> {
    const id = this.#idByNullifier.get(nullifier);
    return id ? this.get(id) : null;
  }

  async findByStatus(statuses: JobStatus[]): Promise<VoteJob[]> {
    return [...this.#byId.values()].filter((j) => statuses.includes(j.status)).map((j) => structuredClone(j));
  }

  async list({ status, limit }: { status?: JobStatus; limit: number }): Promise<VoteJob[]> {
    return [...this.#byId.values()]
      .filter((j) => !status || j.status === status)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit)
      .map((j) => structuredClone(j));
  }

  async counts(): Promise<Record<JobStatus, number>> {
    const counts = emptyCounts();
    for (const j of this.#byId.values()) counts[j.status]++;
    return counts;
  }

  async update(id: string, patch: JobPatch): Promise<void> {
    const job = this.#byId.get(id);
    if (job) Object.assign(job, patch, { updatedAt: new Date() });
  }

  async close(): Promise<void> {}
}
