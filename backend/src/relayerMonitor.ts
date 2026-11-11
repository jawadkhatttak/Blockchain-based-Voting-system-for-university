/**
 * Read-only view of the relayer's vote jobs for the admin Transactions page.
 *
 * Runs server-to-server with a shared token, so the relayer's monitoring endpoint is never exposed
 * to browsers. The jobs carry no student data and no timestamps.
 */
export type JobStatus = "queued" | "submitted" | "confirmed" | "failed";

export interface RelayerJobs {
  counts: Record<JobStatus, number>;
  jobs: {
    id: string;
    status: JobStatus;
    txHash: string | null;
    blockNumber: number | null;
    error: string | null;
    attempts: number;
    stuck: boolean;
  }[];
}

export interface RelayerMonitor {
  jobs(query: { status?: JobStatus; limit: number }): Promise<RelayerJobs>;
}

export class HttpRelayerMonitor implements RelayerMonitor {
  readonly #url: string;
  readonly #token: string;

  constructor(url: string, token: string) {
    this.#url = url;
    this.#token = token;
  }

  async jobs(query: { status?: JobStatus; limit: number }): Promise<RelayerJobs> {
    const params = new URLSearchParams({ limit: String(query.limit) });
    if (query.status) params.set("status", query.status);
    const res = await fetch(`${this.#url}/api/admin/jobs?${params}`, {
      headers: { authorization: `Bearer ${this.#token}` },
      signal: AbortSignal.timeout(5_000)
    });
    if (!res.ok) throw new Error(`relayer monitor responded ${res.status}`);
    return (await res.json()) as RelayerJobs;
  }
}
