import { MongoClient, MongoServerError, type Collection } from "mongodb";
import { emptyCounts, type InsertResult, type JobPatch, type JobStatus, type JobStore, type VoteJob } from "./types.ts";

type JobDoc = Omit<VoteJob, "id"> & { _id: string };

const toJob = ({ _id, ...rest }: JobDoc): VoteJob => ({ id: _id, ...rest });
const toDoc = ({ id, ...rest }: VoteJob): JobDoc => ({ _id: id, ...rest });

/**
 * MongoDB (Atlas) store. Use a database that is separate from the backend's: the relayer must not
 * share collections with student/registration data.
 */
export class MongoJobStore implements JobStore {
  readonly #client: MongoClient;
  readonly #jobs: Collection<JobDoc>;

  private constructor(client: MongoClient, jobs: Collection<JobDoc>) {
    this.#client = client;
    this.#jobs = jobs;
  }

  static async connect(uri: string, dbName: string): Promise<MongoJobStore> {
    const client = new MongoClient(uri, { appName: "uni-voting-relayer" });
    await client.connect();
    const jobs = client.db(dbName).collection<JobDoc>("vote_jobs");
    await jobs.createIndex({ nullifier: 1 }, { unique: true });
    await jobs.createIndex({ status: 1 });
    return new MongoJobStore(client, jobs);
  }

  async insertIfAbsent(job: VoteJob): Promise<InsertResult> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await this.#jobs.insertOne(toDoc(job));
        return { inserted: true };
      } catch (err) {
        if (!(err instanceof MongoServerError) || err.code !== 11000) throw err;
        const existing = await this.#jobs.findOne({ nullifier: job.nullifier });
        if (!existing) continue; // removed between our insert and read: try again
        if (existing.status !== "failed") return { inserted: false, existing: toJob(existing) };
        // Replace a failed attempt so the voter can retry.
        await this.#jobs.deleteOne({ _id: existing._id, status: "failed" });
      }
    }
    const existing = await this.#jobs.findOne({ nullifier: job.nullifier });
    if (existing) return { inserted: false, existing: toJob(existing) };
    throw new Error("could not insert vote job");
  }

  async get(id: string): Promise<VoteJob | null> {
    const doc = await this.#jobs.findOne({ _id: id });
    return doc ? toJob(doc) : null;
  }

  async findByNullifier(nullifier: string): Promise<VoteJob | null> {
    const doc = await this.#jobs.findOne({ nullifier });
    return doc ? toJob(doc) : null;
  }

  async findByStatus(statuses: JobStatus[]): Promise<VoteJob[]> {
    const docs = await this.#jobs.find({ status: { $in: statuses } }).toArray();
    return docs.map(toJob);
  }

  async list({ status, limit }: { status?: JobStatus; limit: number }): Promise<VoteJob[]> {
    const docs = await this.#jobs.find(status ? { status } : {}).sort({ createdAt: -1 }).limit(limit).toArray();
    return docs.map(toJob);
  }

  async counts(): Promise<Record<JobStatus, number>> {
    const counts = emptyCounts();
    const rows = await this.#jobs.aggregate<{ _id: JobStatus; n: number }>([{ $group: { _id: "$status", n: { $sum: 1 } } }]).toArray();
    for (const row of rows) counts[row._id] = row.n;
    return counts;
  }

  async update(id: string, patch: JobPatch): Promise<void> {
    await this.#jobs.updateOne({ _id: id }, { $set: { ...patch, updatedAt: new Date() } });
  }

  async close(): Promise<void> {
    await this.#client.close();
  }
}
